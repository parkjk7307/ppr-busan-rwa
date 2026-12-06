/**
 * pnpm seed — 2판 시연 자료(2판 M2, 설계서 5.8절). 모의 고객사 10곳·자산 10건(자산 종류 10가지)·문서 여러 건(고쳐 올리기 1건, 직접 입력 문서 1건 포함).
 * 몇 번을 돌려도 같은 결과(이미 있는 계정·등록·문서는 건너뜀).
 * 순서(화면과 같은 자료 길): 이메일 로그인(모의 코드) → 가입 검토(보유자) → 서명 열쇠 묶기 → 운영자 승인(서버가 이름 소금을 만듦)
 *   → 관리 열쇠가 2판 register_issuer(name_hash = sha256(소금 ‖ 회사명)) → API-09에 {이름, 소금} → 자산 등록(API-01) → 소개 칸
 *   → 문서마다 create_record(API-01, 기간 표시 함께). 원본 파일·소금·자산별 증빙 꾸러미는 seed-files/<cluster>/에만 둠(저장소에 올리지 않음).
 * 필요: 중계 서버(RELAY_URL, 기본 http://127.0.0.1:8787)가 시연 모드(PPR_DEMO=1)나 시험 모드로 켜져 있고 PPR_OPERATOR_EMAILS에 운영자 이메일이
 *   하나 이상 있을 것. 운영자 세션은 관리 열쇠 지갑으로 받음(POST /api/login/admin-wallet: 운영자 이메일의 모의 코드는 응답에 오지 않음, 최종 검토 Minor 1).
 *   개발망은 배포 빌드 확인 + 첫 블록 해시 확인, airdrop 없음.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Address } from '@solana/kit';
import { DOC_TYPE, buildBundleV2, docHash, fromHex, idHash, issuerNameHash, newSalt, toHex, type BundleEntryMetaV2 } from '@ppr/core';
import { asset2Pda, config2Pda, fetchMaybeAssetV2, fetchMaybeIssuerV2, getRegisterAssetInstruction, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { retryingRpc } from '@ppr/chain';
import { assertDeployedBuildMatches } from './lib/deployed-build';
import { COMMITMENT, getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { defaultKeysDir, loadFeePayer, loadOrCreateKeyFile, loadSigner } from './lib/keys';
import { sendIx } from './lib/send';
import { clusterOf, ensureClusterFunds, type AddressesV2 } from './lib/setup';
import { loadAddresses, seedPath } from './lib/seed-files';
import { adminToken } from './lib/push-names';
import { relayHttp } from './lib/relay-http';
import { buildCreateRecordIxV2, nextSeq, recordAttestationV2 } from './lib/records-v2';
import { mockDocFile, planDocUploads, seedPlanV2, type PlanAssetV2 } from './lib/seed-plan-v2';
import { checkBalances, estimateLamports, feePayerNoop, holderTx } from './lib/seed-v2';
import { fetchMaybeAttestation } from 'sas-lib';

const ROOT = join(import.meta.dirname, '..');
const log = (s: string) => console.log(s);
const docName = (d: { docType?: number; customName?: string }) => d.customName ?? DOC_TYPE.find((x) => x.code === d.docType)?.label ?? String(d.docType);

type SeedOut = {
  version: 2; cluster: string;
  holders: { company: string; email: string; signer: string }[];
  assets: { address: string; holder: string; category: number; name: string; rawId: string; bundle: string }[];
  records: { asset: string; docType: number; seq: number; correction: number; attestation: string; fileName: string; period: string }[];
};

async function main() {
  const cluster = await clusterOf(RPC_URL);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  const ctx = { rpc, admin: await loadSigner('admin'), feePayer: await loadFeePayer() };
  await assertDeployedBuildMatches(ctx);
  log(`체인: ${cluster}. 배포된 등록부 = 지금 빌드(target/deploy) 확인함`);
  const a = loadAddresses(cluster) as AddressesV2;
  if (!('schema' in a)) throw new Error(`addresses.${cluster}.json이 2판 모양이 아님. pnpm setup:chain을 먼저 돌릴 것`);
  if (cluster === 'localnet') await ensureClusterFunds({ ...ctx, rpcSubscriptions: undefined } as never, cluster);
  const relay = relayHttp(process.env.RELAY_URL ?? 'http://127.0.0.1:8787');
  const plan = seedPlanV2();
  const payer = feePayerNoop(a.feePayer);
  const keyDir = join(defaultKeysDir(), `seed-${cluster}`);
  const filesDir = join(ROOT, 'seed-files', cluster);
  mkdirSync(join(filesDir, 'bundles'), { recursive: true });

  // 0) 비용 어림과 잔액(아무것도 보내기 전)
  const total = plan.holders.flatMap((h) => h.assets).reduce((n, x) => n + x.docs.length, 0);
  await checkBalances(rpc, { admin: ctx.admin.address, feePayer: ctx.feePayer.address }, estimateLamports({ issuers: plan.holders.length, assets: plan.holders.length, records: total }), log);

  const out: SeedOut = { version: 2, cluster, holders: [], assets: [], records: [] };
  const admin = await adminToken({ relayUrl: process.env.RELAY_URL ?? 'http://127.0.0.1:8787', admin: ctx.admin });
  if ('skipped' in admin) throw new Error(`관리 열쇠 본인 확인 실패: ${admin.skipped}`);
  const op = await relay.operatorByAdminWallet(admin.token);
  if (op.account.role !== 'operator') throw new Error('중계 서버의 PPR_OPERATOR_EMAILS에 운영자 이메일이 없음');

  for (const h of plan.holders) {
    const key = await loadOrCreateKeyFile(join(keyDir, `${h.key}.json`));
    // 1) 계정: 로그인 → 가입 검토 → 열쇠 → 승인(이미 됐으면 건너뜀)
    const { token, account } = await relay.login(h.email);
    let acc = account;
    if (acc.kyc !== 'approved') {
      if (acc.kyc === 'none') acc = await relay.kyc(token, { role: 'holder', company: h.company, bizNo: '0000000000', contact: '모의 담당자', title: '모의 팀장' });
      if (acc.signer !== key.address) acc = await relay.bindKey(token, acc.id, key);
      await relay.approve(op.token, acc.id);
      acc = await relay.me(token);
    }
    if (acc.signer !== key.address) throw new Error(`${h.company}: 계정의 서명 열쇠가 seed 열쇠와 다름(keys/seed-${cluster}를 지웠으면 중계 서버 자료도 새로 할 것)`);
    const reg = (await relay.adminKyc(op.token)).find((r) => r.id === acc.id)?.registration;
    if (!reg) throw new Error(`${h.company}: 승인 뒤 이름 소금이 없음`);
    // 2) 체인 등록(2판 register_issuer) → API-09 {이름, 소금}
    const issuer = await issuer2Pda(key.address);
    if (!(await fetchMaybeIssuerV2(rpc, issuer, { commitment: COMMITMENT })).exists) {
      await sendIx({ rpc, feePayer: ctx.feePayer }, [getRegisterIssuerInstruction({
        admin: ctx.admin, payer: ctx.feePayer, config: await config2Pda(), issuer, signer: key.address, nameHash: issuerNameHash(fromHex(reg.salt), h.company),
      })], [ctx.admin]);
      log(`고객사 ${h.company}: 등록함(${key.address})`);
    } else log(`고객사 ${h.company}: 이미 등록됨(${key.address})`);
    await relay.putIssuer(admin.token, { pubkey: key.address, name: h.company, salt: reg.salt });
    out.holders.push({ company: h.company, email: h.email, signer: key.address });

    for (const p of h.assets) await seedAsset({ rpc, relay, token, key, payer, a, p, filesDir, out });
  }
  writeFileSync(seedPath(cluster), JSON.stringify(out, null, 2) + '\n');
  log(`끝. 고객사 ${out.holders.length}곳, 자산 ${out.assets.length}건, 문서 ${out.records.length}건. seed.${cluster}.json에 공개 값만 적음`);
  for (const x of out.assets) log(`  ${x.name}: ${x.address}`);
}

async function seedAsset(c: {
  rpc: ReturnType<typeof getRpc>; relay: ReturnType<typeof relayHttp>; token: string; key: Awaited<ReturnType<typeof loadOrCreateKeyFile>>;
  payer: ReturnType<typeof feePayerNoop>; a: AddressesV2; p: PlanAssetV2; filesDir: string; out: SeedOut;
}) {
  const { rpc, relay, token, key, payer, a, p } = c;
  const hash = idHash(p.category, p.rawId);
  const asset = await asset2Pda(key.address, hash);
  if (!(await fetchMaybeAssetV2(rpc, asset, { commitment: COMMITMENT })).exists) {
    const ix = getRegisterAssetInstruction({ holder: key, payer, issuer: await issuer2Pda(key.address), asset, assetType: p.category, idHash: hash });
    await relay.relay(await holderTx(rpc, payer, [ix], 'registerAsset'));
    log(`  자산 ${p.name}: 등록함(${asset})`);
  } else log(`  자산 ${p.name}: 이미 등록됨(${asset})`);
  await relay.putIntro(token, asset, { name: p.name, region: p.region, category: p.category, howItEarns: p.howItEarns });

  // 직접 입력 문서 번호(같은 이름이면 같은 번호)
  const custom: Record<string, number> = {};
  for (const d of p.docs) if (d.customName && custom[d.customName] === undefined) custom[d.customName] = (await relay.docLabel(token, asset, d.customName)).docType;
  const types = [...new Set(p.docs.map((d) => d.docType ?? custom[d.customName!]!))];
  const counters: Record<number, number> = {};
  for (const t of types) counters[t] = await nextSeq(rpc, asset, t);
  const at = { credential: a.credential, schema: a.schema };
  const exists = async (addr: Address) => (await fetchMaybeAttestation(rpc, addr, { commitment: COMMITMENT })).exists;

  // 올릴 것: 원본은 카운터 뒤만, 고쳐 올리기는 체인에 없는 것만. 파일·소금은 다시 돌려도 같은 파일(소금은 저장된 것)
  const planned = planDocUploads(p.docs, { counters, corrections: {} }, custom);
  const all = planDocUploads(p.docs, { counters: {}, corrections: {} }, custom);
  const entries: { meta: BundleEntryMetaV2; bytes: Uint8Array }[] = [];
  for (const u of all) {
    const d = p.docs[u.index]!;
    const { attestation, nonce } = await recordAttestationV2(at, asset, key.address, u.docType, u.seq, u.correction);
    const file = mockDocFile(p.name, docName(d), d.period, u.correction);
    const saltFile = join(c.filesDir, `${attestation}.json`);
    const salt = existsSync(saltFile) ? fromHex((JSON.parse(readFileSync(saltFile, 'utf8')) as { salt: string }).salt) : newSalt();
    const dh = docHash(salt, file);
    const todo = planned.some((x) => x.index === u.index) && !(await exists(attestation));
    if (todo) {
      writeFileSync(saltFile, JSON.stringify({ salt: toHex(salt), fileName: d.fileName, fileBase64: Buffer.from(file).toString('base64') }) + '\n'); // 보내기 전에 둠
      const r = u.correction === 0
        ? await buildCreateRecordIxV2({ holder: key, payer, asset, credential: a.credential, schema: a.schema, docType: u.docType, seq: u.seq, docHash: dh })
        : await buildCreateRecordIxV2({ holder: key, payer, asset, credential: a.credential, schema: a.schema, docType: u.docType, seq: u.seq, docHash: dh, correction: u.correction, reason: d.reason ?? 1 });
      await relay.relay(await holderTx(rpc, payer, [r.ix], 'createRecord'), d.period || undefined);
      log(`    ${docName(d)}${u.correction ? ' 고친 판' : ''} ${d.period}: 올림(${attestation})`);
    } else if (!existsSync(saltFile)) {
      log(`    ${docName(d)} ${d.period}: 체인에는 있으나 이 컴퓨터에 소금이 없음(꾸러미에서 뺌)`);
      continue;
    }
    entries.push({
      meta: { asset, docType: u.docType, seq: u.seq, correction: u.correction, signer: key.address, nonce: toHex(nonce), salt: toHex(salt), fileName: d.fileName, fileSize: file.length, docHash: toHex(dh), period: d.period },
      bytes: file,
    });
    c.out.records.push({ asset, docType: u.docType, seq: u.seq, correction: u.correction, attestation, fileName: d.fileName, period: d.period });
  }
  // 자산 하나의 증빙 꾸러미(시연에서 받은 꾸러미·공개 대조에 씀). 이 컴퓨터에만
  const bundle = join(c.filesDir, 'bundles', `${asset}.zip`);
  writeFileSync(bundle, buildBundleV2(entries));
  c.out.assets.push({ address: asset, holder: key.address, category: p.category, name: p.name, rawId: p.rawId, bundle: `seed-files/${a.cluster}/bundles/${asset}.zip` });
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
