// 7-1번 탭 10절 `pnpm demo:upload`: holder-1의 첫 자산에 대해, 주기가 끝날 때마다 방금 끝난 주기의 가동 기록을 올림.
// 주기 길이는 체인의 자산 계정(지금 약속 판의 가동 항목)에서 읽음. seed의 기본값이면 60초.
//
//   pnpm demo:upload            주기가 끝날 때마다 올림. Ctrl+C로 멈춤
//   pnpm demo:upload --once     다음 주기가 끝나면 한 번 올리고 멈춤 (7-3번 탭 1-3 "한 주기 돌린 뒤")
//   pnpm demo:upload --scene2   장면 2 (7번 탭 부록 B.3, 7-3번 탭 2-2~2-4)
//     ① 이미 기록이 있는 가장 최근 주기를 다른 값(다른 원본 해시)으로 다시 올림 → 거부되고 처음 값이 그대로인지 확인
//     ② 등록되지 않은 열쇠(실행할 때마다 새로 만듦)로 올림 → 거부
//     ③ holder-2의 열쇠로 holder-1의 자산에 올림 → 체인에는 올라감(판정기가 규칙 밖 RULE-04로 보임)
//
// 환경 변수: 7-1번 탭 2.2절의 다섯 개. 대상 자산은 seed의 holder-1 자산(scripts/lib/demo-data.ts).
// 기록의 payer와 거래의 수수료는 수수료용 열쇠(fee-payer)가 냄. 중계 서버를 거치지 않음.
import { generateKeyPairSigner, type Address, type KeyPairSigner } from "@solana/kit";
import {
  ITEM, RECORD_ACCOUNT, RECORD_DATA_SIZE, assetPda, decodeAsset, decodeRecordData, docHash, endedPeriods, idHash, newSalt,
  periodEnd, toHex,
} from "@ppr/core";
import { fetchMaybeAttestation } from "sas-lib";
import {
  type ChainAddresses, type Conn, accountBytes, chainNow, connect, errText, existing, fundLocal, loadKey, readAddresses,
  recordAddress, recordIx, requireBalance, scriptEnv, waitChainTime,
} from "./lib/chain";
import { DEMO_ASSETS, mockFile } from "./lib/demo-data";

const ASSET_INDEX = 0; // holder-1의 첫 자산
const ITEM_CODE = ITEM.OPERATION; // 가동

interface Target { address: Address; version: number; startsAt: number; periodSec: number }

async function loadTarget(conn: Conn, addrs: ChainAddresses, holder: KeyPairSigner): Promise<Target> {
  const a = DEMO_ASSETS[ASSET_INDEX];
  const address = await assetPda(addrs.program, holder.address, idHash(a.assetType, a.rawId));
  const raw = await accountBytes(conn.rpc, address);
  if (!raw) throw new Error(`holder-1의 자산 ${address}이 없습니다. pnpm seed를 먼저 실행하세요.`);
  const asset = decodeAsset(raw);
  const version = asset.versionCount - 1;
  const v = asset.versions[version];
  const it = v.items.find((i) => i.code === ITEM_CODE);
  if (!it) throw new Error(`자산 ${address}의 지금 약속 판(${version})에 가동 항목이 없습니다.`);
  return { address, version, startsAt: v.startsAt, periodSec: it.periodSec };
}

/** 원본 해시: 모의 원본 파일 + 새 소금 (variant가 다르면 내용이 다름) */
const freshDocHash = (period: number, variant = 0) => docHash(newSalt(), mockFile(ASSET_INDEX, ITEM_CODE, period, variant));

/** 기록 계정에서 자료 71바이트를 꺼내 원본 해시를 읽음 (칸 자리는 W0 5번에서 확인한 constants.ts) */
async function docHashOnChain(conn: Conn, attestation: Address): Promise<string | null> {
  const raw = await accountBytes(conn.rpc, attestation);
  if (!raw) return null;
  const o = RECORD_ACCOUNT.offsets.data;
  return toHex(decodeRecordData(raw.slice(o, o + RECORD_DATA_SIZE)).docHash);
}

async function loop(conn: Conn, addrs: ChainAddresses, holder: KeyPairSigner, feePayer: KeyPairSigner, t: Target, once: boolean) {
  console.log(`가동 주기 ${t.periodSec}초. 주기가 끝날 때마다 방금 끝난 주기의 기록을 올립니다${once ? " (한 번)" : ". Ctrl+C로 멈춤"}\n`);
  for (;;) {
    // 지금 진행 중인 주기 k가 끝나기를 기다렸다가 k를 올림
    const k = endedPeriods(t.startsAt, t.periodSec, await chainNow(conn.rpc));
    await waitChainTime(conn.rpc, periodEnd(t.startsAt, t.periodSec, k), `주기 ${k}의 끝을 기다리는 중`);
    const { attestation, ix } = await recordIx({ credential: addrs.credential, schemas: addrs.schemas, payer: feePayer,
      authority: holder, asset: t.address, item: ITEM_CODE, version: t.version, period: k, correction: 0,
      docHash: freshDocHash(k), reason: 0 });
    const [already] = await existing(conn.rpc, [attestation]);
    if (already) {
      console.log(`[건너뜀] 주기 ${k}: 이미 기록이 있음 ${attestation}`);
    } else {
      try {
        const sig = await conn.send(feePayer, [ix]);
        console.log(`[올림]   주기 ${k} → 기록 ${attestation} 거래 ${sig}`);
      } catch (e) {
        console.log(`[실패]   주기 ${k}: ${errText(e)}`);
        if (once) process.exit(1);
      }
    }
    if (once) return;
  }
}

async function scene2(conn: Conn, addrs: ChainAddresses, holder: KeyPairSigner, feePayer: KeyPairSigner, t: Target): Promise<boolean> {
  const now = await chainNow(conn.rpc);
  const ended = endedPeriods(t.startsAt, t.periodSec, now);
  if (ended === 0) throw new Error("끝난 주기가 아직 없습니다.");
  const base = { credential: addrs.credential, schemas: addrs.schemas, payer: feePayer, asset: t.address, item: ITEM_CODE,
    version: t.version, correction: 0, reason: 0 };
  let ok = true;

  // ① 같은 주기를 다른 값으로 다시 올림 (TC-REC-02)
  const periods = Array.from({ length: ended }, (_, i) => ended - 1 - i);
  const addrsOf = await Promise.all(periods.map((k) =>
    recordAddress(addrs.credential, addrs.schemas, t.address, ITEM_CODE, t.version, k, 0, holder.address)));
  const ex = await existing(conn.rpc, addrsOf);
  const idx = ex.findIndex(Boolean);
  if (idx < 0) {
    console.log("① [못 함] holder-1의 가동 기록이 있는 주기가 없습니다. pnpm seed나 pnpm demo:upload를 먼저 돌리세요.");
    ok = false;
  } else {
    const k = periods[idx];
    const before = await docHashOnChain(conn, addrsOf[idx]);
    const { attestation, ix } = await recordIx({ ...base, authority: holder, period: k, docHash: freshDocHash(k, 1) });
    try {
      const sig = await conn.send(feePayer, [ix]);
      console.log(`① [다름] 주기 ${k}의 기록을 다른 값으로 다시 올렸는데 받아들여짐 (거래 ${sig})`);
      ok = false;
    } catch (e) {
      const after = await docHashOnChain(conn, attestation);
      const same = before !== null && before === after;
      console.log(`① [거부됨] holder-1 가동 주기 ${k}의 기록을 다른 원본 해시로 다시 올림 → 거부: ${errText(e).slice(0, 160)}`);
      console.log(`   기록 ${attestation}의 원본 해시 ${after} (처음 값 그대로: ${same ? "예" : "아니오"})`);
      if (!same) ok = false;
    }
  }

  // ② 등록되지 않은 열쇠로 올림 (TC-REC-03)
  const k2 = ended - 1;
  const stranger = await generateKeyPairSigner();
  {
    const { attestation, ix } = await recordIx({ ...base, authority: stranger, period: k2, docHash: freshDocHash(k2, 2) });
    try {
      const sig = await conn.send(feePayer, [ix]);
      console.log(`② [다름] 등록되지 않은 열쇠 ${stranger.address}의 기록이 받아들여짐 (거래 ${sig})`);
      ok = false;
    } catch (e) {
      const left = (await fetchMaybeAttestation(conn.rpc, attestation)).exists;
      console.log(`② [거부됨] 등록되지 않은 열쇠 ${stranger.address}로 주기 ${k2}에 올림 → 거부: ${errText(e).slice(0, 160)}`);
      console.log(`   기록 계정이 생겼는가: ${left ? "예" : "아니오"}`);
      if (left) ok = false;
    }
  }

  // ③ holder-2의 열쇠로 holder-1의 자산에 올림 (TC-JDG-02: 체인에는 올라가고 판정기가 RULE-04로 봄)
  const holder2 = await loadKey("holder-2");
  {
    const { attestation, ix } = await recordIx({ ...base, authority: holder2, period: k2, docHash: freshDocHash(k2, 3) });
    const [already] = await existing(conn.rpc, [attestation]);
    if (already) {
      console.log(`③ [건너뜀] holder-2의 주기 ${k2} 기록이 이미 있음 ${attestation}`);
    } else {
      try {
        const sig = await conn.send(feePayer, [ix]);
        const a = await fetchMaybeAttestation(conn.rpc, attestation);
        console.log(`③ [올라감] holder-2 열쇠로 holder-1 자산의 가동 주기 ${k2}에 올림 → 기록 ${attestation} 거래 ${sig}`);
        console.log(`   서명자 칸: ${a.exists ? a.data.signer : "없음"} (자산의 보유자가 아니므로 판정기가 규칙 밖 RULE-04로 보임)`);
        if (!a.exists || a.data.signer !== holder2.address) ok = false;
      } catch (e) {
        console.log(`③ [다름] holder-2의 기록이 거부됨: ${errText(e)} (holder-2가 등록돼 있는지 확인. pnpm seed)`);
        ok = false;
      }
    }
  }
  return ok;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const env = scriptEnv();
  const conn = connect(env.rpcUrl);
  console.log(`demo:upload${args.has("--scene2") ? " --scene2" : ""} · ${env.rpcUrl}${conn.local ? " (시험용 체인)" : ""}`);
  const addrs = await readAddresses(conn, env.addressesFile);
  const holder = await loadKey("holder-1");
  const feePayer = await loadKey("fee-payer", env.feePayerKeyFile);
  await fundLocal(conn, feePayer.address);
  await requireBalance(conn, feePayer.address, 10_000_000n, "수수료용 열쇠");
  const t = await loadTarget(conn, addrs, holder);
  console.log(`대상: holder-1 ${holder.address}의 자산 ${t.address}, 약속 판 ${t.version}, 가동 항목\n`);

  if (args.has("--scene2")) {
    const ok = await scene2(conn, addrs, holder, feePayer, t);
    console.log(`\n요약: 장면 2 ${ok ? "기대대로" : "기대와 다름"}`);
    process.exit(ok ? 0 : 1);
  }
  process.on("SIGINT", () => { console.log("\n멈춤"); process.exit(0); });
  await loop(conn, addrs, holder, feePayer, t, args.has("--once"));
  process.exit(0);
}

main().catch((e) => { console.error(`실패: ${errText(e)}`); process.exit(1); });
