/**
 * pnpm live:mock-holders — 라이브 데모(live-demo 브랜치)의 "모의 고객사 자동 응답". 사용자 요청(2026-12-07): 연락 요청을 웹사이트에서 바로 체험하되 10초쯤 기다렸다 수락.
 * - 중계 서버가 고객사를 대신하는 것이 아니라, 시연 고객사(seed 고객사 10곳, 모의)의 화면이 하는 일을 이 프로그램이 같은 길로 함:
 *   이메일 로그인(시연 모드의 모의 코드) → API-07로 받은 요청 → 기다림이 MOCK_REPLY_DELAY_SEC(기본 10초) 지나면 API-08 수락(연락 방법 앞에 "[모의 자동 응답]")
 *   → 원본 받기를 켠 요청이면 그 자산의 증빙 꾸러미(모의 파일)를 화면과 같은 sealForRequest로 잠가(증권사 열쇠 서명 검사 포함) API-04로 올림.
 * - 잠그지 않은 꾸러미는 서버로 보내지 않음. 꾸러미는 MOCK_BUNDLES_DIR/<자산 주소>.zip(seed가 만든 모의 꾸러미). 체인에는 아무것도 보내지 않음.
 * - 필요: RELAY_URL(시연 모드 PPR_DEMO=1인 중계 서버). 공용 고객사(judge-holder)는 심사위원이 직접 응답하므로, 해상풍력 모의 자산(D-LIVE-15,
 *   deploy/live/wind-asset.json 또는 MOCK_SHARED_ASSETS)의 요청만 수락하고 나머지는 건드리지 않음.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHARED_HOLDER, seedPlanV2 } from './lib/seed-plan-v2';
import { autoReplyAssets, shouldAutoReply } from './lib/mock-reply';
import { mkdirSync } from 'node:fs';
import { fromHex, idHash, issuerNameHash } from '@ppr/core';
import { asset2Pda, config2Pda, fetchMaybeIssuerV2, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { createKeyPairSignerFromBytes, type Address } from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { COMMITMENT, getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { defaultKeysDir, loadFeePayer, loadSigner } from './lib/keys';
import { keyBytesFromBackup } from './lib/key-backup';
import { adminToken } from './lib/push-names';
import { sendIx } from './lib/send';
import { clusterOf, type AddressesV2 } from './lib/setup';
import { loadAddresses } from './lib/seed-files';
import { seedAsset, type SeedOut } from './lib/seed-asset';
import { WIND_ASSET } from './lib/seed-plan-v2';
import { feePayerNoop } from './lib/seed-v2';
import { demoBootstrap, demoExtraHolders, demoSaltFor, demoSeedIntros, type BootstrapDeps } from './lib/demo-bootstrap';
import { extraHoldersPlan } from './lib/seed-plan-extra';
import type { PlanHolderV2 } from './lib/seed-plan-v2';
import { relayHttp, RelayHttpError } from './lib/relay-http';
import { sealForRequest } from '../apps/web/lib/handoff';
import { toBase64 } from '../apps/web/lib/base64';
import type { ContactRequestRow } from '../apps/web/lib/api';

export const MOCK_CONTACT = '[모의 자동 응답] 모의 담당자 · 02-000-0000 · contact@mock-holder.demo (시연용 모의 고객사가 자동으로 수락했어요)';
const RELAY_URL = (process.env.RELAY_URL ?? '').replace(/\/+$/, '');
const DELAY_SEC = Number(process.env.MOCK_REPLY_DELAY_SEC ?? 10);
const POLL_MS = Number(process.env.MOCK_POLL_MS ?? 5000);
const BUNDLES = process.env.MOCK_BUNDLES_DIR ?? join(import.meta.dirname, '..', 'deploy', 'live', 'bundles');
const SESSION_REFRESH_MS = 6 * 60 * 60 * 1000;

if (!RELAY_URL) throw new Error('RELAY_URL이 필요합니다.');
const relay = relayHttp(RELAY_URL);
const sharedAssets = autoReplyAssets({
  env: process.env.MOCK_SHARED_ASSETS,
  file: existsSync(join(import.meta.dirname, '..', 'deploy', 'live', 'wind-asset.json')) ? readFileSync(join(import.meta.dirname, '..', 'deploy', 'live', 'wind-asset.json'), 'utf8') : null,
});
const emails = [...seedPlanV2().holders.map((h) => h.email), ...(sharedAssets.size ? [SHARED_HOLDER.email] : [])];
// 자동 준비(D-LIVE-16)가 심은 해상풍력 꾸러미 폴더
const BOOT_DIR = process.env.DEMO_BOOT_DIR ?? '/tmp/ppr-demo-boot';
const sessions = new Map<string, { token: string; at: number }>();
const log = (s: string) => console.log(`[모의 고객사] ${new Date().toISOString()} ${s}`);

async function token(email: string, fresh = false): Promise<string> {
  const s = sessions.get(email);
  if (!fresh && s && Date.now() - s.at < SESSION_REFRESH_MS) return s.token;
  const r = await relay.login(email);
  if (r.account.role !== 'holder' || r.account.kyc !== 'approved') throw new Error(`${email}: 승인된 고객사 계정이 아님`);
  sessions.set(email, { token: r.token, at: Date.now() });
  return r.token;
}

async function authed<T>(email: string, fn: (t: string) => Promise<T>): Promise<T> {
  try { return await fn(await token(email)); } catch (e) {
    if (e instanceof RelayHttpError && e.status === 401) return fn(await token(email, true));
    throw e;
  }
}

async function handleHolder(email: string): Promise<void> {
  const rows = await authed(email, (t) => relay.call<ContactRequestRow[]>('GET', '/api/contact-requests?role=holder', undefined, t));
  const now = Date.now() / 1000;
  for (const r of rows) {
    if (!shouldAutoReply(email, r, sharedAssets)) continue;
    if (r.status === 'pending' && now - r.createdAt >= DELAY_SEC) {
      await authed(email, (t) => relay.call('POST', `/api/contact-requests/${r.id}/decision`, { approve: true, contact: MOCK_CONTACT }, t));
      log(`요청 ${r.id} 수락(${email}, 자산 ${r.asset.slice(0, 4)}…, ${Math.round(now - r.createdAt)}초 뒤)`);
      r.status = 'approved'; r.contact = MOCK_CONTACT;
    }
    if (r.status === 'approved' && r.contact === MOCK_CONTACT && r.hasEncKey && r.handoff === null) {
      const file = [join(BUNDLES, `${r.asset}.zip`), join(BOOT_DIR, 'bundles', `${r.asset}.zip`)].find((f) => existsSync(f)) ?? join(BUNDLES, `${r.asset}.zip`);
      if (!existsSync(file)) { log(`요청 ${r.id}: 꾸러미 없음(${file}) — 연락 방법만 보냄`); continue; }
      const { blob, wrappedKey } = await sealForRequest(r, new Uint8Array(readFileSync(file)));
      await authed(email, async (t) => {
        const res = await fetch(`${RELAY_URL}/api/handoffs/${r.id}`, { method: 'PUT', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream', 'x-wrapped-key': toBase64(wrappedKey) }, body: blob });
        if (!res.ok) throw new RelayHttpError(res.status, ((await res.json().catch(() => ({}))) as { code?: string }).code ?? 'UNKNOWN', '/api/handoffs');
      });
      log(`요청 ${r.id} 꾸러미 잠가 보냄(${blob.length}바이트)`);
    }
  }
}

/**
 * 라이브 데모 자동 준비(D-LIVE-16, 사용자 결정 2026-12-08): KEYS_DIR에 관리 열쇠(admin.json, Railway 변수 DEMO_ADMIN_KEY_JSON을
 * deploy/railway/mock-holders-start.sh가 옮김)가 있을 때만. 공용 증권사 승인 → 공용 고객사 가입·승인·체인 등록 → 해상풍력 심기.
 * 공용 고객사 열쇠는 공개 백업(apps/web/public/samples/judge-holder-key.json)을 공개 암호(DEMO_HOLDER_PASSWORD, 기본 /demo 안내의 암호)로 엶.
 * 실패하면 1분 뒤 다시. 끝나면 해상풍력 요청도 자동 수락
 */
async function bootstrapDeps(): Promise<BootstrapDeps> {
  const admin = await loadSigner('admin');
  const feePayer = await loadFeePayer();
  const cluster = await clusterOf(RPC_URL);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  const a = loadAddresses(cluster) as AddressesV2;
  mkdirSync(join(BOOT_DIR, 'bundles'), { recursive: true });
  const seed: BootstrapDeps['seedAsset'] = async (token, key, p) => {
    const out: SeedOut = { version: 2, cluster, holders: [], assets: [], records: [] };
    await seedAsset({ rpc, relay, token, key, payer: feePayerNoop(a.feePayer), a, p, filesDir: BOOT_DIR, out, saltFor: demoSaltFor });
    return out.assets[0]!.address;
  };
  return {
    relay,
    adminWalletToken: async () => {
      const w = await adminToken({ relayUrl: RELAY_URL, admin });
      if ('skipped' in w) throw new Error(`관리 열쇠 본인 확인 실패: ${w.skipped}`);
      return w.token;
    },
    issuerExists: async (signer) => (await fetchMaybeIssuerV2(rpc, await issuer2Pda(signer as Address), { commitment: COMMITMENT })).exists,
    registerIssuer: async (signer, company, saltHex) => {
      await sendIx({ rpc, feePayer }, [getRegisterIssuerInstruction({
        admin, payer: feePayer, config: await config2Pda(), issuer: await issuer2Pda(signer as Address), signer: signer as Address, nameHash: issuerNameHash(fromHex(saltHex), company),
      })], [admin]);
    },
    putAssetIntro: async (token, signer, p) => {
      const asset = await asset2Pda(signer as Address, idHash(p.category, p.rawId));
      await relay.putIntro(token, asset, { name: p.name, region: p.region, category: p.category, howItEarns: p.howItEarns, intro: p.intro });
    },
    seedWind: (token, key) => seed(token, key, WIND_ASSET),
    seedAsset: seed,
    log,
  };
}

async function bootstrapOnce(deps: BootstrapDeps): Promise<string> {
  const backup = readFileSync(join(import.meta.dirname, '..', 'apps', 'web', 'public', 'samples', 'judge-holder-key.json'), 'utf8');
  const holderKey = await createKeyPairSignerFromBytes(await keyBytesFromBackup(backup, process.env.DEMO_HOLDER_PASSWORD ?? 'rwa-demo-1209'));
  return (await demoBootstrap(deps, holderKey)).windAsset;
}

/**
 * 더한 시연 고객사 20곳(D-LIVE-27, lib/seed-plan-extra.ts)을 차례로 준비. 다 된 곳부터 자동 응답 대상에 넣음.
 * 실패한 곳은 1분 뒤 다시(EXTRA_TRIES번까지). DEMO_EXTRA_HOLDERS=0이면 하지 않음
 */
const EXTRA_TRIES = 5;
async function extraLoop(deps: BootstrapDeps): Promise<void> {
  if (process.env.DEMO_EXTRA_HOLDERS === '0') { log('더한 시연 고객사 준비 꺼짐(DEMO_EXTRA_HOLDERS=0)'); return; }
  let todo: PlanHolderV2[] = extraHoldersPlan();
  for (let n = 1; n <= EXTRA_TRIES && todo.length > 0; n++) {
    const r = await demoExtraHolders(deps, todo, (email) => { if (!emails.includes(email)) emails.push(email); });
    log(`더한 시연 고객사 준비 ${n}번째: ${r.emails.length}곳 됨, ${r.failed.length}곳 실패`);
    todo = todo.filter((h) => r.failed.includes(h.email));
    if (todo.length > 0) await new Promise((ok) => setTimeout(ok, 60_000));
  }
  if (todo.length > 0) log(`더한 시연 고객사 ${todo.length}곳은 준비하지 못함: ${todo.map((h) => h.email).join(', ')}`);
}

async function bootstrapLoop(): Promise<void> {
  if (!existsSync(join(defaultKeysDir(), 'admin.json'))) { log('자동 준비 꺼짐(관리 열쇠 없음: DEMO_ADMIN_KEY_JSON을 넣으면 켜짐)'); return; }
  for (;;) {
    try {
      const deps = await bootstrapDeps();
      const asset = await bootstrapOnce(deps);
      sharedAssets.add(asset);
      if (!emails.includes(SHARED_HOLDER.email)) emails.push(SHARED_HOLDER.email);
      log(`자동 준비 끝(해상풍력 ${asset.slice(0, 4)}…)`);
      // 사용자 컴퓨터에서 심은 열 곳의 소개 글(모의, D-LIVE-33): 서버의 소개 칸만 고침
      try {
        const r = await demoSeedIntros(deps, seedPlanV2().holders);
        log(`시연 고객사 소개 글: ${r.done}건 올림, ${r.skipped}건 건너뜀, ${r.failed}건 실패`);
      } catch (e) { log(`시연 고객사 소개 글 올리기 실패: ${(e as Error).message}`); }
      try { await extraLoop(deps); } catch (e) { log(`더한 시연 고객사 준비 실패: ${(e as Error).message}`); }
      return;
    } catch (e) {
      log(`자동 준비 실패, 1분 뒤 다시: ${(e as Error).message}`);
      await new Promise((ok) => setTimeout(ok, 60_000));
    }
  }
}
void bootstrapLoop();

log(`시작: 중계 서버 ${new URL(RELAY_URL).host}, 고객사 ${emails.length}곳, ${DELAY_SEC}초 뒤 수락, 꾸러미 폴더 ${BUNDLES}`);
for (;;) {
  for (const email of emails) {
    try { await handleHolder(email); } catch (e) { log(`${email}: ${(e as Error).message}`); }
  }
  await new Promise((ok) => setTimeout(ok, POLL_MS));
}
