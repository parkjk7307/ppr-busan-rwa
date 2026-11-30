// 체인 통합 시험의 공통 준비. 시험용 체인에 증명 규격을 복제해 올린 상태에서 시작 (6번 탭 3.1절)
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createSolanaRpcSubscriptions,
  createTransactionMessage, getSignatureFromTransaction, lamports, pipe, sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  type Address, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import {
  deriveCredentialPda, deriveSchemaPda, fetchMaybeCredential, fetchMaybeSchema, fetchCredential,
  getCreateCredentialInstruction, getCreateSchemaInstruction, getChangeAuthorizedSignersInstruction,
} from "sas-lib";
import { SCHEMA_NAME, configPda, initConfigIx, issuerPda, registerIssuerIx, revokeIssuerIx, nameHash } from "@ppr/core";

export const ROOT = join(import.meta.dirname, "..");
export const RPC_URL = process.env.ANCHOR_PROVIDER_URL ?? process.env.RPC_URL ?? "http://127.0.0.1:8899";
export const rpc = createSolanaRpc(RPC_URL);
const rpcSubscriptions = createSolanaRpcSubscriptions(RPC_URL.replace(/^http/, "ws").replace(":8899", ":8900"));
const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

export const CREDENTIAL_NAME = "ppr-registry-v1"; // 7-1번 탭 5.1절
export const LAYOUT = Uint8Array.from([4, 4, 0, 2, 0, 4, 4, 0]); // 7-1번 탭 5.2절
export const FIELD_NAMES = ["assetA", "assetB", "version", "period", "correction", "docHashA", "docHashB", "reason"];

export function programId(): Address {
  const idl = join(ROOT, "target", "idl", "registry.json");
  if (process.env.REGISTRY_PROGRAM_ID) return process.env.REGISTRY_PROGRAM_ID as Address;
  if (!existsSync(idl)) throw new Error("target/idl/registry.json 없음. anchor build 먼저");
  return JSON.parse(readFileSync(idl, "utf8")).address as Address;
}

export async function key(name: string): Promise<KeyPairSigner> {
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, "keys", `${name}.json`), "utf8"))));
}

export async function fund(...who: KeyPairSigner[]) {
  for (const w of who) {
    const bal = (await rpc.getBalance(w.address).send()).value;
    if (bal < 1_000_000_000n) {
      const sig = await rpc.requestAirdrop(w.address, lamports(5_000_000_000n)).send();
      for (let i = 0; i < 30; i++) {
        const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
        if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") break;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }
}

export async function send(feePayer: KeyPairSigner, ixs: Instruction[]): Promise<string> {
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], { commitment: "confirmed" });
  return getSignatureFromTransaction(tx);
}

/** 거래 실패에서 Anchor 오류 번호(6000~)를 꺼냄 */
export function anchorCode(e: unknown): number | undefined {
  const s = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + String((e as Error)?.message);
  const m = s.match(/custom program error: #?(0x[0-9a-f]+|\d+)/i) ?? s.match(/"Custom":\s*(\d+)/) ?? s.match(/Error Number: (\d+)/);
  return m ? Number(m[1]) : undefined;
}

export async function accountBytes(a: Address): Promise<Uint8Array | null> {
  const r = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
  return r.value ? Uint8Array.from(Buffer.from(r.value.data[0], "base64")) : null;
}

export interface Chain { program: Address; admin: KeyPairSigner; feePayer: KeyPairSigner; credential: Address; schemas: Address[]; config: Address }

/** 5.1절의 설정을 시험용 체인에 한 번 해 둠 (이미 있으면 건너뜀) */
export async function setupChain(): Promise<Chain> {
  const program = programId();
  const admin = await key("admin");
  const feePayer = await key("fee-payer");
  await fund(admin, feePayer);
  const [credential] = await deriveCredentialPda({ authority: admin.address, name: CREDENTIAL_NAME });
  const ixs: Instruction[] = [];
  if (!(await fetchMaybeCredential(rpc, credential)).exists)
    ixs.push(getCreateCredentialInstruction({ payer: admin, credential, authority: admin, name: CREDENTIAL_NAME, signers: [] }));
  const schemas: Address[] = [];
  for (const code of [1, 2, 3]) {
    const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME[code], version: 1 });
    schemas.push(schema);
    if (!(await fetchMaybeSchema(rpc, schema)).exists)
      ixs.push(getCreateSchemaInstruction({ payer: admin, authority: admin, credential, schema, name: SCHEMA_NAME[code],
        description: SCHEMA_NAME[code], fieldNames: FIELD_NAMES, layout: LAYOUT }));
  }
  if (ixs.length) await send(admin, ixs);
  const config = await configPda(program);
  if (!(await accountBytes(config)))
    await send(admin, [initConfigIx({ programId: program, admin, payer: admin, config, credential, schemas })]);
  return { program, admin, feePayer, credential, schemas, config };
}

/** ISS-01: CH-01과 CH-07을 한 거래에 (4.3절) */
export async function registerHolderIxs(c: Chain, signer: Address, name: string): Promise<Instruction[]> {
  const cred = await fetchCredential(rpc, c.credential);
  const issuer = await issuerPda(c.program, signer);
  return [
    registerIssuerIx({ programId: c.program, admin: c.admin, payer: c.admin, config: c.config, issuer, signer, nameHash: nameHash(name) }),
    getChangeAuthorizedSignersInstruction({ payer: c.admin, authority: c.admin, credential: c.credential,
      signers: [...cred.data.authorizedSigners.filter((s) => s !== signer), signer] }),
  ];
}

/** ISS-02: CH-07과 CH-02를 한 거래에 (4.3절) */
export async function revokeHolderIxs(c: Chain, signer: Address, reason: number): Promise<Instruction[]> {
  const cred = await fetchCredential(rpc, c.credential);
  const issuer = await issuerPda(c.program, signer);
  return [
    getChangeAuthorizedSignersInstruction({ payer: c.admin, authority: c.admin, credential: c.credential,
      signers: cred.data.authorizedSigners.filter((s) => s !== signer) }),
    revokeIssuerIx({ programId: c.program, admin: c.admin, config: c.config, issuer, reason }),
  ];
}

export async function blockTimeOf(sig: string): Promise<number> {
  const tx = await rpc.getTransaction(sig as never, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).send();
  return Number(tx!.blockTime);
}

export async function newHolder(): Promise<KeyPairSigner> {
  const { generateKeyPairSigner } = await import("@solana/kit");
  return generateKeyPairSigner();
}
