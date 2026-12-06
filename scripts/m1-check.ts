/**
 * pnpm m1 — M1 한 바퀴(P1 Task 8). 빈 시험용 체인에서 일곱 단계를 차례로 하고 단계마다 통과/실패를 출력한다.
 * 기록은 등록부의 create_record로만 올린다(ADR-0001). 주기 판단은 체인 시계만 쓴다. addresses.*.json은 건드리지 않는다.
 * 빈 체인이 아니면(설정이 이미 있으면) 단계 1에서 멈춘다.
 * 2판(ADR-0006) 뒤: 1판 명령(약속·주기)으로 도는 한 바퀴라 2판 체인에서는 단계 1에서 멈춘다(DECISIONS D-C1-3). 2판 한 바퀴는 tests/record.ts가 맡는다.
 */
import { assertDeployedBuildMatches } from './lib/deployed-build';
import { getAddressDecoder, getAddressEncoder, getBase64Encoder, type Address } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, fetchCredential } from 'sas-lib';
import { ASSET_TYPE, ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS, decodeRecordData, docHash, endedPeriods, idHash, ITEM, nameHash, newSalt, periodEnd, RECORD_DATA_SIZE, toHex } from '@ppr/core';
import { assetPda, fetchAsset, fetchRecordTime, recordTimePda, fetchMaybeConfig, getRegisterAssetInstruction, getRegisterIssuerInstruction, issuerPda, configPda } from '@ppr/registry-client/v1';
import { chainNow, waitUntilChainTime } from './lib/chain-time';
import { COMMITMENT } from './lib/env';
import { buildCreateRecordIx, currentCommitment, errorCodeOf, failureTextOf, scriptCtx } from './lib/records';
import { readAssetRecords } from './lib/read-speed';
import { type Addresses } from './lib/setup';
import { isDuplicateAccountError } from './w0/fixture';
import { mockCsv } from './lib/seed-plan';

const PERIOD_SEC = 5;
const GRACE_SEC = 3;
const results: { n: number; name: string; ok: boolean; evidence: string }[] = [];

async function step(n: number, name: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    const evidence = await fn();
    results.push({ n, name, ok: true, evidence });
    console.log(`[${n}] 통과 ${name}\n    ${evidence}`);
    return true;
  } catch (e) {
    const evidence = e instanceof Error ? e.message : String(e);
    results.push({ n, name, ok: false, evidence });
    console.log(`[${n}] 실패 ${name}\n    ${evidence}`);
    return false;
  }
}

async function main() {
  const c = await scriptCtx();
  if (c.cluster !== 'localnet') throw new Error(`m1은 시험용 체인(localnet)에서만 돈다: ${c.cluster}`);
  await assertDeployedBuildMatches(c);
  const holder = c.holders[0];
  let addresses!: Addresses;
  let asset!: Address;
  let startsAt = 0;
  let version = 0;
  const attestations: Address[] = [];
  const sigByAttestation = new Map<Address, string>();
  const cfg = { commitment: COMMITMENT };

  const run = async (): Promise<boolean> => {
    if (!(await step(1, 'setup:chain', async () => {
      if ((await fetchMaybeConfig(c.rpc, await configPda(), cfg)).exists) throw new Error('빈 체인이 아님(설정이 이미 있음). 체인을 새로 시작할 것');
      throw new Error('1판 M1 한 바퀴는 2판 등록부(ADR-0006)에서 돌지 않음. 2판 흐름은 pnpm test:chain(tests/record.ts)');
    }))) return false;

    if (!(await step(2, '보유자 등록(holder-1)', async () => {
      const issuer = await issuerPda(holder.address);
      await c.sendIx([getRegisterIssuerInstruction({ admin: c.admin, payer: c.feePayer, config: addresses.config, issuer, signer: holder.address, nameHash: nameHash('모의 선사 M1') })], [c.admin]);
      return `issuer ${issuer}, 서명자 ${holder.address}`;
    }))) return false;

    if (!(await step(3, `자산 등록(주기 ${PERIOD_SEC}초)`, async () => {
      const hash = idHash(ASSET_TYPE.SCRUBBER, 'M1-CHECK-0001');
      asset = await assetPda(holder.address, hash);
      await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, asset, assetType: ASSET_TYPE.SCRUBBER, idHash: hash, items: [{ code: ITEM.OPERATION, periodSec: PERIOD_SEC }] })], [holder]);
      const a = await fetchAsset(c.rpc, asset, cfg);
      const cur = currentCommitment(a.data, ITEM.OPERATION);
      startsAt = cur.startsAt;
      version = cur.version;
      if (cur.periodSec !== PERIOD_SEC) throw new Error(`주기 ${cur.periodSec} != ${PERIOD_SEC}`);
      return `asset ${asset}, 판 ${version}, 시작 ${startsAt}(체인 시각), 주기 ${cur.periodSec}초`;
    }))) return false;

    if (!(await step(4, '끝난 주기 3건 기록', async () => {
      const at = periodEnd(startsAt, PERIOD_SEC, 2) + GRACE_SEC;
      const now0 = await chainNow(c.rpc);
      if (now0 < at) console.log(`    (체인 시계 ${now0}, ${at - now0}초 기다림)`);
      const now = (await waitUntilChainTime(c.rpc, at)) - GRACE_SEC;
      if (endedPeriods(startsAt, PERIOD_SEC, now) < 3) throw new Error('끝난 주기가 3개 미만');
      const sigs: string[] = [];
      for (let period = 0; period < 3; period++) {
        const file = mockCsv(ITEM.OPERATION, period);
        const r = await buildCreateRecordIx({ holder, asset, addresses, payer: c.payer, item: ITEM.OPERATION, version, period, docHash: docHash(newSalt(), file) });
        sigs.push(await c.sendPartiallySigned([r.ix], holder));
        attestations.push(r.attestation);
        sigByAttestation.set(r.attestation, sigs[sigs.length - 1]);
      }
      return `기록 3건: ${attestations.join(', ')}; 첫 거래 ${sigs[0]}`;
    }))) return false;

    if (!(await step(5, '같은 주기 두 번째 기록 거부', async () => {
      const r = await buildCreateRecordIx({ holder, asset, addresses, payer: c.payer, item: ITEM.OPERATION, version, period: 0, docHash: docHash(newSalt(), mockCsv(ITEM.OPERATION, 0)) });
      try {
        await c.sendPartiallySigned([r.ix], holder);
      } catch (e) {
        if (!isDuplicateAccountError(e)) throw new Error(`거부는 됐으나 '계정이 이미 있음'이 아님: ${failureTextOf(e).slice(0, 200)}`);
        return `거부됨(기록 또는 기록 시각 계정을 만드는 단계에서 거부, 계정이 이미 있음: 등록부의 record_time 만들기가 먼저 System 프로그램에 막힘. 오류 번호 ${errorCodeOf(failureTextOf(e)) ?? '알 수 없음'}은 System 프로그램의 것이고 등록부 오류 번호가 아님)`;
      }
      throw new Error('같은 주기의 두 번째 기록이 올라감');
    }))) return false;

    if (!(await step(6, '체인에서 읽기(SAS 계정을 걸러 3건, 자료 해독, asset.holder, 기록 시각 계정 3건)', async () => {
      const assetAcc = await fetchAsset(c.rpc, asset, cfg);
      const accts = await c.rpc.getProgramAccounts(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, {
        commitment: COMMITMENT, encoding: 'base64',
        filters: [
          { dataSize: BigInt(ATTESTATION_ACCOUNT_SIZE) },
          { memcmp: { offset: BigInt(ATTESTATION_OFFSETS.credential), bytes: addresses.credential as never, encoding: 'base58' } },
          { memcmp: { offset: BigInt(ATTESTATION_OFFSETS.data), bytes: asset as never, encoding: 'base58' } },
        ],
      }).send();
      if (accts.length !== 3) throw new Error(`걸러 읽은 기록 ${accts.length}건(3건이어야 함)`);
      const assetBytes = new Uint8Array(getAddressEncoder().encode(asset));
      const periods: number[] = [];
      for (const a of accts) {
        const raw = new Uint8Array(getBase64Encoder().encode((a.account.data as unknown as [string, string])[0]));
        const d = decodeRecordData(raw.slice(ATTESTATION_OFFSETS.data, ATTESTATION_OFFSETS.data + RECORD_DATA_SIZE));
        if (toHex(d.asset) !== toHex(assetBytes)) throw new Error(`${a.pubkey}: 자료의 asset이 다름`);
        const signer = getAddressDecoder().decode(raw.slice(ATTESTATION_OFFSETS.signer, ATTESTATION_OFFSETS.signer + 32));
        if (signer !== addresses.attester) throw new Error(`${a.pubkey}: signer 칸 ${signer} != attester ${addresses.attester}`);
        if (signer === assetAcc.data.holder) throw new Error('signer 칸이 보유자와 같음');
        if (!attestations.includes(a.pubkey)) throw new Error(`${a.pubkey}는 올린 기록이 아님`);
        periods.push(d.period);
      }
      periods.sort((x, y) => x - y);
      if (periods.join() !== '0,1,2') throw new Error(`주기 ${periods}`);
      if (assetAcc.data.holder !== holder.address) throw new Error(`asset.holder ${assetAcc.data.holder} != ${holder.address}`);
      // ADR-0003: 기록마다 시각 계정이 있고(등록부를 걸러 읽음) 칸이 맞고 created_at이 거래의 blockTime과 2초 안
      const read = await readAssetRecords(c.rpc as never, addresses.credential, asset);
      if (read.matched !== 3 || read.total !== 3 || read.times.length !== 3 || read.orphanTimes !== 0) throw new Error(`시각 읽힘 ${read.matched}/${read.total}, 시각 계정 ${read.times.length}건, 짝 없는 것 ${read.orphanTimes}`);
      const gaps: number[] = [];
      for (const a of attestations) {
        const rtAddr = await recordTimePda(a);
        const rt = (await fetchRecordTime(c.rpc, rtAddr, cfg)).data;
        const period = attestations.indexOf(a); // 올린 차례 == 주기 번호
        if (rt.asset !== asset || rt.attestation !== a || rt.item !== ITEM.OPERATION || rt.version !== version || rt.period !== period || rt.correction !== 0) throw new Error(`시각 계정 ${rtAddr}의 칸이 올린 값과 다름`);
        if (!read.times.some((t) => t.address === rtAddr)) throw new Error(`걸러 읽기에 시각 계정 ${rtAddr}가 없음`);
        const tx = await c.rpc.getTransaction(sigByAttestation.get(a) as never, { commitment: COMMITMENT, encoding: 'json', maxSupportedTransactionVersion: 0 }).send();
        if (!tx || tx.blockTime == null) throw new Error(`거래 ${sigByAttestation.get(a)}의 blockTime이 없음`);
        const gap = Math.abs(Number(rt.createdAt) - Number(tx.blockTime));
        if (gap > 2) throw new Error(`created_at ${rt.createdAt}와 blockTime ${tx.blockTime}가 ${gap}초 차이(2초 이내여야 함)`);
        gaps.push(gap);
      }
      return `3건, 주기 [${periods}], signer 칸 == attester(${addresses.attester}), asset.holder == ${assetAcc.data.holder}, 시각 읽힘 ${read.matched}/${read.total}, created_at − blockTime 차이 [${gaps}]초`;
    }))) return false;

    return step(7, '서명자 목록 == [attester]', async () => {
      const cred = await fetchCredential(c.rpc, addresses.credential, cfg);
      const s = cred.data.authorizedSigners;
      if (s.length !== 1 || s[0] !== addresses.attester) throw new Error(`서명자 목록 [${s}]`);
      return `authorizedSigners == [${s[0]}]`;
    });
  };

  const ok = await run();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nM1: 단계 ${results.length}/7 실행, 통과 ${results.length - failed}, 실패 ${failed}${ok ? '' : ' (첫 실패에서 멈춤)'}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
