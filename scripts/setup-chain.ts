// 7-1번 탭 10절 `pnpm setup:chain`: 5.1절의 여섯 단계. 이미 만든 것은 건너뜀. 끝나면 주소표 파일.
//
// 환경 변수 (7-1번 탭 2.2절): RPC_URL(기본 개발망), REGISTRY_PROGRAM_ID, ADDRESSES_FILE, ADMIN_KEY_FILE
// 시험용 체인(RPC_URL이 127.0.0.1/localhost)에서는 관리 열쇠에 SOL을 받아 두고, 주소표 기본 이름을
// addresses.localnet.json으로 해 개발망의 addresses.devnet.json을 덮어쓰지 않는다.
import { connect, ensureChain, errText, fundLocal, loadKey, requireBalance, scriptEnv, writeAddresses, type StepResult } from "./lib/chain";

async function main() {
  const env = scriptEnv();
  const conn = connect(env.rpcUrl);
  console.log(`setup:chain · ${env.rpcUrl}${conn.local ? " (시험용 체인)" : ""}`);
  console.log(`등록부 프로그램 ${env.program}\n`);

  const prog = await conn.rpc.getAccountInfo(env.program, { encoding: "base64" }).send();
  if (!prog.value?.executable) throw new Error(`등록부 프로그램 ${env.program}이 이 체인에 없습니다. 먼저 올리세요(7번 탭 부록 A 5번).`);

  const admin = await loadKey("admin", env.adminKeyFile);
  await fundLocal(conn, admin.address);
  // 발급 권한·양식 셋·설정 계정의 보증금과 수수료를 넉넉히 잡은 값
  await requireBalance(conn, admin.address, 50_000_000n, "관리 열쇠");

  const rows: StepResult[] = [];
  const addrs = await ensureChain(conn, env.program, admin, (r) => {
    rows.push(r);
    console.log(`[${r.result}] ${r.step}. ${r.what} — ${r.detail}`);
  });

  // 6. 주소표 쓰기
  writeAddresses(env.addressesFile, addrs);
  console.log(`[씀] 6. 주소표 쓰기 — ${env.addressesFile}`);

  const made = rows.filter((r) => r.result === "만듦").length;
  const skipped = rows.filter((r) => r.result === "건너뜀").length;
  console.log(`\n프로그램   ${addrs.program}\n발급 권한  ${addrs.credential}\n양식       ${addrs.schemas.join(", ")}\n설정       ${addrs.config}`);
  console.log(`\n요약: 만듦 ${made}, 건너뜀 ${skipped}, 주소표 ${env.addressesFile}`);
}

main().catch((e) => { console.error(`실패: ${errText(e)}`); process.exit(1); });
