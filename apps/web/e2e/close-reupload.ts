// 시연 영상 하이라이트 "닫고 다시 올리면 드러남"(DECISIONS.md D-11, 7-1번 탭 6.5절)의 시험 도구. 제품 코드가 아니다.
// demo.spec.ts의 하이라이트 1이 내 컴퓨터의 시험용 체인에서만 부른다: tsx apps/web/e2e/close-reupload.ts (RPC_URL 등은 scripts와 같은 환경 변수)
//
// 하는 일: 보유자(holder-1)가 자기 가동 기록 하나(주기 1, 없으면 가장 오래된 것)를
//   ① SAS의 닫기(closeAttestation)로 닫고,
//   ② 같은 자리(같은 고유 번호)에 원본 해시를 "원본 없음"(0으로 채운 값)으로 바꿔 다시 올린다.
//   → 체인은 받아들인다(W0 7번). 대신 그 주소의 거래 이력에 만들기·닫기·만들기가 남아, 판정기가 그 주기를 "닫힌 기록"(closed)으로 표시한다.
// 제품(화면, 중계 서버)에는 기록을 닫거나 고치는 기능이 없다(1번 탭 5.3절, CLAUDE.md 5절). 이 도구는 장면 2의 --scene2처럼
// 보유자가 속이려는 일을 흉내 내는 시연용이다. "보유자가 자기 기록을 닫는" 일이므로 거래의 서명, 수수료 납부, 계정 비용(payer)을 모두 보유자 열쇠(keys/holder-1.json)가 한다.
// 시험용 체인에서만 보유자에게 필요한 만큼 SOL을 넣는다(fundLocal). 중계 서버는 기록 닫기 거래를 받지 않으므로(PROGRAM_NOT_ALLOWED) 중계를 거치지 않고 체인에 직접 보낸다.
// 개발망에서는 돌지 않게 시험용 체인 주소(127.0.0.1, localhost)만 받는다.
import { type Address, type KeyPairSigner } from "@solana/kit";
import { EMPTY_HASH, ITEM, RECORD_ACCOUNT, RECORD_DATA_SIZE, assetPda, decodeAsset, decodeRecordData, endedPeriods, idHash, toHex } from "@ppr/core";
import { getCloseAttestationInstruction } from "sas-lib";
import {
  accountBytes, chainNow, connect, errText, existing, fundLocal, loadKey, readAddresses, recordAddress, recordIx, scriptEnv,
} from "../../../scripts/lib/chain";
import { DEMO_ASSETS } from "../../../scripts/lib/demo-data";

const ITEM_CODE = ITEM.OPERATION; // 가동

async function docHashAt(conn: ReturnType<typeof connect>, a: Address): Promise<string | null> {
  const raw = await accountBytes(conn.rpc, a);
  if (!raw) return null;
  const o = RECORD_ACCOUNT.offsets.data;
  return toHex(decodeRecordData(raw.slice(o, o + RECORD_DATA_SIZE)).docHash);
}

async function main() {
  const env = scriptEnv();
  const conn = connect(env.rpcUrl);
  if (!conn.local) throw new Error(`시험용 체인(127.0.0.1)에서만 돕니다: ${env.rpcUrl}`);
  console.log(`close-reupload · ${env.rpcUrl} (시험용 체인) · 보유자가 자기 기록을 닫고 같은 자리에 다른 값으로 다시 올림 (D-11). 수수료 납부자 = 보유자`);
  const addrs = await readAddresses(conn, env.addressesFile);
  const holder: KeyPairSigner = await loadKey("holder-1");
  await fundLocal(conn, holder.address); // 시험용 체인에서만: 보유자가 수수료와 계정 비용을 내도록
  const a = DEMO_ASSETS[0];
  const asset = await assetPda(addrs.program, holder.address, idHash(a.assetType, a.rawId));
  const raw = await accountBytes(conn.rpc, asset);
  if (!raw) throw new Error(`holder-1의 자산 ${asset}이 없습니다 (pnpm seed 먼저)`);
  const dec = decodeAsset(raw);
  const version = dec.versionCount - 1;
  const it = dec.versions[version].items.find((i) => i.code === ITEM_CODE)!;
  const ended = endedPeriods(dec.versions[version].startsAt, it.periodSec, await chainNow(conn.rpc));
  const periods = Array.from({ length: ended }, (_, i) => i);
  const at = await Promise.all(periods.map((k) => recordAddress(addrs.credential, addrs.schemas, asset, ITEM_CODE, version, k, 0, holder.address)));
  const ex = await existing(conn.rpc, at);
  const idx = ex[1] ? 1 : ex.findIndex(Boolean);
  if (idx < 0) throw new Error("holder-1의 가동 기록이 있는 주기가 없습니다 (pnpm seed 먼저)");
  const k = periods[idx];
  const record = at[idx];
  const before = await docHashAt(conn, record);
  console.log(`대상: 자산 ${asset}의 가동 주기 ${k} 기록 ${record}\n   원본 해시 ${before}`);

  // ① 닫기
  const s1 = await conn.send(holder, [getCloseAttestationInstruction({ payer: holder, authority: holder, credential: addrs.credential, attestation: record })]);
  const gone = !(await accountBytes(conn.rpc, record));
  console.log(`① [닫음] 보유자가 주기 ${k}의 기록을 닫음 → 거래 ${s1}\n   기록 계정이 사라졌는가: ${gone ? "예" : "아니오"}`);
  // ② 같은 자리에 다른 값(원본 없음)으로 다시 올림
  const { attestation, ix } = await recordIx({ credential: addrs.credential, schemas: addrs.schemas, payer: holder, authority: holder,
    asset, item: ITEM_CODE, version, period: k, correction: 0, docHash: EMPTY_HASH, reason: 0 });
  const s2 = await conn.send(holder, [ix]);
  const after = await docHashAt(conn, attestation);
  console.log(`② [다시 올라감] 같은 주기 ${k}, 같은 자리 ${attestation}에 원본 해시를 "원본 없음"으로 바꿔 올림 → 거래 ${s2}`);
  console.log(`   원본 해시 ${before} → ${after}`);
  // ③ 흔적: 그 주소의 거래 이력
  const sigs = await conn.rpc.getSignaturesForAddress(attestation, { commitment: "confirmed" }).send();
  console.log(`③ [흔적] 기록 주소의 거래 ${sigs.length}건(만들기·닫기·만들기)이 체인에 남음 → 판정기가 이 주기를 "닫힌 기록"으로 표시`);
  const ok = gone && attestation === record && after !== before && sigs.length >= 3;
  console.log(`\n요약: 닫고 다시 올리기 ${ok ? "기대대로 (체인은 받아들이고 흔적이 남음)" : "기대와 다름"} · 주기 ${k} 기록 ${attestation}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(`실패: ${errText(e)}`); process.exit(1); });
