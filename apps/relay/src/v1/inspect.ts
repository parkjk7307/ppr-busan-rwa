/**
 * 1판 거래 검사 inspectTx의 고정 사본(DECISIONS D-C3-1). 중계 서버(src/relay.ts)는 2판 명령만 받는다.
 * 아직 2판으로 옮기지 않은 화면(apps/web)의 거래 만들기 시험만 이것을 쓴다(1판 화면 거래가 1판 규칙에 맞는지).
 * 계획 M1이 화면 거래를 2판으로 옮긴 뒤 이 파일을 지운다. 코드는 옮기기 전 relay.ts 그대로.
 * @deprecated 2판은 `@ppr/relay/relay`의 inspectTx
 */
import { getCompiledTransactionMessageDecoder, getTransactionDecoder, type Address, type Transaction } from '@solana/kit';
import {
  CHANGE_COMMITMENT_DISCRIMINATOR,
  CREATE_RECORD_DISCRIMINATOR,
  REGISTER_ASSET_DISCRIMINATOR,
  REGISTRY_PROGRAM_ADDRESS,
} from '@ppr/registry-client/v1';

export const COMPUTE_BUDGET_PROGRAM_ADDRESS = 'ComputeBudget111111111111111111111111111111' as Address;

/** 거래 하나의 크기 상한(바이트). 네트워크의 패킷 크기 */
export const MAX_TX_BYTES = 1232;
/** 그 base64 글자 수 상한(4 × ceil(1232 / 3)). 넘으면 풀기 전에 거부 */
export const MAX_TX_BASE64_CHARS = 4 * Math.ceil(MAX_TX_BYTES / 3);
/** register_asset는 거래 하나에 이것까지(보증금을 내는 명령으로 서버 지갑을 비우는 일을 줄임) */
export const MAX_REGISTER_ASSET_PER_TX = 1;

export type InspectLimits = { maxIxs: number; maxCuLimit: number; maxCuPrice: bigint };
export const DEFAULT_LIMITS: InspectLimits = { maxIxs: 5, maxCuLimit: 200_000, maxCuPrice: 1_000n };

export type RelayCode =
  | 'BAD_TX' | 'PAYER_MISMATCH' | 'PROGRAM_NOT_ALLOWED' | 'PAYER_MISUSE' | 'RATE_LIMITED'
  | 'ALREADY_RECORDED' | 'SERVER_FUNDS_LOW' | 'CHAIN_REJECTED' | 'NOT_CONFIRMED' | 'BLOCKHASH_EXPIRED' | 'NOT_REGISTERED';

export type RegistryKind = 'createRecord' | 'registerAsset' | 'changeCommitment';
/** 받는 등록부 명령: 구분값, 계정 수(생성된 클라이언트의 순서), payer 자리, 자산 자리 */
const REGISTRY_RULES: { kind: RegistryKind; disc: Uint8Array; accounts: number; payerPos: number | null; assetPos: number; attestationPos?: number; paysRent: boolean }[] = [
  // holder, payer, config, issuer, asset, attester, credential, schema, attestation, sasProgram, systemProgram, recordTime, previousAttestation
  { kind: 'createRecord', disc: CREATE_RECORD_DISCRIMINATOR, accounts: 13, payerPos: 1, assetPos: 4, attestationPos: 8, paysRent: true },
  // holder, payer, asset, systemProgram
  { kind: 'registerAsset', disc: REGISTER_ASSET_DISCRIMINATOR, accounts: 4, payerPos: 1, assetPos: 2, paysRent: true },
  // holder, asset
  { kind: 'changeCommitment', disc: CHANGE_COMMITMENT_DISCRIMINATOR, accounts: 2, payerPos: null, assetPos: 1, paysRent: false },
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
  /** 비율 제한에서 세는 건수: 보증금을 내는 명령(create_record, register_asset) 수. 없으면 1 */
  units: number;
  /** 이 거래의 비용 계산 재료(txCost) */
  cost: CostInput;
};
export type InspectFail = { ok: false; code: Exclude<RelayCode, 'RATE_LIMITED' | 'ALREADY_RECORDED' | 'SERVER_FUNDS_LOW' | 'CHAIN_REJECTED' | 'NOT_CONFIRMED' | 'BLOCKHASH_EXPIRED' | 'NOT_REGISTERED'>; detail: string };
/** 거래 하나의 비용 재료: 보증금을 내는 명령 수, 서명 수, 연산 한도·가격(없으면 null), 명령 수 */
export type CostInput = { createRecords: number; registerAssets: number; signatures: number; cuLimit: number | null; cuPrice: bigint | null; ixCount: number };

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
    holders.push(accounts[idx[0]!]!); // 세 명령 모두 계정 0이 holder(생성된 클라이언트의 순서)
    if (rule.kind === 'registerAsset' && kinds.filter((k) => k === 'registerAsset').length > MAX_REGISTER_ASSET_PER_TX)
      return fail('BAD_TX', `${at}: register_asset는 거래 하나에 ${MAX_REGISTER_ASSET_PER_TX}개까지`);
    assets.push(accounts[idx[rule.assetPos]!]!);
    if (rule.attestationPos !== undefined) attestations.push(accounts[idx[rule.attestationPos]!]!);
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
    units: Math.max(1, kinds.filter((k) => REGISTRY_RULES.find((r) => r.kind === k)!.paysRent).length),
    cost: {
      createRecords: kinds.filter((k) => k === 'createRecord').length,
      registerAssets: kinds.filter((k) => k === 'registerAsset').length,
      signatures: numSignerAccounts, cuLimit, cuPrice, ixCount: ixs.length,
    },
  };
}
