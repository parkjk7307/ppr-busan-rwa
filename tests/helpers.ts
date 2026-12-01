// 체인 통합 시험의 공통 준비. 시험용 체인에 증명 규격을 복제해 올린 상태에서 시작 (6번 탭 3.1절)
// 설정(5.1절)과 등록·해지 거래(4.3절)는 스크립트와 같은 함수(scripts/lib/chain.ts)를 쓴다
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createKeyPairSignerFromBytes, type Address, type Instruction, type KeyPairSigner, type Rpc, type SolanaRpcApi } from "@solana/kit";
import {
  connect, ensureChain, fundLocal, programId as scriptProgramId, registerHolderIxs as libRegisterHolderIxs,
  revokeHolderIxs as libRevokeHolderIxs,
} from "../scripts/lib/chain";

export { CREDENTIAL_NAME, LAYOUT, FIELD_NAMES } from "../scripts/lib/chain";
export const ROOT = join(import.meta.dirname, "..");
export const RPC_URL = process.env.ANCHOR_PROVIDER_URL ?? process.env.RPC_URL ?? "http://127.0.0.1:8899";
const conn = connect(RPC_URL);
/** 시험용 체인의 접속점. 시험은 늘 시험용 체인에서 돌아 시험용 체인의 명령까지 있는 형(Rpc<SolanaRpcApi>)으로 둠
 *  (중계 서버의 chainReader·rpcSender, 판정기의 loadJudgeInput이 이 형을 받음) */
export const rpc = conn.rpc as unknown as Rpc<SolanaRpcApi>;

export function programId(): Address {
  return scriptProgramId();
}

export async function key(name: string): Promise<KeyPairSigner> {
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, "keys", `${name}.json`), "utf8"))));
}

/** 잔액이 1 SOL보다 적으면 5 SOL을 받아 둠 (시험은 늘 시험용 체인에서 돎) */
export async function fund(...who: KeyPairSigner[]) {
  await fundLocal({ ...conn, local: true }, ...who.map((w) => w.address));
}

export async function send(feePayer: KeyPairSigner, ixs: Instruction[]): Promise<string> {
  return conn.send(feePayer, ixs);
}

/** 거래 실패에서 Anchor 오류 번호(6000~)를 꺼냄 */
export function anchorCode(e: unknown): number | undefined {
  const s = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + String((e as Error)?.message);
  const m = s.match(/custom program error: #?(0x[0-9a-f]+|\d+)/i) ?? s.match(/"Custom":\s*(\d+)/) ?? s.match(/Error Number: (\d+)/);
  return m ? Number(m[1]) : undefined;
}

/** 거래가 실패하면 오류 번호(anchorCode와 같은 방법)와 오류 전체의 글자(프로그램 로그 포함)를, 성공하면 undefined.
 *  "아무 오류나 실패로 치지" 않고 기대한 이유인지 보기 위해 씀 */
export async function failureOf(p: Promise<unknown>): Promise<{ code: number | undefined; text: string } | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    const text = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + " " + String((e as Error)?.message);
    return { code: anchorCode(e), text };
  }
}

export async function accountBytes(a: Address): Promise<Uint8Array | null> {
  const r = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
  return r.value ? Uint8Array.from(Buffer.from(r.value.data[0], "base64")) : null;
}

export interface Chain { program: Address; admin: KeyPairSigner; feePayer: KeyPairSigner; credential: Address; schemas: Address[]; config: Address }

/** 5.1절의 설정을 시험용 체인에 한 번 해 둠 (이미 있으면 건너뜀). pnpm setup:chain과 같은 함수 */
export async function setupChain(): Promise<Chain> {
  const program = programId();
  const admin = await key("admin");
  const feePayer = await key("fee-payer");
  await fund(admin, feePayer);
  const { credential, schemas, config } = await ensureChain(conn, program, admin);
  return { program, admin, feePayer, credential, schemas, config };
}

/** ISS-01: CH-01과 CH-07을 한 거래에 (4.3절). 관리 열쇠가 서명하고 냄 */
export async function registerHolderIxs(c: Chain, signer: Address, name: string): Promise<Instruction[]> {
  return libRegisterHolderIxs(conn.rpc, { program: c.program, admin: c.admin, payer: c.admin, credential: c.credential, config: c.config }, signer, name);
}

/** ISS-02: CH-07과 CH-02를 한 거래에 (4.3절) */
export async function revokeHolderIxs(c: Chain, signer: Address, reason: number): Promise<Instruction[]> {
  return libRevokeHolderIxs(conn.rpc, { program: c.program, admin: c.admin, payer: c.admin, credential: c.credential, config: c.config }, signer, reason);
}

export async function blockTimeOf(sig: string): Promise<number> {
  const tx = await rpc.getTransaction(sig as never, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "json" }).send();
  return Number(tx!.blockTime);
}

export async function newHolder(): Promise<KeyPairSigner> {
  const { generateKeyPairSigner } = await import("@solana/kit");
  return generateKeyPairSigner();
}
