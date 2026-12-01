// 7-1번 탭 10절 `pnpm seed`: 모의 보유자 3곳 등록, 자산 3건 등록(가동 60초, 입금 60초, 검증 300초),
// 끝난 주기에 기록을 올림. 이름에 "모의"를 붙임. 끝나면 자산 주소 3개를 출력.
//
// 환경 변수: 7-1번 탭 2.2절의 다섯 개, SEED_PERIOD_SEC(7-3번 탭 T-04, 기본 60), RELAY_URL(중계 서버가 있을 때만)
// 다시 돌려도 됨: 이미 등록된 보유자·자산과 이미 올라간 기록은 건너뜀.
//
// 누가 서명하고 누가 내는가
// - 보유자 등록(4.3절): register_issuer(CH-01)와 서명자 목록 바꾸기(CH-07)를 한 거래에. 관리 열쇠가 서명하고 냄
// - 자산 등록(CH-04): 보유자가 서명, 관리 열쇠가 냄(4.2절 "스크립트에서는 관리 열쇠")
// - 기록(CH-06, 5.3절): 보유자가 authority로 서명, 수수료용 열쇠(fee-payer)가 payer이자 거래의 수수료 납부자
import { type Address, type KeyPairSigner } from "@solana/kit";
import {
  ITEM_LABEL, assetPda, decodeAsset, decodeIssuer, docHash, endedPeriods, idHash, issuerPda, nameHash, newSalt, toHex,
  registerAssetIx, type AssetAccount,
} from "@ppr/core";
import { fetchCredential } from "sas-lib";
import {
  accountBytes, chainNow, connect, errText, existing, fundLocal, loadKey, readAddresses, recordAddress, recordIx,
  registerHolderIxs, requireBalance, scriptEnv, waitChainTime,
} from "./lib/chain";
import { DEMO_ASSETS, DEMO_HOLDERS, SEED_ENDED_PERIODS, basePeriodSec, demoItems, mockFile } from "./lib/demo-data";
import { adminToken, saveHolderName } from "./lib/relay";

async function main() {
  const env = scriptEnv();
  const conn = connect(env.rpcUrl);
  const { rpc, send } = conn;
  const P = basePeriodSec();
  console.log(`seed · ${env.rpcUrl}${conn.local ? " (시험용 체인)" : ""} · 기본 주기 ${P}초\n`);

  const addrs = await readAddresses(conn, env.addressesFile);
  const admin = await loadKey("admin", env.adminKeyFile);
  const feePayer = await loadKey("fee-payer", env.feePayerKeyFile);
  const holders = new Map<string, KeyPairSigner>();
  for (const h of DEMO_HOLDERS) holders.set(h.key, await loadKey(h.key));
  await fundLocal(conn, admin.address, feePayer.address);
  await requireBalance(conn, admin.address, 20_000_000n, "관리 열쇠");
  await requireBalance(conn, feePayer.address, 30_000_000n, "수수료용 열쇠");
  const ctx = { program: addrs.program, admin, payer: admin, credential: addrs.credential, config: addrs.config };
  let failures = 0;

  // 1. 모의 보유자 3곳 등록 (CH-01 + CH-07 한 거래)
  console.log("1. 모의 보유자 등록");
  for (const h of DEMO_HOLDERS) {
    const signer = holders.get(h.key)!.address;
    const raw = await accountBytes(rpc, await issuerPda(addrs.program, signer));
    if (raw) {
      const iss = decodeIssuer(raw);
      const listed = (await fetchCredential(rpc, addrs.credential)).data.authorizedSigners.includes(signer);
      const sameName = toHex(iss.nameHash) === toHex(nameHash(h.name));
      console.log(`  [건너뜀] ${h.key} ${signer} "${h.name}" 이미 등록됨${iss.revokedAt ? " (해지됨!)" : ""}${listed ? "" : " (서명자 목록에 없음!)"}${sameName ? "" : " (이름 해시가 다름!)"}`);
      if (iss.revokedAt || !listed) failures++;
    } else {
      const sig = await send(admin, await registerHolderIxs(rpc, ctx, signer, h.name));
      console.log(`  [만듦]   ${h.key} ${signer} "${h.name}" 거래 ${sig}`);
    }
  }

  // 보유자 이름을 중계 서버에 넣음 (7-1번 탭 S-04, API-09가 돌려줄 이름). 서버가 있을 때만
  const relayUrl = process.env.RELAY_URL;
  if (relayUrl) {
    try {
      const token = await adminToken(relayUrl, admin);
      for (const h of DEMO_HOLDERS) {
        await saveHolderName(relayUrl, token, holders.get(h.key)!.address, h.name);
        console.log(`  [서버]   ${h.key} 이름 "${h.name}"을 ${relayUrl}에 넣음`);
      }
    } catch (e) {
      failures++;
      console.log(`  [실패]   중계 서버에 이름을 넣지 못함: ${errText(e)}`);
    }
  } else {
    console.log("  [안 함]  RELAY_URL이 없어 보유자 이름을 중계 서버에 넣지 않음. 서버를 띄운 뒤 RELAY_URL을 주고 seed를 다시 돌리면 넣음");
  }

  // 2. 자산 3건 등록
  console.log(`\n2. 자산 등록 (가동 ${P}초, 입금 ${P}초, 검증 ${demoItems(P)[2].periodSec}초)`);
  const assets: { index: number; address: Address; holder: KeyPairSigner; account: AssetAccount }[] = [];
  for (const [index, a] of DEMO_ASSETS.entries()) {
    const holder = holders.get(a.holder)!;
    const id = idHash(a.assetType, a.rawId);
    const address = await assetPda(addrs.program, holder.address, id);
    let raw = await accountBytes(rpc, address);
    if (raw) {
      console.log(`  [건너뜀] ${a.holder} 자산 ${address} 이미 등록됨`);
    } else {
      const sig = await send(admin, [registerAssetIx({ programId: addrs.program, holder, payer: admin, asset: address,
        assetType: a.assetType, idHash: id, items: demoItems(P) })]);
      console.log(`  [만듦]   ${a.holder} 자산 ${address} 거래 ${sig}`);
      raw = (await accountBytes(rpc, address))!;
    }
    const account = decodeAsset(raw);
    const cur = account.versions[account.versionCount - 1];
    const items = cur.items.map((i) => `${ITEM_LABEL[i.code]} ${i.periodSec}초`).join(", ");
    console.log(`           약속 판 ${account.versionCount - 1}: ${items}`);
    if (cur.items.some((i, k) => i.periodSec !== demoItems(P)[k]?.periodSec))
      console.log(`           (이미 있던 자산이라 주기가 SEED_PERIOD_SEC=${P}과 다름. 체인의 주기를 따름)`);
    assets.push({ index, address, holder, account });
  }

  // 3. 끝난 주기에 기록을 올림: 항목마다 주기 번호 0 ~ SEED_ENDED_PERIODS−1 가운데 끝난 것
  console.log(`\n3. 끝난 주기에 기록 올리기 (항목마다 주기 0~${SEED_ENDED_PERIODS - 1} 가운데 끝난 것)`);
  const target = Math.max(...assets.map(({ account }) => {
    const v = account.versions[account.versionCount - 1];
    return v.startsAt + SEED_ENDED_PERIODS * Math.min(...v.items.map((i) => i.periodSec));
  }));
  await waitChainTime(rpc, target, `가장 짧은 주기 ${SEED_ENDED_PERIODS}개가 끝나기를 기다리는 중`);
  const now = await chainNow(rpc);

  const counts: string[] = [];
  for (const { index, address, holder, account } of assets) {
    const version = account.versionCount - 1;
    const v = account.versions[version];
    const perItem: string[] = [];
    for (const it of v.items) {
      const ended = Math.min(endedPeriods(v.startsAt, it.periodSec, now), SEED_ENDED_PERIODS);
      const periods = Array.from({ length: ended }, (_, k) => k);
      const addrsOf = await Promise.all(periods.map((k) =>
        recordAddress(addrs.credential, addrs.schemas, address, it.code, version, k, 0, holder.address)));
      const exists = await existing(rpc, addrsOf);
      let made = 0;
      for (const k of periods) {
        if (exists[k]) continue;
        const { attestation, ix } = await recordIx({
          credential: addrs.credential, schemas: addrs.schemas, payer: feePayer, authority: holder,
          asset: address, item: it.code, version, period: k, correction: 0,
          docHash: docHash(newSalt(), mockFile(index, it.code, k)), reason: 0,
        });
        try {
          await send(feePayer, [ix]);
          made++;
          console.log(`  [만듦]   ${DEMO_ASSETS[index].holder} ${ITEM_LABEL[it.code]} 주기 ${k} → ${attestation}`);
        } catch (e) {
          failures++;
          console.log(`  [실패]   ${DEMO_ASSETS[index].holder} ${ITEM_LABEL[it.code]} 주기 ${k}: ${errText(e)}`);
        }
      }
      perItem.push(`${ITEM_LABEL[it.code]} ${exists.filter(Boolean).length + made}건(새로 ${made})`);
    }
    counts.push(`${address}  ${DEMO_ASSETS[index].holder}  ${perItem.join(", ")}`);
  }

  console.log(`\n자산 주소 3개 (기록 수는 보유자 본인의 기록 가운데 seed가 맡는 주기 0~${SEED_ENDED_PERIODS - 1}의 것)`);
  for (const c of counts) console.log(`  ${c}`);
  console.log(`\n요약: 보유자 ${DEMO_HOLDERS.length}, 자산 ${assets.length}, 실패 ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(`실패: ${errText(e)}`); process.exit(1); });
