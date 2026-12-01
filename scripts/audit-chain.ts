// 7-1번 탭 10절 `pnpm audit:chain` (TC-N-01, REQ-N-02, CLAUDE.md 5절).
// 우리 등록부 프로그램의 계정 전부와, 우리 발급 권한(credential) 아래의 증명 규격 계정 전부(발급 권한, 양식, 기록)를 내려받아
// 시연 자료의 회사 이름, 실제 식별값(입력 그대로와 다듬은 꼴), 금액이 들어 있는지 바이트 단위로 찾는다.
//
// 찾는 값은 scripts/lib/demo-data.ts 한곳에서 가져온다(목록을 두 번 적지 않음).
// 체인에 있어도 되는 것은 이름 해시, 식별값 해시, 원본 해시뿐이다(5번 탭 1.2절). 해시는 찾지 않는다.
//
// 환경 변수: RPC_URL(기본 개발망), ADDRESSES_FILE, REGISTRY_PROGRAM_ID (scripts/lib/chain.ts, DECISIONS.md D-28)
// 끝나는 값: 0 = 하나도 없음, 1 = 찾음(무엇이 어느 계정 몇 번째 바이트에 있는지 출력), 2 = 검사의 전제가 안 됨(기록이 없음 등)
// 거래를 보내지 않는다(읽기만).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Address, type Base58EncodedBytes } from "@solana/kit";
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from "sas-lib";
import { RECORD_ACCOUNT, assetPda, idHash } from "@ppr/core";
import { ROOT, accountBytes, connect, errText, loadKey, readAddresses, scriptEnv, type Rpc } from "./lib/chain";
import { DEMO_ASSETS, DEMO_HOLDERS } from "./lib/demo-data";
import { buildChainNeedles, findAll, type Kind, type Needle } from "./lib/audit";

interface Acct { address: string; group: string; data: Buffer }
interface Hit { account: Acct; needle: Needle; offset: number }

/** 증명 규격 계정 안에서 발급 권한 주소의 자리: 기록은 33(7-1번 탭 5.5절, RECORD_ACCOUNT), 양식은 1(구분 1바이트 뒤) */
const SCHEMA_CREDENTIAL_OFFSET = 1;

// ───────────── 계정 내려받기 ─────────────

const b64 = (s: string) => Buffer.from(s, "base64");

async function programAccounts(rpc: Rpc, program: Address, group: string, filters?: unknown[]): Promise<Acct[]> {
  const res = (await rpc.getProgramAccounts(program, {
    encoding: "base64", commitment: "confirmed", ...(filters ? { filters: filters as never } : {}),
  }).send()) as unknown as { pubkey: string; account: { data: [string, string] } }[];
  return res.map((r) => ({ address: r.pubkey, group, data: b64(r.account.data[0]) }));
}

const memcmp = (offset: number, address: string) =>
  ({ memcmp: { offset: BigInt(offset), bytes: address as Base58EncodedBytes, encoding: "base58" } });

// ───────────── 찾기 ─────────────

function search(accounts: Acct[], needles: Needle[]): Hit[] {
  return accounts.flatMap((account) => findAll(account.data, needles).map((h) => ({ account, ...h })));
}

async function main() {
  const env = scriptEnv();
  const conn = connect(env.rpcUrl);
  console.log(`audit:chain (TC-N-01) · ${env.rpcUrl}${conn.local ? " (시험용 체인)" : ""} · 주소표 ${env.addressesFile}\n`);
  const addrs = await readAddresses(conn, env.addressesFile);

  // 1. 계정 내려받기
  const registry = await programAccounts(conn.rpc, addrs.program, "등록부");
  const records = await programAccounts(conn.rpc, SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, "증명 규격 기록",
    [memcmp(RECORD_ACCOUNT.offsets.credential, addrs.credential)]);
  const schemas = await programAccounts(conn.rpc, SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, "증명 규격 양식",
    [memcmp(SCHEMA_CREDENTIAL_OFFSET, addrs.credential)]);
  const credRaw = await accountBytes(conn.rpc, addrs.credential);
  const credential: Acct[] = credRaw ? [{ address: addrs.credential, group: "증명 규격 발급 권한", data: Buffer.from(credRaw) }] : [];
  // 같은 계정이 두 조건에 걸리면 한 번만 셈
  const byAddr = new Map<string, Acct>();
  for (const a of [...registry, ...credential, ...schemas, ...records]) if (!byAddr.has(a.address)) byAddr.set(a.address, a);
  const accounts = [...byAddr.values()];
  const bytes = accounts.reduce((n, a) => n + a.data.length, 0);
  console.log("1. 내려받은 계정");
  console.log(`  등록부 프로그램 ${addrs.program}: ${registry.length}개`);
  console.log(`  증명 규격, 발급 권한 ${addrs.credential} 아래: 발급 권한 ${credential.length}, 양식 ${schemas.length}, 기록 ${records.length}`);
  console.log(`  합계 ${accounts.length}개, ${bytes}바이트`);

  // 2. 전제: 시연 자료가 올라가 있는가 (6번 탭 TC-N-01 "시연 자료를 전부 올린 뒤")
  console.log("\n2. 시연 자료가 올라가 있는가");
  const problems: string[] = [];
  if (records.length === 0) problems.push("기록 계정이 하나도 없음");
  if (credential.length === 0) problems.push("발급 권한 계정이 없음");
  const keysDir = join(ROOT, "keys");
  let seededAssets = 0;
  if (DEMO_HOLDERS.every((h) => existsSync(join(keysDir, `${h.key}.json`)))) {
    for (const a of DEMO_ASSETS) {
      const holder = await loadKey(a.holder);
      const pda = await assetPda(addrs.program, holder.address, idHash(a.assetType, a.rawId));
      if (byAddr.has(pda)) seededAssets++;
    }
    console.log(`  시연 자산(seed) ${seededAssets}/${DEMO_ASSETS.length}건이 등록부 계정 안에 있음`);
    if (seededAssets < DEMO_ASSETS.length) problems.push(`시연 자산 ${DEMO_ASSETS.length - seededAssets}건이 없음 (pnpm seed를 먼저)`);
  } else {
    console.log("  keys/에 보유자 열쇠가 없어 시연 자산의 주소를 계산하지 못함 (기록 수만 봄)");
  }

  // 3. 찾기
  const needles = buildChainNeedles();
  const kinds = (k: Kind) => new Set(needles.filter((n) => n.kind === k).map((n) => n.value)).size;
  console.log(`\n3. 찾은 값 (scripts/lib/demo-data.ts): 회사 이름 ${kinds("회사 이름")}, 식별값 ${kinds("식별값")}, 금액 ${kinds("금액")} · 바이트 꼴 ${needles.length}가지`);
  console.log("  회사 이름: 그대로·공백 없앰 (UTF-8, 영문 대소문자 무시)");
  console.log("  식별값: 입력 그대로·normalizeId·붙임표를 공백으로 (영문 대소문자 무시)");
  console.log("  금액: 숫자 글자, 쉼표 숫자 글자, u32·u64 정수(LE·BE)");
  const hits = search(accounts, needles);
  for (const h of hits)
    console.log(`  [발견] ${h.needle.kind} "${h.needle.value}"(${h.needle.form}) → ${h.account.group} ${h.account.address} ${h.offset}번째 바이트`);
  if (hits.some((h) => h.needle.form.startsWith("u32")))
    console.log("  (u32 4바이트는 해시 속에서 우연히 같을 수 있음. 위치를 보고 사람이 확인)");

  const summary = `요약: 계정 ${accounts.length}개(등록부 ${registry.length}, 증명 규격 ${credential.length + schemas.length + records.length}) · ${bytes}바이트 검사, ` +
    `찾은 값 ${needles.length}가지, 발견 ${hits.length}건${problems.length ? `, 전제 안 됨: ${problems.join("; ")}` : ""}`;
  console.log(`\n${summary}`);
  process.exit(hits.length ? 1 : problems.length ? 2 : 0);
}

main().catch((e) => { console.error(`실패: ${errText(e)}`); process.exit(2); });
