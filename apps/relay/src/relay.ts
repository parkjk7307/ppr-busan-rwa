/**
 * API-01 거래 중계(7-1번 8.3절, 5번 탭 2.3절, ADR-0001, 블록체인 점검 3·7번).
 * - inspectTx: 체인에 닿지 않는 순수 검사. 명령 단위로만 받는다(2판 등록부 create_record·register_asset, Task C3. 1판 change_commitment는
 *   구분값이 없어 PROGRAM_NOT_ALLOWED. ComputeBudget SetComputeUnitLimit ≤ 200,000·SetComputeUnitPrice ≤ 1,000). 서버 열쇠는 납부자(정적 계정 0번)와
 *   create_record·register_asset의 payer 자리에만 있을 수 있다.
 * - registerRelay: POST /api/relay. 접속지별 시도 수(셈, D-54) → 검사 → 보유자 서명 확인 → 비율 제한(보기만) → 등록된 보유자인가(ADR-0004)
 *   → 이미 기록됨 → 잔액(이 거래의 비용 + 여유분) → 시뮬레이션 → 비율 제한에 셈 → 서버 서명을 더해 보냄 → confirmed.
 *   보낸 거래의 한도는 서버가 서명해 보낼 때만 셈: 거절·시뮬레이션 실패는 그 한도를 쓰지 않음(P2 코드 리뷰 2).
 *   대신 접속지별 시도 수는 성공·실패와 상관없이 모든 요청을 체인 읽기 전에 셈(P2 재검토, D-54).
 * 서버는 거래 내용(메시지 바이트)을 바꾸지 않는다. 납부자 서명 자리만 채운다. 확정 전에는 같은 서명 거래(같은 바이트)만 2초마다 다시 보낸다(5.6절).
 * 보증금 값(기록·문서 카운터·자산 계정)은 10분마다 체인에서 다시 읽는다(B7).
 * 2판 M1: 정정은 한 기록에 3건까지(CORRECTION_LIMIT, 체인 읽기 전), 잔액 하한 뒤 보유자별 하루·한 달 한도(B3, limits.ts, DB에 남음),
 * 확정된 create_record마다 recordUploaded(S3 새 문서 알림)와 함께 온 기간 표시(period)를 서버 표에 남김. 수수료 지갑 0.5 SOL 아래면 서버 기록에 경고.
 */
import type { FastifyInstance } from 'fastify';
import {
  fetchEncodedAccount,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  isSolanaError,
  partiallySignTransaction,
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  type SolanaError,
  verifySignature,
  type Address,
  type KeyPairSigner,
  type Rpc,
  type SignatureBytes,
  type SolanaRpcApi,
  type Transaction,
} from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE_V2, recordExists } from '@ppr/core';
import {
  ASSET_V2_SIZE,
  CREATE_RECORD_DISCRIMINATOR,
  DOC_COUNTER_SIZE,
  ISSUER_V2_DISCRIMINATOR,
  ISSUER_V2_SIZE,
  REGISTER_ASSET_DISCRIMINATOR,
  REGISTRY_PROGRAM_ADDRESS,
  decodeIssuerV2,
  issuer2Pda,
} from '@ppr/registry-client';
import { BlockhashExpiredError, COMMITMENT, TransactionFailedError, retryingRpc, waitForConfirmation, type WaitOpts, type WaitRpc } from '@ppr/chain';
import { HttpError } from './auth';
import type { Clock } from './clock';
import { redactText } from './config';
import type { Db } from './db';
import { Limiter } from './limiter';
import { DEFAULT_HOLDER_LIMITS, FEE_PAYER_WARN_LAMPORTS, MAX_CORRECTIONS_PER_RECORD, addHolderSpend, holderSpent, overLimit, type HolderLimits } from './limits';
import { recordUploaded } from './sourcing';

export const COMPUTE_BUDGET_PROGRAM_ADDRESS = 'ComputeBudget111111111111111111111111111111' as Address;

/** 거래 하나의 크기 상한(바이트). 네트워크의 패킷 크기 */
export const MAX_TX_BYTES = 1232;
/** 그 base64 글자 수 상한(4 × ceil(1232 / 3)). 넘으면 풀기 전에 거부 */
export const MAX_TX_BASE64_CHARS = 4 * Math.ceil(MAX_TX_BYTES / 3);
/** register_asset는 거래 하나에 이것까지(보증금을 내는 명령으로 서버 지갑을 비우는 일을 줄임) */
export const MAX_REGISTER_ASSET_PER_TX = 1;
/** 기록 1건의 수수료로 잡는 값(lamports). 기본 수수료 5,000 × 서명 2 */
export const FEE_PER_RECORD = 10_000n;
/** 서버 잔액의 여유분 = 기록 1건 비용의 몇 배인가(이 거래의 비용을 낸 뒤에도 이만큼은 남아야 함) */
export const FUNDS_LOW_FACTOR = 10n;
/** 서명 하나의 기본 수수료(lamports) */
export const LAMPORTS_PER_SIGNATURE = 5_000n;
/** 연산 한도를 정하지 않은 거래의 명령 하나당 기본 한도, 거래 하나의 최대 한도 */
const DEFAULT_CU_PER_IX = 200_000;
const MAX_CU_PER_TX = 1_400_000;

export type InspectLimits = { maxIxs: number; maxCuLimit: number; maxCuPrice: bigint };
export const DEFAULT_LIMITS: InspectLimits = { maxIxs: 5, maxCuLimit: 200_000, maxCuPrice: 1_000n };
/** 접속지별 1분 요청 시도 수(성공·실패 모두, 체인 읽기 전에 셈). 보낸 거래의 서명자 한도(30)보다 넉넉하게(D-54) */
export const RELAY_ATTEMPTS_PER_IP_PER_MIN = 60;
/** perSignerPerMin·globalPerMin: 보낸 거래의 건수. attemptsPerIpPerMin: 접속지별 요청 시도 수(없으면 RELAY_ATTEMPTS_PER_IP_PER_MIN) */
export type RateLimits = { perSignerPerMin: number; globalPerMin: number; attemptsPerIpPerMin?: number };
export const DEFAULT_RATE_LIMITS: RateLimits = { perSignerPerMin: 30, globalPerMin: 120, attemptsPerIpPerMin: RELAY_ATTEMPTS_PER_IP_PER_MIN };

export type RelayCode =
  | 'BAD_TX' | 'PAYER_MISMATCH' | 'PROGRAM_NOT_ALLOWED' | 'PAYER_MISUSE' | 'RATE_LIMITED'
  | 'ALREADY_RECORDED' | 'SERVER_FUNDS_LOW' | 'CHAIN_REJECTED' | 'NOT_CONFIRMED' | 'BLOCKHASH_EXPIRED' | 'NOT_REGISTERED'
  | 'LIMIT_REACHED' | 'MONTH_LIMIT_REACHED' | 'CORRECTION_LIMIT';

/** 응답의 HTTP 상태와 사용자에게 보이는 글(4번 탭 3.5절: 무엇이, 왜, 이제 무엇을. 화면-용어집.md) */
export const RELAY_ERRORS: Record<RelayCode, { status: number; message: string }> = {
  BAD_TX: { status: 400, message: '보낸 요청을 읽을 수 없어 기록하지 않았어요. 화면을 새로 고친 뒤 다시 시도해 주세요.' },
  PAYER_MISMATCH: { status: 400, message: '수수료를 내는 곳이 이 서비스로 되어 있지 않아 보내지 않았어요. 화면을 새로 고친 뒤 다시 시도해 주세요.' },
  PROGRAM_NOT_ALLOWED: { status: 400, message: '이 서비스가 대신 보내지 않는 요청이 들어 있어 보내지 않았어요. 화면에서 처음부터 다시 시도해 주세요.' },
  PAYER_MISUSE: { status: 400, message: '서비스의 수수료 지갑을 수수료 말고 다른 곳에 쓰는 요청이라 보내지 않았어요. 화면에서 처음부터 다시 시도해 주세요.' },
  RATE_LIMITED: { status: 429, message: '요청이 너무 많아 잠시 멈췄어요. 1분 뒤에 다시 시도해 주세요.' },
  ALREADY_RECORDED: { status: 409, message: '이 기간에는 이미 기록이 있어요. 값을 바로잡으려면 정정 기록을 남겨 주세요.' },
  SERVER_FUNDS_LOW: { status: 503, message: '지금은 서비스가 수수료를 낼 수 없어 보내지 않았어요. 아무것도 남지 않았어요. 잠시 뒤에 다시 시도해 주세요.' },
  CHAIN_REJECTED: { status: 422, message: '기록이 받아들여지지 않아 아무것도 남지 않았어요. 지갑의 등록 상태와 입력한 내용을 확인한 뒤 다시 시도해 주세요.' },
  NOT_CONFIRMED: { status: 504, message: '요청이 아직 확정되지 않았어요. 처리 번호로 확인한 뒤 다시 시도해 주세요.' },
  // 거래에 넣은 최근 블록해시가 체인에서 사라짐(서명한 지 오래됨). 아무것도 올라가지 않았으므로 새로 서명하면 됨(D-51)
  BLOCKHASH_EXPIRED: { status: 422, message: '요청 시간이 지났어요. 다시 서명해 주세요.' },
  // ADR-0004: 해지되지 않은 서명자 정보(Issuer)가 없는 보유자의 거래는 서버가 수수료·보증금을 내지 않음
  NOT_REGISTERED: { status: 403, message: '등록된 보유자만 쓸 수 있어요. 운영자에게 등록을 요청해 주세요.' },
  // B3(2판 M1): 보유자별 하루·한 달 보증금 한도(limits.ts). 체인에 닿기 전에 거부하므로 아무것도 남지 않음
  LIMIT_REACHED: { status: 429, message: '오늘 올릴 수 있는 양을 다 썼어요. 내일 다시 올려 주세요.' },
  MONTH_LIMIT_REACHED: { status: 429, message: '이번 달에 올릴 수 있는 양을 다 썼어요. 다음 달에 다시 올려 주세요.' },
  // 정정은 한 기록에 3건까지(서버 규칙, limits.ts MAX_CORRECTIONS_PER_RECORD)
  CORRECTION_LIMIT: { status: 409, message: '한 문서는 세 번까지 고쳐 올릴 수 있어서 더 올리지 않았어요. 바로잡을 내용은 새 문서로 올려 주세요.' },
};

export class RelayError extends HttpError {
  constructor(public relayCode: RelayCode, public detail?: unknown) {
    super(RELAY_ERRORS[relayCode].status, relayCode, RELAY_ERRORS[relayCode].message);
  }
}

export type RegistryKind = 'createRecord' | 'registerAsset';
/** 받는 등록부 명령(2판): 구분값, 계정 수(생성된 클라이언트의 순서), payer 자리, 자산 자리. 그 밖의 등록부 명령(관리 명령, 1판 change_commitment)은 받지 않음 */
const REGISTRY_RULES: { kind: RegistryKind; disc: Uint8Array; accounts: number; payerPos: number | null; assetPos: number; attestationPos?: number; paysRent: boolean }[] = [
  // holder, payer, config, issuer, asset, docCounter, attester, credential, schema, attestation, sasProgram, systemProgram, previousAttestation
  { kind: 'createRecord', disc: CREATE_RECORD_DISCRIMINATOR, accounts: 13, payerPos: 1, assetPos: 4, attestationPos: 9, paysRent: true },
  // holder, payer, issuer, asset, systemProgram
  { kind: 'registerAsset', disc: REGISTER_ASSET_DISCRIMINATOR, accounts: 5, payerPos: 1, assetPos: 3, paysRent: true },
];

export type InspectOk = {
  ok: true;
  /** 받은 거래(메시지 바이트와 서명). 서버는 메시지를 바꾸지 않고 납부자 서명만 더함 */
  transaction: Transaction;
  /** 첫 등록부 명령의 보유자(계정 0). 비율 제한의 열쇠 */
  signer: Address;
  /** 서버가 아닌 서명자 전부(정적 계정 순서). 모두 어느 등록부 명령의 보유자 */
  signers: Address[];
  kinds: RegistryKind[];
  /** 명령이 다루는 자산(조회 임시 저장을 지울 곳) */
  assets: Address[];
  /** create_record가 만들 기록 주소(이미 있는지 미리 읽음) */
  createRecordAttestations: Address[];
  /** create_record마다 자산·기록 주소·문서 종류·순번·정정 순번(명령 자료 그대로: 구분값 8 ‖ doc_type u16 ‖ seq u32 ‖ correction u8 ‖ …) */
  createRecords: { asset: Address; attestation: Address; docType: number; seq: number; correction: number }[];
  /** 비율 제한에서 세는 건수: 보증금을 내는 명령(create_record, register_asset) 수. 없으면 1 */
  units: number;
  /** 이 거래의 비용 계산 재료(txCost) */
  cost: CostInput;
};
export type InspectFail = {
  ok: false;
  code: Exclude<RelayCode, 'RATE_LIMITED' | 'ALREADY_RECORDED' | 'SERVER_FUNDS_LOW' | 'CHAIN_REJECTED' | 'NOT_CONFIRMED' | 'BLOCKHASH_EXPIRED' | 'NOT_REGISTERED' | 'LIMIT_REACHED' | 'MONTH_LIMIT_REACHED' | 'CORRECTION_LIMIT'>;
  detail: string;
};
/** 거래 하나의 비용 재료: 보증금을 내는 명령 수, 서명 수, 연산 한도·가격(없으면 null), 명령 수 */
export type CostInput = { createRecords: number; registerAssets: number; signatures: number; cuLimit: number | null; cuPrice: bigint | null; ixCount: number };
export type Rents = { attestation: bigint; docCounter: bigint; asset: bigint };

/**
 * 이 거래로 서버 지갑에서 나갈 수 있는 최대 lamports(P2 코드 리뷰 3):
 * create_record 수 × (기록 계정 + 문서 카운터 보증금. 카운터는 첫 기록 때만 생기지만 넉넉하게 늘 셈) + register_asset 수 × 자산 계정 보증금 + 서명 수 × 5,000
 * + 우선 수수료 ceil(연산 한도 × 가격 / 1,000,000). 연산 한도가 없으면 명령마다 200,000(1,400,000까지)으로 잡음(넉넉하게)
 */
export function txCost(c: CostInput, rents: Rents): bigint {
  const rent = BigInt(c.createRecords) * (rents.attestation + rents.docCounter) + BigInt(c.registerAssets) * rents.asset;
  const base = BigInt(c.signatures) * LAMPORTS_PER_SIGNATURE;
  const limit = BigInt(c.cuLimit ?? Math.min(MAX_CU_PER_TX, DEFAULT_CU_PER_IX * c.ixCount));
  const priority = c.cuPrice ? (limit * c.cuPrice + 999_999n) / 1_000_000n : 0n;
  return rent + base + priority;
}
export type InspectResult = InspectOk | InspectFail;

const fail = (code: InspectFail['code'], detail: string): InspectFail => ({ ok: false, code, detail });
const startsWith = (b: Uint8Array, p: Uint8Array) => b.length >= p.length && p.every((v, i) => b[i] === v);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeBase64(s: string): Uint8Array | null {
  if (s.length === 0 || s.length % 4 !== 0 || !BASE64.test(s)) return null;
  return new Uint8Array(Buffer.from(s, 'base64'));
}

/**
 * 받은 거래를 검사하는 순수 함수(체인에 닿지 않음). tx는 wire 바이트 또는 그 base64 글자.
 * 순서: 풀기(BAD_TX) → 주소 조회 표·명령 수(BAD_TX) → 납부자(PAYER_MISMATCH) → 명령마다 프로그램(PROGRAM_NOT_ALLOWED)·모양(BAD_TX)·서버 열쇠 자리(PAYER_MISUSE)
 * → 등록부 명령이 하나 이상인가(BAD_TX) → 서버가 아닌 서명자가 모두 어느 등록부 명령의 보유자(계정 0)인가(BAD_TX)
 * → 서버가 아닌 서명자의 서명이 채워져 있는가(BAD_TX). 서명이 맞는지는 verifyNonServerSignatures(비동기)가 본다.
 * 할 일 없는 거래(ComputeBudget만)나 쓰이지 않는 서명자를 붙인 거래의 수수료를 서버가 내지 않게 함(D-51).
 */
export function inspectTx(
  tx: Uint8Array | string,
  serverKey: Address,
  programs: { registry: Address } = { registry: REGISTRY_PROGRAM_ADDRESS },
  limits: InspectLimits = DEFAULT_LIMITS,
): InspectResult {
  if (typeof tx === 'string' && tx.length > MAX_TX_BASE64_CHARS) return fail('BAD_TX', `글자가 ${MAX_TX_BASE64_CHARS}자를 넘음`);
  const bytes = typeof tx === 'string' ? decodeBase64(tx) : tx;
  if (!bytes) return fail('BAD_TX', 'base64가 아님');
  if (bytes.length > MAX_TX_BYTES) return fail('BAD_TX', `거래가 ${MAX_TX_BYTES}바이트를 넘음`);

  let transaction: Transaction;
  let message: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>['decode']>;
  let rawSignatures: Uint8Array[];
  try {
    transaction = getTransactionDecoder().decode(bytes);
    const [msg, end] = getCompiledTransactionMessageDecoder().read(transaction.messageBytes, 0);
    if (end !== transaction.messageBytes.length) return fail('BAD_TX', '메시지 뒤에 남는 바이트가 있음');
    message = msg;
    const sigCount = bytes[0]!; // 서명 수(short_u16). 1232바이트 안에서는 한 바이트(< 128)
    if (sigCount >= 0x80) return fail('BAD_TX', '서명 수가 너무 많음');
    rawSignatures = Array.from({ length: sigCount }, (_, i) => bytes.subarray(1 + 64 * i, 1 + 64 * (i + 1)));
  } catch {
    return fail('BAD_TX', '거래로 풀 수 없음');
  }

  const accounts = message.staticAccounts;
  const { numSignerAccounts, numReadonlySignerAccounts, numReadonlyNonSignerAccounts } = message.header;
  if ('addressTableLookups' in message && (message.addressTableLookups?.length ?? 0) > 0) return fail('BAD_TX', '주소 조회 표를 쓰는 거래는 받지 않음');
  if (new Set(accounts).size !== accounts.length) return fail('BAD_TX', '같은 계정이 두 번 나옴');
  if (numSignerAccounts < 1 || numReadonlySignerAccounts >= numSignerAccounts || numSignerAccounts + numReadonlyNonSignerAccounts > accounts.length)
    return fail('BAD_TX', '메시지 머리가 맞지 않음');
  if (rawSignatures.length !== numSignerAccounts) return fail('BAD_TX', '서명 수가 서명자 수와 다름');
  const ixs = message.instructions;
  if (ixs.length === 0) return fail('BAD_TX', '명령이 없음');
  if (ixs.length > limits.maxIxs) return fail('BAD_TX', `명령이 ${ixs.length}개(${limits.maxIxs}개까지)`);
  if (accounts[0] !== serverKey) return fail('PAYER_MISMATCH', `납부자 ${accounts[0]}`);

  const kinds: RegistryKind[] = [];
  const holders: Address[] = [];
  const assets: Address[] = [];
  const attestations: Address[] = [];
  const createRecords: InspectOk['createRecords'] = [];
  const seenCu = new Set<number>();
  let cuLimit: number | null = null;
  let cuPrice: bigint | null = null;
  for (let i = 0; i < ixs.length; i++) {
    const ix = ixs[i]!;
    const at = `명령 ${i}`;
    const idx = ix.accountIndices ?? [];
    const data = new Uint8Array(ix.data ?? new Uint8Array());
    if (ix.programAddressIndex >= accounts.length || idx.some((k) => k >= accounts.length)) return fail('BAD_TX', `${at}: 계정 번호가 범위 밖`);
    if (ix.programAddressIndex === 0) return fail('PAYER_MISUSE', `${at}: 서버 열쇠를 프로그램 자리에 둠`);
    const program = accounts[ix.programAddressIndex]!;

    if (program === COMPUTE_BUDGET_PROGRAM_ADDRESS) {
      const kind = data[0];
      if (kind === 2) {
        if (data.length !== 5 || idx.length !== 0) return fail('BAD_TX', `${at}: 연산 한도 명령의 모양이 맞지 않음`);
        const v = new DataView(data.buffer, data.byteOffset).getUint32(1, true);
        if (v > limits.maxCuLimit) return fail('PROGRAM_NOT_ALLOWED', `${at}: 연산 한도 ${v} > ${limits.maxCuLimit}`);
        cuLimit = v;
      } else if (kind === 3) {
        if (data.length !== 9 || idx.length !== 0) return fail('BAD_TX', `${at}: 연산 가격 명령의 모양이 맞지 않음`);
        const v = new DataView(data.buffer, data.byteOffset).getBigUint64(1, true);
        if (v > limits.maxCuPrice) return fail('PROGRAM_NOT_ALLOWED', `${at}: 연산 가격 ${v} > ${limits.maxCuPrice}`);
        cuPrice = v;
      } else {
        return fail('PROGRAM_NOT_ALLOWED', `${at}: ComputeBudget 명령 ${kind ?? '(없음)'}은 받지 않음`);
      }
      if (seenCu.has(kind)) return fail('BAD_TX', `${at}: 같은 연산 설정이 두 번`);
      seenCu.add(kind);
      continue;
    }

    if (program !== programs.registry) return fail('PROGRAM_NOT_ALLOWED', `${at}: 프로그램 ${program}`);
    const rule = REGISTRY_RULES.find((r) => startsWith(data, r.disc));
    if (!rule) return fail('PROGRAM_NOT_ALLOWED', `${at}: 등록부의 받지 않는 명령`);
    if (idx.length !== rule.accounts) return fail('BAD_TX', `${at}: ${rule.kind}의 계정이 ${idx.length}개(${rule.accounts}개여야 함)`);
    for (let pos = 0; pos < idx.length; pos++) {
      if (idx[pos] === 0 && pos !== rule.payerPos) return fail('PAYER_MISUSE', `${at}: ${rule.kind}의 계정 자리 ${pos}에 서버 열쇠`);
    }
    kinds.push(rule.kind);
    holders.push(accounts[idx[0]!]!); // 두 명령 모두 계정 0이 holder(생성된 클라이언트의 순서)
    if (rule.kind === 'registerAsset' && kinds.filter((k) => k === 'registerAsset').length > MAX_REGISTER_ASSET_PER_TX)
      return fail('BAD_TX', `${at}: register_asset는 거래 하나에 ${MAX_REGISTER_ASSET_PER_TX}개까지`);
    assets.push(accounts[idx[rule.assetPos]!]!);
    if (rule.attestationPos !== undefined) attestations.push(accounts[idx[rule.attestationPos]!]!);
    if (rule.kind === 'createRecord') {
      if (data.length < 15) return fail('BAD_TX', `${at}: create_record 자료가 짧음`);
      const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
      createRecords.push({
        asset: accounts[idx[rule.assetPos]!]!, attestation: accounts[idx[rule.attestationPos!]!]!,
        docType: v.getUint16(8, true), seq: v.getUint32(10, true), correction: data[14]!,
      });
    }
  }

  if (kinds.length === 0) return fail('BAD_TX', '등록부 명령이 없음(연산 설정만 있는 거래는 받지 않음)');
  const signers = accounts.slice(1, numSignerAccounts);
  if (signers.length === 0) return fail('BAD_TX', '서버 말고 서명한 사람이 없음');
  const holderSet = new Set(holders);
  for (const s of signers) if (!holderSet.has(s)) return fail('BAD_TX', `서명자 ${s}는 어느 등록부 명령의 보유자도 아님`);
  for (let k = 1; k < numSignerAccounts; k++) {
    if (rawSignatures[k]!.every((b) => b === 0)) return fail('BAD_TX', `서명자 ${accounts[k]}의 서명이 없음`);
  }
  return {
    ok: true,
    transaction,
    signer: holders[0]!,
    signers,
    kinds,
    assets: [...new Set(assets)],
    createRecordAttestations: attestations,
    createRecords,
    units: Math.max(1, kinds.filter((k) => REGISTRY_RULES.find((r) => r.kind === k)!.paysRent).length),
    cost: {
      createRecords: kinds.filter((k) => k === 'createRecord').length,
      registerAssets: kinds.filter((k) => k === 'registerAsset').length,
      signatures: numSignerAccounts, cuLimit, cuPrice, ixCount: ixs.length,
    },
  };
}

/** 서버가 아닌 서명자의 서명이 메시지 바이트에 맞는가(ed25519). 남의 열쇠 이름으로 비율 한도를 써 버리는 일을 막으려고 비율 제한보다 먼저 봄 */
export async function verifyNonServerSignatures(r: InspectOk): Promise<boolean> {
  for (const s of r.signers) {
    const sig = r.transaction.signatures[s];
    if (!sig) return false;
    const key = await getPublicKeyFromAddress(s);
    if (!(await verifySignature(key, sig as SignatureBytes, r.transaction.messageBytes))) return false;
  }
  return true;
}

// ---- 보내기 ----

type SimErr = { err: unknown; logs?: readonly string[] | null; code?: number | null };
const jsonSafe = (v: unknown) => JSON.parse(JSON.stringify(v ?? null, (_, x) => (typeof x === 'bigint' ? x.toString() : x)));

/** 보내기 실패가 "블록해시를 찾지 못함"(거래의 블록해시가 만료됨)인가. 오류 객체의 cause 사슬에서 TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND를 찾음 */
export function isBlockhashExpired(e: unknown): boolean {
  for (let cur: unknown = e, d = 0; cur && d < 8; d++) {
    if (isSolanaError(cur, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/** 체인 오류에서 프로그램 오류 번호(Custom)를 꺼냄. 없으면 null */
export function customCode(err: unknown): number | null {
  const ie = (err as { InstructionError?: [unknown, unknown] } | null)?.InstructionError;
  const inner = ie?.[1] as { Custom?: number | bigint } | undefined;
  return inner && inner.Custom !== undefined ? Number(inner.Custom) : null;
}
const chainRejected = (s: SimErr) =>
  new RelayError('CHAIN_REJECTED', { code: s.code ?? customCode(s.err), err: jsonSafe(s.err), logs: (s.logs ?? []).slice(-10) });

/**
 * sendTransaction 실패가 사전 시뮬레이션(preflight) 실패인가. 맞으면 로그와 프로그램 오류 번호(오류 객체의 cause 사슬에서
 * INSTRUCTION_ERROR__CUSTOM의 context.code)를 꺼냄. 로그가 null이어도 사전 시뮬레이션 실패면 CHAIN_REJECTED 재료.
 * 아니면 null(접속 오류 등: 거래가 이미 나갔을 수 있으므로 "올라가지 않음"으로 답하지 않음)
 */
export function preflightFailure(e: unknown): SimErr | null {
  let pre: SolanaError<typeof SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE> | null = null;
  for (let cur: unknown = e, d = 0; cur && d < 6 && !pre; d++) {
    if (isSolanaError(cur, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) pre = cur;
    else cur = (cur as { cause?: unknown }).cause;
  }
  if (!pre) return null;
  let code: number | null = null;
  let err: unknown = null;
  for (let cur: unknown = pre.cause, d = 0; cur && d < 6; d++) {
    if (isSolanaError(cur)) {
      err ??= { name: 'SolanaError', code: cur.context.__code, context: cur.context };
      if (isSolanaError(cur, SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM)) { code = Number(cur.context.code); break; }
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  const logs = (pre.context as { logs?: readonly string[] | null }).logs ?? [];
  return { err, logs, code };
}

export type RelayRpc = Rpc<SolanaRpcApi>;
export type RelayDeps = {
  rpc: RelayRpc;
  feePayer: KeyPairSigner;
  clock: Clock;
  /** 등록부 프로그램 주소. 없으면 생성된 클라이언트의 주소 */
  registryProgram?: Address;
  /** 성공한 거래가 다룬 자산마다 부름(Task 6: 조회 임시 저장 지우기). kinds는 그 거래의 등록부 명령들 */
  onRecorded?: (asset: Address, info: { kinds: readonly RegistryKind[] }) => void;
  rateLimits?: RateLimits;
  inspectLimits?: InspectLimits;
  waitOpts?: WaitOpts;
  /** 서버 기록. 기본은 console.warn */
  log?: (msg: string) => void;
  /** 확정 전 같은 거래를 다시 보내는 간격(ms). 없으면 RESEND_MS. 시험에서만 바꿈 */
  resendMs?: number;
  /**
   * 서버 표(2판 M1). 있으면 B3 보유자 한도(holder_limits)를 보고 남기며, 확정된 create_record마다 recordUploaded(새 문서 알림, S3)를 부르고
   * 함께 온 기간 표시(period)를 record_periods에 남김. 없으면(옛 시험) 셋 다 하지 않음
   */
  db?: Db;
  /** 보유자 한도. 없으면 운영 값(limits.ts DEFAULT_HOLDER_LIMITS). db가 있을 때만 씀 */
  holderLimits?: HolderLimits;
};

/** 기간 표시 모양: 2026 또는 2026-11 */
const PERIOD_RE = /^\d{4}(-(0[1-9]|1[0-2]))?$/;

/** 보증금 값을 다시 읽는 간격(초, B7). 체인의 보증금 계산 값이 바뀌어도 서버가 옛 값으로 하한을 잡지 않게 */
export const RENT_REFRESH_SEC = 600;
/** 확정 전 같은 서명 거래를 다시 보내는 간격(ms, 설계서 5.6절). 다시 서명하지 않음(G7) */
export const RESEND_MS = 2_000;

/**
 * 서버 잔액의 여유분 = 10 × (기록 계정 보증금 + 문서 카운터 보증금 + 수수료). 보증금은 체인에서 읽어 두고 10분마다 다시 읽음.
 * 보내기 전에는 잔액 ≥ 이 거래의 비용(txCost) + 여유분이어야 함. 시작할 때는 여유분만 봄
 */
export function fundsThreshold(rentAttestation: bigint, rentDocCounter: bigint): bigint {
  return FUNDS_LOW_FACTOR * (rentAttestation + rentDocCounter + FEE_PER_RECORD);
}

export function registerRelay(app: FastifyInstance, deps: RelayDeps): void {
  const rpc = retryingRpc(deps.rpc);
  const server = deps.feePayer.address;
  const programs = { registry: deps.registryProgram ?? REGISTRY_PROGRAM_ADDRESS };
  const rate = deps.rateLimits ?? DEFAULT_RATE_LIMITS;
  const perSigner = new Limiter(deps.clock, rate.perSignerPerMin);
  const global = new Limiter(deps.clock, rate.globalPerMin);
  const attempts = new Limiter(deps.clock, rate.attemptsPerIpPerMin ?? RELAY_ATTEMPTS_PER_IP_PER_MIN);
  // 서버 기록에는 체인 접속 주소(API 키가 들 수 있음)를 남기지 않음(D-51)
  const rawLog = deps.log ?? ((m: string) => console.warn(m));
  const log = (m: string) => rawLog(redactText(m));

  // 보증금은 읽어 두고 RENT_REFRESH_SEC(10분)이 지나면 다시 읽음(B7). 실패하면 다음 요청에서 다시
  let rentsP: Promise<Rents> | undefined;
  let rentsAt = 0;
  const getRents = () => {
    if (rentsP && deps.clock.now() - rentsAt >= RENT_REFRESH_SEC) rentsP = undefined;
    if (!rentsP) {
      rentsAt = deps.clock.now();
      rentsP = (async () => {
        const rent = (size: number) => rpc.getMinimumBalanceForRentExemption(BigInt(size), { commitment: COMMITMENT }).send().then(BigInt);
        const [attestation, docCounter, asset] = await Promise.all([rent(ATTESTATION_ACCOUNT_SIZE_V2), rent(DOC_COUNTER_SIZE), rent(ASSET_V2_SIZE)]);
        return { attestation, docCounter, asset };
      })();
      rentsP.catch(() => { rentsP = undefined; });
    }
    return rentsP;
  };
  // 수수료 지갑 잔액 경고(B3, 0.5 SOL 아래). 같은 경고는 RENT_REFRESH_SEC(10분)에 한 번만 남김
  let warnedAt: number | null = null;
  /** 서버 잔액과 하한(이 거래의 비용 + 여유분). 하한보다 적으면 서버 기록(log)에 남김. cost가 없으면(시작할 때) 여유분만 */
  const fundsLow = async (when: string, cost?: CostInput): Promise<{ low: boolean; balance: bigint; min: bigint }> => {
    const [rents, { value: balance }] = await Promise.all([getRents(), rpc.getBalance(server, { commitment: COMMITMENT }).send()]);
    const min = fundsThreshold(rents.attestation, rents.docCounter) + (cost ? txCost(cost, rents) : 0n);
    const low = BigInt(balance) < min;
    if (low) log(`[relay] SERVER_FUNDS_LOW(${when}): 서버 지갑 ${server} 잔액 ${balance} < 하한 ${min} lamports`);
    if (BigInt(balance) < FEE_PAYER_WARN_LAMPORTS && (warnedAt === null || deps.clock.now() - warnedAt >= RENT_REFRESH_SEC)) {
      warnedAt = deps.clock.now();
      log(`[relay] FEE_PAYER_LOW(${when}): 수수료 지갑 ${server} 잔액 ${balance} < ${FEE_PAYER_WARN_LAMPORTS} lamports(0.5 SOL). 채워 주세요`);
    }
    return { low, balance: BigInt(balance), min };
  };
  const limits = deps.holderLimits ?? DEFAULT_HOLDER_LIMITS;
  const holders = (r: InspectOk) => [...new Set(r.signers)];
  /** B3: 이 비용을 더하면 넘는 한도가 있는 서명자가 있으면 그 오류. db가 없으면 보지 않음 */
  const limitError = (r: InspectOk, cost: number): RelayError | null => {
    if (!deps.db) return null;
    for (const s of holders(r)) {
      const over = overLimit(holderSpent(deps.db, s, deps.clock.now()), cost, limits);
      if (over) return new RelayError(over === 'day' ? 'LIMIT_REACHED' : 'MONTH_LIMIT_REACHED', { holder: s });
    }
    return null;
  };
  /**
   * ADR-0004: 서명자(= 보유자)마다 해지되지 않은 2판 서명자 정보(IssuerV2, ["issuer2", signer])가 있어야 함. 없거나 해지됐으면 NOT_REGISTERED.
   * 그 주소에 남이 돈만 보내 둔 계정(시스템 소유)이나 등록부 소유가 아니거나 읽을 수 없는 자료도 "등록 안 됨"(500이 아니라 403, D-54).
   * 체인 접속 오류는 그대로 던짐
   */
  const requireRegistered = async (signers: Address[]) => {
    for (const s of new Set(signers)) {
      const acc = await fetchEncodedAccount(rpc, await issuer2Pda(s, programs.registry), { commitment: COMMITMENT });
      const readable = acc.exists && acc.programAddress === programs.registry && acc.data.length >= ISSUER_V2_SIZE && startsWith(acc.data, ISSUER_V2_DISCRIMINATOR);
      if (!readable || decodeIssuerV2(acc).data.revokedAt !== 0n) throw new RelayError('NOT_REGISTERED', { signer: s });
    }
  };

  app.addHook('onReady', async () => {
    try {
      await fundsLow('시작');
    } catch (e) {
      log(`[relay] 시작할 때 잔액·보증금을 읽지 못함: ${(e as Error).message}`);
    }
  });

  app.post('/api/relay', async (req) => {
    // 접속지별 시도 수: 성공·실패와 상관없이 모든 요청을 무엇보다 먼저 셈. 넘으면 체인을 읽지 않고 429(P2 재검토, D-54).
    // 실패하는 요청(미등록 새 열쇠, 남의 공개 거래 되풀이 등)이 보낸 거래의 한도에 잡히지 않아 체인 읽기를 끝없이 시키는 일을 막음
    if (!attempts.allow(`ip:${req.ip}`)) throw new RelayError('RATE_LIMITED');
    const body = req.body as { tx?: unknown } | null;
    if (typeof body?.tx !== 'string') throw new RelayError('BAD_TX', 'tx(base64)가 필요함');
    const r = inspectTx(body.tx, server, programs, deps.inspectLimits);
    if (!r.ok) throw new RelayError(r.code, r.detail);
    if (!(await verifyNonServerSignatures(r))) throw new RelayError('BAD_TX', '서명이 메시지와 맞지 않음');
    // 정정은 한 기록에 3건까지(B3, 서버 규칙). 체인을 읽기 전에 거부
    const tooMany = r.createRecords.find((c) => c.correction > MAX_CORRECTIONS_PER_RECORD);
    if (tooMany) throw new RelayError('CORRECTION_LIMIT', { attestation: tooMany.attestation, correction: tooMany.correction });
    // 기간 표시(2판 M1, "어느 기간 문서인가요"): 없거나 YYYY·YYYY-MM. 기록 하나짜리 거래에만 붙임
    const period = (body as { period?: unknown }).period;
    if (period !== undefined && (typeof period !== 'string' || !PERIOD_RE.test(period) || r.createRecords.length !== 1)) {
      throw new RelayError('BAD_TX', 'period는 YYYY 또는 YYYY-MM이고 기록 하나짜리 거래에만 붙일 수 있음');
    }

    // 보증금을 내는 명령 하나가 1건(D-43). 서명자(= 등록부 명령의 보유자, D-51)가 여럿이면 각자의 한도에 같은 건수를 셈.
    // 한도를 넘는 요청은 체인에 닿기 전에 거부. 세는 것은 시뮬레이션이 통과해 서버가 서명해 보낼 때만(P2 코드 리뷰 2)
    const withinLimits = () => r.signers.every((s) => perSigner.wouldAllow(s, r.units)) && global.wouldAllow('all', r.units);
    if (!withinLimits()) throw new RelayError('RATE_LIMITED');

    // ADR-0004: 등록된 보유자의 거래만 서버가 수수료·보증금을 냄(시뮬레이션 전)
    await requireRegistered(r.signers);

    // 블록체인 점검 7번: 기록 주소가 이미 있으면 시뮬레이션 전에 거부. "있음" = SAS 소유이고 자료가 있음(B2, recordExists).
    // 남이 돈만 미리 넣은 주소(시스템 소유, D-37)는 "있음"이 아님(그 밖은 시뮬레이션이 가림)
    for (const att of r.createRecordAttestations) {
      const { value } = await rpc.getAccountInfo(att, { encoding: 'base64', commitment: COMMITMENT, dataSlice: { offset: 0, length: 0 } }).send();
      if (value && recordExists({ owner: value.owner, dataLength: Number(value.space) })) throw new RelayError('ALREADY_RECORDED', { attestation: att });
    }

    const funds = await fundsLow('보내기 전', r.cost);
    if (funds.low) throw new RelayError('SERVER_FUNDS_LOW', { balance: funds.balance.toString(), min: funds.min.toString() });

    // B3 보유자 한도: 이 거래의 비용(넉넉하게 잡은 값)을 더해 넘으면 시뮬레이션 전에 거부(서버 잔액 부족은 서버 탓이라 먼저 알림)
    const cost = Number(txCost(r.cost, await getRents()));
    const over = limitError(r, cost);
    if (over) throw over;

    // 받은 바이트 그대로 시뮬레이션(서버 서명 자리는 비어 있으므로 서명 검사는 끔)
    const sim = await rpc
      .simulateTransaction(body.tx as never, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: COMMITMENT })
      .send();
    if (sim.value.err === 'BlockhashNotFound') throw new RelayError('BLOCKHASH_EXPIRED');
    if (sim.value.err) throw chainRejected({ err: sim.value.err, logs: sim.value.logs });

    // 이제 서버가 서명해 보냄: 여기서 셈. 기다리는 동안 다른 요청이 한도를 썼을 수 있으므로 다시 보고 곧바로 셈(사이에 await 없음)
    if (!withinLimits()) throw new RelayError('RATE_LIMITED');
    const overNow = limitError(r, cost);
    if (overNow) throw overNow;
    for (const s of r.signers) perSigner.record(s, r.units);
    global.record('all', r.units);
    if (deps.db) for (const s of holders(r)) addHolderSpend(deps.db, s, deps.clock.now(), cost);

    // 메시지는 그대로, 납부자 서명 자리만 채움
    const signed = await partiallySignTransaction([deps.feePayer.keyPair], r.transaction);
    if (signed.messageBytes !== r.transaction.messageBytes) throw new Error('메시지가 바뀜');
    const wire = getBase64EncodedWireTransaction(signed);
    const signature = getSignatureFromTransaction(signed);
    // 거래의 블록해시 수명은 가장 최근 블록해시의 수명을 넘지 않음: 그것을 확정 대기의 상한으로 씀
    const { value: latest } = await rpc.getLatestBlockhash({ commitment: COMMITMENT }).send();
    try {
      await rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT }).send();
    } catch (e) {
      if (isBlockhashExpired(e)) throw new RelayError('BLOCKHASH_EXPIRED');
      const pre = preflightFailure(e);
      if (pre) throw chainRejected(pre);
      log(`[relay] NOT_CONFIRMED(보내기) ${signature}: ${(e as Error).message}`);
      throw new RelayError('NOT_CONFIRMED', { signature });
    }
    // 확정 전에는 같은 바이트를 RESEND_MS마다 다시 보냄(다시 서명하지 않음, 5.6절). 실패는 무시(확정 대기가 결과를 정함)
    const resend = setInterval(() => {
      rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: COMMITMENT, skipPreflight: true }).send().catch(() => {});
    }, deps.resendMs ?? RESEND_MS);
    try {
      await waitForConfirmation(rpc as unknown as WaitRpc, signature, latest.lastValidBlockHeight, deps.waitOpts);
    } catch (e) {
      if (e instanceof TransactionFailedError) throw chainRejected({ err: e.err, logs: [] });
      // 확정 대기 중 블록해시 수명이 지남(D-108(4)): 새 거래로 다시 서명하면 됨(P4-08)
      if (e instanceof BlockhashExpiredError) throw new RelayError('BLOCKHASH_EXPIRED');
      log(`[relay] NOT_CONFIRMED(확정 대기) ${signature}: ${(e as Error).message}`);
      throw new RelayError('NOT_CONFIRMED', { signature });
    } finally {
      clearInterval(resend);
    }
    // 확정된 뒤의 일은 응답을 바꾸지 않음(임시 저장 지우기가 실패해도 서명 번호는 돌려줌)
    if (deps.db) {
      const db = deps.db;
      try {
        const at = deps.clock.now();
        db.transaction(() => {
          for (const c of r.createRecords) recordUploaded(db, c.asset, c.docType, at);
          if (typeof period === 'string' && r.createRecords.length === 1) {
            const c = r.createRecords[0]!;
            db.prepare('INSERT OR REPLACE INTO record_periods(record, asset, period) VALUES(?,?,?)').run(c.attestation, c.asset, period);
          }
        })();
      } catch (e) {
        log(`[relay] 확정 뒤 새 문서 줄 남기기 실패: ${(e as Error).message}`);
      }
    }
    for (const a of r.assets) {
      try {
        deps.onRecorded?.(a, { kinds: r.kinds });
      } catch (e) {
        log(`[relay] onRecorded(${a}) 실패: ${(e as Error).message}`);
      }
    }
    return { signature };
  });
}
