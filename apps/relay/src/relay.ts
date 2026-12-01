// 7-1번 탭 8.3절 API-01 POST /api/relay 거래 중계 (5번 탭 2.3절, 3번 탭 2.1절).
// 서버는 받은 거래에 수수료 서명만 더해 보낸다. 누구의 서명도 대신하지 않고, 거래의 내용(메시지 바이트)을 바꾸지 않는다(CLAUDE.md 5절).
// 검사 순서 (8.3절): ① base64를 거래로 풀기 ② 수수료 납부자가 서버 공개키인가 ③ 모든 명령의 프로그램이 증명 규격 또는 등록부인가
// (연산 한도 설정 명령은 허용) ④ 서버 공개키가 각 명령의 payer 자리에만 있는가 ⑤ 서버가 아닌 서명자 한 명의 공개키로
// 1분에 30건을 넘지 않는가 ⑥ 서버 서명을 더해 보내고 확정을 기다림 ⑦ 거래 번호를 돌려줌.
//
// 받는 것: {"transaction": "<보유자가 서명한 거래의 base64>"}. 돌려주는 것: {"signature": "<거래 번호>"}.
// 칸 이름은 5번 탭·7-1번 탭에 없어 정함(보고서 참고).
import type { FastifyInstance } from "fastify";
import {
  getBase64EncodedWireTransaction, getCompiledTransactionMessageDecoder, getPublicKeyFromAddress,
  getSignatureFromTransaction, getTransactionDecoder, partiallySignTransaction, verifySignature,
  type Address, type KeyPairSigner, type Rpc, type Signature, type SolanaRpcApi, type Transaction,
} from "@solana/kit";
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from "sas-lib";
import { instructionDisc } from "@ppr/core";
import { ApiError, decodeBase64 } from "./errors";
import { now } from "./clock";

/** 연산 예산 프로그램. 이 가운데 연산 한도 설정(SetComputeUnitLimit, 명령 번호 2)만 허용 (8.3절 ③) */
export const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111" as Address;
const SET_COMPUTE_UNIT_LIMIT = 2;
export const RATE_LIMIT = { count: 30, windowSec: 60 } as const;

/** 등록부 명령 구분값의 16진수 글자. 구분값 계산은 core의 instructionDisc 하나만 씀 (CLAUDE.md 4절) */
const anchorDisc = (name: string) => Buffer.from(instructionDisc(name)).toString("hex");

/**
 * 명령마다 "payer" 자리(계정 목록의 몇 번째인지). payer 자리가 없는 명령은 null.
 * 등록부: 7-1번 탭 4.2절의 계정 순서 (core/registry.ts의 명령 만들기와 같음).
 * 증명 규격: sas-lib 1.0.10의 명령 형식. payer가 있는 명령은 모두 첫째(0번) 자리.
 */
const REGISTRY_PAYER_SLOT = new Map<string, number | null>([
  [anchorDisc("init_config"), 1],
  [anchorDisc("register_issuer"), 1],
  [anchorDisc("revoke_issuer"), null],
  [anchorDisc("register_asset"), 1],
  [anchorDisc("change_commitment"), null],
]);
/** 증명 규격 명령 번호 → payer 자리. 0 createCredential, 1 createSchema, 3 changeAuthorizedSigners, 4 changeSchemaDescription,
 * 5 changeSchemaVersion, 6 createAttestation, 9 tokenizeSchema, 10 createTokenizedAttestation.
 * 2 changeSchemaStatus와 228 emitEvent는 payer가 없음.
 * 7 closeAttestation과 11 closeTokenizedAttestation(기록 닫기)은 일부러 넣지 않는다. 서버가 그 명령의 어느 자리에 있든
 * (payer 자리 포함) ④에서 PAYER_MISUSE로 거부된다. 올라간 기록은 지우지 않고(1번 탭 5.3절, CLAUDE.md 5절
 * "올라간 기록을 지우거나 고치는 기능을 만듦" 금지), 중계 서버에는 닫는 기능을 두지 않기 때문이다(DECISIONS.md D-89).
 * 그 밖의 명령을 좁히는 일(D-44)은 사람이 정한다 */
/** 중계하지 않는 증명 규격 명령: 7 closeAttestation, 11 closeTokenizedAttestation (③) */
const CLOSE_INSTRUCTIONS = new Set([7, 11]);
const SAS_PAYER_SLOT = new Map<number, number>([[0, 0], [1, 0], [3, 0], [4, 0], [5, 0], [6, 0], [9, 0], [10, 0]]);

function payerSlot(program: Address, registry: Address, data: ArrayLike<number>): number | null {
  if (program === SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS) return data.length ? SAS_PAYER_SLOT.get(data[0]) ?? null : null;
  if (program === registry) return data.length >= 8 ? REGISTRY_PAYER_SLOT.get(Buffer.from(Array.from(data).slice(0, 8)).toString("hex")) ?? null : null;
  return null;
}

export interface CheckedTx {
  tx: Transaction;
  /** 서버가 아닌 서명자들 (⑤의 셈에 씀) */
  signers: Address[];
}

/** ①~④와 서명 확인. 통과하지 못하면 ApiError. 거래는 바꾸지 않는다 */
export async function checkRelayTx(b64: unknown, opts: { server: Address; registry: Address }): Promise<CheckedTx> {
  // ① base64를 거래로 풀기
  const bytes = decodeBase64(b64);
  if (!bytes || bytes.length === 0) throw new ApiError(400, "BAD_TX", "거래가 base64 글자가 아닙니다.");
  let tx: Transaction;
  let msg: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    tx = getTransactionDecoder().decode(bytes) as Transaction;
    msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  } catch {
    throw new ApiError(400, "BAD_TX", "거래로 풀리지 않습니다.");
  }
  const keys = msg.staticAccounts;
  // 주소 조회표를 쓰면 계정 일부가 메시지 밖에 있어 ④를 검사할 수 없음 → 받지 않음 (7-1번 탭에 없는 경우라 정함, 보고서 참고)
  const lookups = (msg as { addressTableLookups?: readonly unknown[] }).addressTableLookups;
  if (lookups && lookups.length > 0)
    throw new ApiError(400, "BAD_TX", "주소 조회표(address lookup table)를 쓰는 거래는 받지 않습니다.");

  // ② 수수료 납부자(첫째 계정)가 서버 공개키인가
  if (keys[0] !== opts.server)
    throw new ApiError(400, "PAYER_MISMATCH", `거래의 수수료 납부자가 중계 서버(${opts.server})가 아닙니다.`);

  // ③ 명령의 프로그램
  for (const ix of msg.instructions) {
    const program = keys[ix.programAddressIndex];
    const data = ix.data ?? new Uint8Array();
    // 기록 닫기(증명 규격 7 closeAttestation, 11 closeTokenizedAttestation)는 누가 payer이든 중계하지 않는다.
    // 서버가 거래 수수료를 내면 기록을 지우는 일을 돕는 셈이기 때문 (1번 탭 5.3절 "지우지 않습니다", CLAUDE.md 5절, D-89)
    if (program === SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS && CLOSE_INSTRUCTIONS.has(data[0]))
      throw new ApiError(400, "PROGRAM_NOT_ALLOWED", "기록 닫기 거래는 중계하지 않습니다. 올라간 기록은 지우지 않고 정정 기록으로 바로잡습니다. 정정은 기록 올리기 화면의 \"정정\"에서 하세요.");
    if (program === SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS || program === opts.registry) continue;
    if (program === COMPUTE_BUDGET_PROGRAM && data[0] === SET_COMPUTE_UNIT_LIMIT) continue;
    throw new ApiError(400, "PROGRAM_NOT_ALLOWED", `증명 규격과 등록부 프로그램이 아닌 명령이 있습니다: ${program}`);
  }

  // ④ 서버 공개키는 각 명령의 payer 자리에만
  for (const ix of msg.instructions) {
    const program = keys[ix.programAddressIndex];
    const slot = payerSlot(program, opts.registry, ix.data ?? new Uint8Array());
    (ix.accountIndices ?? []).forEach((k, j) => {
      if (keys[k] === opts.server && j !== slot)
        throw new ApiError(400, "PAYER_MISUSE", "중계 서버 공개키가 수수료·보증금을 내는 자리(payer) 말고 다른 자리에 있습니다.");
    });
  }

  // 서버가 아닌 서명자는 모두 이미 서명했어야 함. 서버는 빠진 서명을 채우지 않는다 (3번 탭 2.1절)
  const signerKeys = keys.slice(0, msg.header.numSignerAccounts);
  const signers: Address[] = [];
  for (const k of signerKeys) {
    if (k === opts.server) continue;
    const sig = tx.signatures[k];
    if (!sig || !(await verifySignature(await getPublicKeyFromAddress(k), sig, tx.messageBytes)))
      throw new ApiError(400, "BAD_TX", `서명자 ${k}의 서명이 없거나 맞지 않습니다.`);
    signers.push(k);
  }
  return { tx, signers };
}

/** ⑤ 서버가 아닌 서명자 한 명의 공개키로 1분에 30건 (메모리에 둠. 서버를 다시 켜면 처음부터 셈) */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number = RATE_LIMIT.count, private windowSec: number = RATE_LIMIT.windowSec) {}
  /** 모두 한도 안이면 한 건씩 세고 true. 한 명이라도 넘으면 세지 않고 false */
  take(keys: string[]): boolean {
    const t = now();
    const recent = keys.map((k) => (this.hits.get(k) ?? []).filter((x) => x > t - this.windowSec));
    if (recent.some((r) => r.length >= this.limit)) return false;
    keys.forEach((k, i) => this.hits.set(k, [...recent[i], t]));
    return true;
  }
}

/** ⑥ 체인에 보내고 확정을 기다림. 시험에서는 가짜로 바꿔 끼움 */
export interface Sender {
  send(tx: Transaction): Promise<string>;
}

const jsonSafe = (v: unknown) => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

/** 체인이 거부한 내용을 그대로 담음 (8.3절 CHAIN_REJECTED) */
function chainRejected(e: unknown): ApiError {
  const any = e as { message?: string; context?: Record<string, unknown>; cause?: { message?: string; context?: unknown } };
  const ctx = any?.context ?? {};
  const logs = Array.isArray(ctx.logs) ? (ctx.logs as string[]) : [];
  const message = [any?.message, any?.cause?.message].filter(Boolean).join(" | ") || String(e);
  return new ApiError(422, "CHAIN_REJECTED", message, { logs, err: jsonSafe(any?.cause?.context ?? null) });
}

export function rpcSender(rpc: Rpc<SolanaRpcApi>, opts: { timeoutMs?: number; pollMs?: number } = {}): Sender {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const pollMs = opts.pollMs ?? 500;
  return {
    async send(tx) {
      const wire = getBase64EncodedWireTransaction(tx as Parameters<typeof getBase64EncodedWireTransaction>[0]);
      const signature = getSignatureFromTransaction(tx as Parameters<typeof getSignatureFromTransaction>[0]);
      try {
        await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
      } catch (e) {
        throw chainRejected(e);
      }
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const st = (await rpc.getSignatureStatuses([signature as Signature]).send()).value[0];
        if (st?.err) {
          const tx2 = await rpc.getTransaction(signature as Signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "json" }).send().catch(() => null);
          throw new ApiError(422, "CHAIN_REJECTED", `체인이 거래를 거부했습니다: ${JSON.stringify(jsonSafe(st.err))}`,
            { logs: (tx2?.meta?.logMessages ?? []) as string[], err: jsonSafe(st.err), signature });
        }
        if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return signature;
        await new Promise((r) => setTimeout(r, pollMs));
      }
      // 확정을 기다리다 시간이 다 됨. 화면이 "거래 번호 (번호)로 확인" 문구를 채울 수 있게 거래 번호를 함께 줌 (점검 보고서 A-14, 보고서 참고)
      throw new ApiError(504, "NOT_CONFIRMED", "거래가 아직 확정되지 않았습니다. 거래 번호로 확인한 뒤 다시 시도하세요.", { signature });
    },
  };
}

export function registerRelayRoutes(app: FastifyInstance, ctx: { feePayer: KeyPairSigner; registry: Address; sender: Sender; limiter: RateLimiter }) {
  app.post("/api/relay", async (req) => {
    const body = (req.body ?? {}) as { transaction?: unknown };
    const { tx, signers } = await checkRelayTx(body.transaction, { server: ctx.feePayer.address, registry: ctx.registry });
    // ⑤
    if (!ctx.limiter.take(signers))
      throw new ApiError(429, "RATE_LIMITED", `같은 지갑으로 1분에 ${RATE_LIMIT.count}건을 넘게 보냈습니다. 잠시 뒤 다시 시도하세요.`);
    // ⑥ 서버 서명만 더함. 메시지 바이트는 그대로이고 다른 서명 자리는 건드리지 않는다
    const signed = await partiallySignTransaction([ctx.feePayer.keyPair], tx as Parameters<typeof partiallySignTransaction>[1]);
    const signature = await ctx.sender.send(signed as unknown as Transaction);
    // ⑦
    return { signature };
  });
}
