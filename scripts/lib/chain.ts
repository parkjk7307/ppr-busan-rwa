// 스크립트(setup-chain, seed, demo-upload)와 체인 통합 시험(tests/helpers.ts)이 함께 쓰는 체인 작업.
// 계산(해시, 고유 번호, 자료, 주소)은 모두 @ppr/core의 함수를 쓰고, 여기에는 "거래를 만들어 보내는 일"만 둔다.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createSolanaRpcSubscriptions,
  createTransactionMessage, devnet, getAddressDecoder, getAddressEncoder, getSignatureFromTransaction, lamports, pipe,
  sendAndConfirmTransactionFactory, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address, type Instruction, type KeyPairSigner, type TransactionSigner,
} from "@solana/kit";
import {
  deriveAttestationPda, deriveCredentialPda, deriveSchemaPda, fetchCredential, fetchMaybeCredential, fetchMaybeSchema,
  getChangeAuthorizedSignersInstruction, getCreateAttestationInstruction, getCreateCredentialInstruction,
  getCreateSchemaInstruction,
} from "sas-lib";
import {
  DEPLOYED_REGISTRY_PROGRAM_ID as CORE_DEPLOYED_REGISTRY_PROGRAM_ID, SCHEMA_NAME, configPda, decodeConfig, initConfigIx,
  nameHash, recordAttestationArgs, recordNonce, registerHolderIxs as coreRegisterHolderIxs, revokeHolderIxs as coreRevokeHolderIxs,
} from "@ppr/core";

export const ROOT = join(import.meta.dirname, "..", "..");

/** 7-1번 탭 5.1절 1번. 서비스 이름이 정해지면 바꿈(CHK-D07) */
export const CREDENTIAL_NAME = "ppr-registry-v1";
/** 7-1번 탭 5.2절. 세 양식이 같음. 크기의 합 16+16+1+4+1+16+16+1 = 71 */
export const LAYOUT = Uint8Array.from([4, 4, 0, 2, 0, 4, 4, 0]);
export const FIELD_NAMES = ["assetA", "assetB", "version", "period", "correction", "docHashA", "docHashB", "reason"];
/** 양식을 만드는 항목 코드 (7-1번 탭 5.1절 3번: 항목 1, 2, 3) */
export const SCHEMA_ITEMS = [1, 2, 3] as const;
/**
 * 등록부 프로그램 주소의 마지막 기본값. 개발망에 올린 주소(DECISIONS.md "개발망에 올린 것")와 같다.
 * 환경 변수 REGISTRY_PROGRAM_ID → target/idl/registry.json → 이 값의 순서로 정한다.
 */
export const DEPLOYED_REGISTRY_PROGRAM_ID = CORE_DEPLOYED_REGISTRY_PROGRAM_ID as Address;

export type Rpc = ReturnType<typeof createSolanaRpc>;
export type Send = (feePayer: TransactionSigner, ixs: Instruction[]) => Promise<string>;
export interface Conn { rpcUrl: string; local: boolean; rpc: Rpc; send: Send }

export const isLocalUrl = (url: string) => /\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/.test(url);

/** 접속점의 웹소켓 주소: http→ws, https→wss. 포트가 적혀 있으면 솔라나 관례대로 그다음 번호 */
export function wsUrlOf(rpcUrl: string): string {
  const u = new URL(rpcUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  if (u.port) u.port = String(Number(u.port) + 1);
  return u.toString();
}

/**
 * 개발망 쓰기 잠금 (팀 운영 규칙, DECISIONS D-105). 내 컴퓨터의 시험용 체인이 아닌 곳에 거래를 보내려면
 * PPR_DEVNET_WRITE=1을 직접 켜야 한다. 개발망은 담당자 한 명만 쓰고, 다른 팀원이나 AI가 모르고 기록을 올려
 * 시연 자료와 충돌하는 일(올라간 기록은 지울 수 없음)을 막기 위함. 읽기는 막지 않는다.
 */
export function assertChainWriteAllowed(rpcUrl: string): void {
  if (isLocalUrl(rpcUrl) || process.env.PPR_DEVNET_WRITE === "1") return;
  throw new Error(
    `개발망 쓰기를 멈췄습니다. 이 명령은 ${rpcUrl}에 거래를 보내려 했고, 개발망은 담당자만 씁니다(협업-규칙.md 7절). ` +
    "내 컴퓨터의 시험용 체인에서 하려면 RPC_URL=http://127.0.0.1:8899를 붙이세요. 개발망 담당자라면 PPR_DEVNET_WRITE=1을 붙여 다시 실행하세요.",
  );
}

export function connect(rpcUrl: string): Conn {
  const rpc = createSolanaRpc(rpcUrl);
  const rpcSubscriptions = createSolanaRpcSubscriptions(wsUrlOf(rpcUrl));
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });
  const send: Send = async (feePayer, ixs) => {
    assertChainWriteAllowed(rpcUrl);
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
  };
  return { rpcUrl, local: isLocalUrl(rpcUrl), rpc, send };
}

/**
 * 스크립트의 환경 변수 (7-1번 탭 2.2절): RPC_URL, REGISTRY_PROGRAM_ID, ADDRESSES_FILE, FEE_PAYER_KEY_FILE, ADMIN_KEY_FILE.
 * RPC_URL의 기본값은 pnpm w0와 같은 개발망.
 */
export function scriptEnv() {
  const rpcUrl = process.env.RPC_URL ?? "https://api.devnet.solana.com";
  return {
    rpcUrl,
    program: programId(),
    addressesFile: addressesFilePath(rpcUrl),
    adminKeyFile: process.env.ADMIN_KEY_FILE,
    feePayerKeyFile: process.env.FEE_PAYER_KEY_FILE,
  };
}

export function programId(): Address {
  if (process.env.REGISTRY_PROGRAM_ID) return process.env.REGISTRY_PROGRAM_ID as Address;
  const idl = join(ROOT, "target", "idl", "registry.json");
  if (existsSync(idl)) return JSON.parse(readFileSync(idl, "utf8")).address as Address;
  return DEPLOYED_REGISTRY_PROGRAM_ID;
}

/**
 * 주소표 파일. ADDRESSES_FILE이 있으면 그것(상대 경로는 저장소 맨 위 기준).
 * 없으면 개발망은 7-1번 탭 5.1절의 addresses.devnet.json, 내 컴퓨터의 시험용 체인은 addresses.localnet.json.
 * 시험용 체인에서 돌려도 개발망의 주소표를 덮어쓰지 않게 이름을 나눔 (Claude가 정함, DECISIONS.md 참고)
 */
export function addressesFilePath(rpcUrl: string): string {
  const f = process.env.ADDRESSES_FILE ?? (isLocalUrl(rpcUrl) ? "addresses.localnet.json" : "addresses.devnet.json");
  return isAbsolute(f) ? f : join(ROOT, f);
}

/** keys/<name>.json(64바이트 배열) 또는 환경 변수가 가리키는 파일 */
export async function loadKey(name: string, file?: string): Promise<KeyPairSigner> {
  const path = file ?? join(ROOT, "keys", `${name}.json`);
  if (!existsSync(path)) throw new Error(`열쇠 파일이 없습니다: ${path}. pnpm keys:init을 먼저 실행하세요.`);
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

export const asAddress = (b: Uint8Array): Address => getAddressDecoder().decode(b);
export const addrBytes = (a: Address): Uint8Array => Uint8Array.from(getAddressEncoder().encode(a));

export async function accountBytes(rpc: Rpc, a: Address): Promise<Uint8Array | null> {
  const r = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
  return r.value ? Uint8Array.from(Buffer.from(r.value.data[0], "base64")) : null;
}

/** 여러 주소가 있는지 한 번에 확인 (getMultipleAccounts는 한 번에 100개까지) */
export async function existing(rpc: Rpc, addrs: Address[]): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const r = await rpc.getMultipleAccounts(addrs.slice(i, i + 100), { encoding: "base64", commitment: "confirmed" }).send();
    out.push(...r.value.map((v) => v !== null));
  }
  return out;
}

/** 체인 시계: 등록부 프로그램이 쓰는 것과 같은 Clock sysvar의 unix_timestamp (자리 32, i64) */
export async function chainNow(rpc: Rpc): Promise<number> {
  const b = await accountBytes(rpc, "SysvarC1ock11111111111111111111111111111111" as Address);
  if (!b) throw new Error("Clock sysvar를 읽지 못함");
  return Number(new DataView(b.buffer, b.byteOffset, b.byteLength).getBigInt64(32, true));
}

/** 체인 시계가 t에 이를 때까지 기다림. 기다리는 동안 label을 가끔 출력 */
export async function waitChainTime(rpc: Rpc, t: number, label?: string): Promise<number> {
  let lastPrint = 0;
  for (;;) {
    const now = await chainNow(rpc);
    if (now >= t) return now;
    if (label && Date.now() - lastPrint > 10_000) { console.log(`  ${label}: ${t - now}초 남음`); lastPrint = Date.now(); }
    await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(200, (t - now) * 500))));
  }
}

/** 시험용 체인에서만: 잔액이 1 SOL보다 적으면 5 SOL을 받아 둠. 개발망에서는 받지 않음 */
export async function fundLocal(conn: Conn, ...who: Address[]) {
  if (!conn.local) return;
  // 받기(requestAirdrop)는 시험용·개발망 접속점의 명령이라 그 형식의 rpc로 부름 (devnet()은 주소에 형식 표시만 붙임)
  const faucet = createSolanaRpc(devnet(conn.rpcUrl));
  for (const a of who) {
    const bal = (await conn.rpc.getBalance(a, { commitment: "confirmed" }).send()).value;
    if (bal >= 1_000_000_000n) continue;
    const sig = await faucet.requestAirdrop(a, lamports(5_000_000_000n)).send();
    for (let i = 0; i < 60; i++) {
      const st = (await conn.rpc.getSignatureStatuses([sig]).send()).value[0];
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** 개발망에서 SOL이 모자라면 시작 전에 멈춤 (보낼 수 없는 거래를 보내지 않음) */
export async function requireBalance(conn: Conn, who: Address, minLamports: bigint, label: string) {
  const bal = (await conn.rpc.getBalance(who, { commitment: "confirmed" }).send()).value;
  if (bal < minLamports)
    throw new Error(`${label}(${who})의 잔액이 ${Number(bal) / 1e9} SOL로 모자랍니다. ${Number(minLamports) / 1e9} SOL 이상이 필요합니다.`);
}

/** 거래 실패의 내용을 한 줄로 (프로그램 로그 포함) */
export function errText(e: unknown): string {
  const any = e as { message?: string; context?: unknown; cause?: { message?: string; context?: unknown } };
  const ctx = JSON.stringify(any?.cause?.context ?? any?.context ?? "", (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  const logs = ctx.match(/Program log: [^"]+/g) ?? [];
  const custom = ctx.match(/"Custom":\s*(\d+)/);
  return [any?.message, any?.cause?.message, custom ? `Custom ${custom[1]}` : "", ...logs]
    .filter(Boolean).join(" | ").slice(0, 500);
}

// ───────────── 5.1절: 처음 한 번 하는 설정 ─────────────

export interface ChainAddresses { program: Address; credential: Address; schemas: Address[]; config: Address }
export type StepResult = { step: number; what: string; result: "만듦" | "건너뜀" | "계산함" | "씀"; detail: string };

/**
 * 7-1번 탭 5.1절의 1~5번. 이미 만든 것은 건너뛴다.
 * 이미 있는 계정이 기대와 다르면(다른 관리 열쇠, 다른 양식 칸) 멈춘다. 틀린 주소표를 쓰지 않기 위해서다.
 * 비용은 관리 열쇠가 낸다(7-1번 탭 4.2절 "스크립트에서는 관리 열쇠").
 */
export async function ensureChain(conn: Conn, program: Address, admin: KeyPairSigner, log: (r: StepResult) => void = () => {}):
  Promise<ChainAddresses> {
  const { rpc, send } = conn;
  // 설정 계정은 프로그램마다 하나(["config"])라, 다른 관리 열쇠의 설정이 이미 있으면 아무것도 만들기 전에 멈춤
  const existingConfig = await accountBytes(rpc, await configPda(program));
  if (existingConfig && decodeConfig(existingConfig).admin !== admin.address)
    throw new Error(`설정 계정의 관리 열쇠(${decodeConfig(existingConfig).admin})가 지금 쓰는 관리 열쇠(${admin.address})와 다릅니다.`);
  // 1. 발급 권한의 주소 계산
  const [credential] = await deriveCredentialPda({ authority: admin.address, name: CREDENTIAL_NAME });
  log({ step: 1, what: "발급 권한 주소 계산", result: "계산함", detail: `${CREDENTIAL_NAME} → ${credential}` });

  // 2. 발급 권한 만들기 (CH-09). 서명자 목록은 비어 있게
  const cred = await fetchMaybeCredential(rpc, credential);
  if (cred.exists) {
    if (cred.data.authority !== admin.address) throw new Error(`발급 권한 ${credential}의 권한자가 관리 열쇠가 아님: ${cred.data.authority}`);
    log({ step: 2, what: "발급 권한 만들기 (CH-09)", result: "건너뜀", detail: `이미 있음, 서명자 ${cred.data.authorizedSigners.length}명` });
  } else {
    const sig = await send(admin, [getCreateCredentialInstruction({ payer: admin, credential, authority: admin, name: CREDENTIAL_NAME, signers: [] })]);
    log({ step: 2, what: "발급 권한 만들기 (CH-09)", result: "만듦", detail: `거래 ${sig}` });
  }

  // 3. 양식 세 개의 주소 계산, 4. 양식 만들기 (CH-08)
  const schemas: Address[] = [];
  for (const code of SCHEMA_ITEMS) {
    const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME[code], version: 1 });
    schemas.push(schema);
    log({ step: 3, what: `양식 주소 계산 (항목 ${code})`, result: "계산함", detail: `${SCHEMA_NAME[code]} → ${schema}` });
  }
  for (const [i, code] of SCHEMA_ITEMS.entries()) {
    const s = await fetchMaybeSchema(rpc, schemas[i]);
    if (s.exists) {
      const layout = [...s.data.layout];
      if (layout.join(",") !== [...LAYOUT].join(","))
        throw new Error(`양식 ${SCHEMA_NAME[code]}(${schemas[i]})의 칸이 5.2절과 다름: [${layout}]`);
      log({ step: 4, what: `양식 만들기 (CH-08, 항목 ${code})`, result: "건너뜀", detail: `이미 있음, layout [${layout}]` });
      continue;
    }
    const sig = await send(admin, [getCreateSchemaInstruction({
      payer: admin, authority: admin, credential, schema: schemas[i], name: SCHEMA_NAME[code],
      description: SCHEMA_NAME[code], fieldNames: FIELD_NAMES, layout: LAYOUT,
    })]);
    log({ step: 4, what: `양식 만들기 (CH-08, 항목 ${code})`, result: "만듦", detail: `거래 ${sig}` });
  }

  // 5. 설정 계정 만들기: schemas의 첫째~셋째 자리에 양식 주소
  const config = await configPda(program);
  const raw = await accountBytes(rpc, config);
  if (raw) {
    const c = decodeConfig(raw);
    const bad: string[] = [];
    if (c.admin !== admin.address) bad.push(`admin=${c.admin}`);
    if (c.credential !== credential) bad.push(`credential=${c.credential}`);
    schemas.forEach((s, i) => { if (c.schemas[i] !== s) bad.push(`schemas[${i}]=${c.schemas[i]}`); });
    if (bad.length) throw new Error(`설정 계정 ${config}이 이미 있는데 이번 값과 다름: ${bad.join(", ")}`);
    log({ step: 5, what: "설정 계정 만들기 (init_config)", result: "건너뜀", detail: `이미 있음, 내용이 같음` });
  } else {
    const sig = await send(admin, [initConfigIx({ programId: program, admin, payer: admin, config, credential, schemas })]);
    log({ step: 5, what: "설정 계정 만들기 (init_config)", result: "만듦", detail: `거래 ${sig}` });
  }
  return { program, credential, schemas, config };
}

/** 6. 주소표 쓰기: 프로그램, 발급 권한, 양식 세 개(항목 코드 n의 양식이 n−1번째), 설정의 주소 */
export function writeAddresses(file: string, a: ChainAddresses) {
  const body = { program: a.program, credential: a.credential, schemas: a.schemas, config: a.config };
  writeFileSync(file, JSON.stringify(body, null, 2) + "\n");
}

/** 주소표를 읽고, 체인의 설정 계정과 같은지 확인함 */
export async function readAddresses(conn: Conn, file: string): Promise<ChainAddresses> {
  if (!existsSync(file)) throw new Error(`주소표가 없습니다: ${file}. pnpm setup:chain을 먼저 실행하세요.`);
  const a = JSON.parse(readFileSync(file, "utf8")) as ChainAddresses;
  const raw = await accountBytes(conn.rpc, a.config);
  if (!raw) throw new Error(`주소표의 설정 계정 ${a.config}이 이 체인(${conn.rpcUrl})에 없습니다. 다른 체인의 주소표일 수 있습니다.`);
  const c = decodeConfig(raw);
  if (c.credential !== a.credential || a.schemas.some((s, i) => c.schemas[i] !== s))
    throw new Error(`주소표(${file})와 체인의 설정 계정 내용이 다릅니다. pnpm setup:chain을 다시 실행하세요.`);
  return a;
}

// ───────────── 4.3절: 등록과 해지를 한 거래로 ─────────────

export interface AdminCtx { program: Address; admin: TransactionSigner; payer: TransactionSigner; credential: Address; config: Address }

/** 보유자 등록·해지에 넘길 값: 지금 서명자 목록을 읽어(5.4절 1번) core의 묶기 함수에 넘김 */
async function holderCtx(rpc: Rpc, c: AdminCtx) {
  const cred = await fetchCredential(rpc, c.credential);
  return {
    programId: c.program, admin: c.admin, payer: c.payer, config: c.config, credential: c.credential,
    currentSigners: cred.data.authorizedSigners, sas: { getChangeAuthorizedSignersInstruction },
  };
}

/** 보유자 등록: register_issuer(CH-01)와 서명자 목록 바꾸기(CH-07)를 차례로. 한 거래에 넣어 보냄. 묶기는 core(화면과 같은 함수) */
export async function registerHolderIxs(rpc: Rpc, c: AdminCtx, signer: Address, name: string): Promise<Instruction[]> {
  return coreRegisterHolderIxs(await holderCtx(rpc, c), signer, nameHash(name));
}

/** 보유자 해지: 서명자 목록 바꾸기(CH-07)와 revoke_issuer(CH-02)를 차례로. 한 거래에 넣어 보냄. 묶기는 core(화면과 같은 함수) */
export async function revokeHolderIxs(rpc: Rpc, c: AdminCtx, signer: Address, reason: number): Promise<Instruction[]> {
  return coreRevokeHolderIxs(await holderCtx(rpc, c), signer, reason);
}

// ───────────── 5.3절: 기록 올리기 (CH-06) ─────────────

export interface RecordArgs {
  credential: Address; schemas: Address[];
  payer: TransactionSigner; authority: TransactionSigner;
  asset: Address; item: number; version: number; period: number; correction: number; docHash: Uint8Array; reason: number;
}

/**
 * 5.3절의 1~6번: 인자(nonce = recordNonce(...), schema = schemas[item − 1], 자료 = encodeRecordData(...)(71바이트, D-06),
 * 만료 RECORD_EXPIRY)는 core의 recordAttestationArgs(화면과 같은 함수)가 만들고, 여기서는 기록 주소를 계산해 명령을 만든다.
 * 스크립트는 중계 서버 대신 수수료용 열쇠(fee-payer)가 payer와 거래의 수수료를 낸다.
 */
export async function recordIx(a: RecordArgs) {
  const { nonce, nonceAddress, credential, schema, data, expiry } = recordAttestationArgs({
    credential: a.credential, schemas: a.schemas, asset: a.asset, item: a.item, version: a.version, period: a.period,
    correction: a.correction, signer: a.authority.address, docHash: a.docHash, reason: a.reason,
  });
  const [attestation] = await deriveAttestationPda({ credential, schema, nonce: nonceAddress });
  const ix = getCreateAttestationInstruction({ payer: a.payer, authority: a.authority, credential, schema,
    attestation, nonce: nonceAddress, data, expiry });
  return { nonce, attestation, schema, ix };
}

/** 기록 주소만 계산 (올리지 않음) */
export async function recordAddress(credential: Address, schemas: Address[], asset: Address, item: number, version: number,
  period: number, correction: number, signer: Address): Promise<Address> {
  const nonce = recordNonce(addrBytes(asset), item, version, period, correction, addrBytes(signer));
  const [attestation] = await deriveAttestationPda({ credential, schema: schemas[item - 1], nonce: asAddress(nonce) });
  return attestation;
}
