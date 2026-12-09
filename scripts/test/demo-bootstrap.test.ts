/**
 * 라이브 데모 자동 준비(live-demo 브랜치, DECISIONS D-LIVE-16, 사용자 결정 2026-12-08: "실 서비스가 아니니 풀라").
 * mock-holders 서비스가 시작할 때 관리 열쇠로: 공용 증권사 승인 → 공용 고객사 가입·승인·체인 등록 → 해상풍력 자산 심기.
 * 몇 번을 돌려도 같은 결과(된 것은 건너뜀). 순수한 흐름만 본다(중계 서버·체인은 가짜).
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import { JUDGE_FIRM, demoBootstrap, demoExtraHolders, demoHolderKey, demoSaltFor, demoSeedIntros, type BootstrapDeps } from '../lib/demo-bootstrap';
import type { PlanHolderV2 } from '../lib/seed-plan-v2';
import { SHARED_HOLDER, WIND_ASSET } from '../lib/seed-plan-v2';
import { backupFromKeyBytes, keyBytesFromBackup } from '../lib/key-backup';

type Acc = { id: string; email: string; role: 'firm' | 'holder' | null; kyc: 'none' | 'pending' | 'approved'; company: string | null; signer: string | null };

function fakes(start: Partial<Record<string, Partial<Acc>>> = {}, chain: { issuer?: boolean } = {}) {
  const accounts = new Map<string, Acc>();
  const calls: string[] = [];
  const acc = (email: string): Acc => {
    if (!accounts.has(email)) accounts.set(email, { id: `id-${email}`, email, role: null, kyc: 'none', company: null, signer: null, ...(start[email] ?? {}) });
    return accounts.get(email)!;
  };
  let issuerOnChain = chain.issuer ?? false;
  const deps: BootstrapDeps = {
    relay: {
      login: async (email: string) => { calls.push(`login:${email}`); return { token: `t-${email}`, account: { ...acc(email) } }; },
      operatorByAdminWallet: async () => ({ token: 'op', account: { role: 'operator' } as never }),
      me: async (token: string) => ({ ...acc(token.slice(2)) }),
      kyc: async (token: string, p: { role: 'firm' | 'holder'; company: string }) => { const a = acc(token.slice(2)); calls.push(`kyc:${a.email}:${p.role}`); Object.assign(a, { role: p.role, company: p.company, kyc: 'pending' }); return { ...a }; },
      bindKey: async (token: string, _id: string, key: { address: string }) => { const a = acc(token.slice(2)); calls.push(`bind:${a.email}`); a.signer = key.address; return { ...a }; },
      approve: async (_t: string, id: string) => { const a = [...accounts.values()].find((x) => x.id === id)!; calls.push(`approve:${a.email}`); a.kyc = 'approved'; return { account: { ...a }, registration: a.role === 'holder' ? { signer: a.signer!, nameHash: '00', salt: 'ab'.repeat(32) } : undefined }; },
      adminKyc: async () => [...accounts.values()].map((a) => ({ ...a, registration: a.role === 'holder' && a.kyc === 'approved' ? { signer: a.signer!, nameHash: '00', salt: 'ab'.repeat(32) } : undefined })),
      putIssuer: async (_t: string, p: { name: string }) => { calls.push(`putIssuer:${p.name}`); return {}; },
    } as never,
    adminWalletToken: async () => 'wallet',
    issuerExists: async () => issuerOnChain,
    registerIssuer: async (signer, company) => { calls.push(`registerIssuer:${company}:${signer.slice(0, 4)}`); issuerOnChain = true; },
    seedWind: async (_token, key) => { calls.push(`seedWind:${key.address.slice(0, 4)}`); return 'WindAsset111'; },
    putAssetIntro: async (_token, signer, p) => { calls.push(`intro:${p.name}:${signer}`); if (p.name.includes('실패')) throw new Error('소개 실패'); },
    seedAsset: async (_token, key, p) => { calls.push(`seedAsset:${p.name}:${key.address.slice(0, 4)}`); if (p.name.includes('실패')) throw new Error('심기 실패'); return `Asset-${p.rawId}`; },
    log: () => {},
  };
  return { deps, calls, accounts };
}

describe('demoBootstrap', () => {
  it('처음: 증권사 가입·승인, 고객사 가입·열쇠·승인·체인 등록·이름, 해상풍력 심기. 자동 응답할 자산을 돌려줌', async () => {
    const holderKey = await generateKeyPairSigner();
    const { deps, calls, accounts } = fakes();
    const r = await demoBootstrap(deps, holderKey);
    expect(r.windAsset).toBe('WindAsset111');
    expect(accounts.get(JUDGE_FIRM.email)).toMatchObject({ role: 'firm', kyc: 'approved', company: JUDGE_FIRM.company });
    expect(accounts.get(SHARED_HOLDER.email)).toMatchObject({ role: 'holder', kyc: 'approved', signer: holderKey.address });
    expect(calls).toEqual([
      `login:${JUDGE_FIRM.email}`, `kyc:${JUDGE_FIRM.email}:firm`, `approve:${JUDGE_FIRM.email}`,
      `login:${SHARED_HOLDER.email}`, `kyc:${SHARED_HOLDER.email}:holder`, `bind:${SHARED_HOLDER.email}`, `approve:${SHARED_HOLDER.email}`,
      `registerIssuer:${SHARED_HOLDER.company}:${holderKey.address.slice(0, 4)}`, `putIssuer:${SHARED_HOLDER.company}`,
      `seedWind:${holderKey.address.slice(0, 4)}`,
    ]);
  });

  it('다시 돌리면 가입·승인·체인 등록은 건너뛰고 이름·심기만(심기도 안에서 이미 있는 것은 건너뜀)', async () => {
    const holderKey = await generateKeyPairSigner();
    const { deps, calls } = fakes({
      [JUDGE_FIRM.email]: { role: 'firm', kyc: 'approved', company: JUDGE_FIRM.company },
      [SHARED_HOLDER.email]: { role: 'holder', kyc: 'approved', company: SHARED_HOLDER.company, signer: holderKey.address },
    }, { issuer: true });
    await demoBootstrap(deps, holderKey);
    expect(calls.filter((c) => /^(kyc|approve|bind|registerIssuer)/.test(c))).toEqual([]);
    expect(calls).toContain(`putIssuer:${SHARED_HOLDER.company}`);
    expect(calls.at(-1)).toMatch(/^seedWind:/);
  });

  it('공용 고객사 계정에 다른 열쇠가 묶여 있으면 멈춤(덮어쓰지 않음)', async () => {
    const holderKey = await generateKeyPairSigner();
    const { deps } = fakes({ [SHARED_HOLDER.email]: { role: 'holder', kyc: 'approved', signer: 'OtherKey111' } });
    await expect(demoBootstrap(deps, holderKey)).rejects.toThrow(/열쇠/);
  });

  it('증권사가 다른 역할로 가입돼 있으면 멈춤', async () => {
    const holderKey = await generateKeyPairSigner();
    const { deps } = fakes({ [JUDGE_FIRM.email]: { role: 'holder', kyc: 'pending' } });
    await expect(demoBootstrap(deps, holderKey)).rejects.toThrow(/증권사/);
  });
});

describe('공용 고객사 열쇠와 소금', () => {
  it('공개 백업 파일을 공개 암호로 열면 같은 열쇠(화면 백업 모양과 같음)', async () => {
    const bytes = new Uint8Array(64);
    globalThis.crypto.getRandomValues(bytes.subarray(0, 32));
    const { createKeyPairFromPrivateKeyBytes, getAddressFromPublicKey } = await import('@solana/kit');
    const kp = await createKeyPairFromPrivateKeyBytes(bytes.slice(0, 32), true);
    bytes.set(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)), 32);
    const backup = await backupFromKeyBytes(bytes, 'rwa-demo-1209');
    expect(Array.from(await keyBytesFromBackup(backup, 'rwa-demo-1209'))).toEqual(Array.from(bytes));
    await expect(keyBytesFromBackup(backup, 'wrong')).rejects.toThrow();
    expect(await getAddressFromPublicKey(kp.publicKey)).toBeTruthy();
  });

  it('해상풍력 문서 소금은 정해진 식(다시 떠도 같은 꾸러미), 기록마다 다름, 32바이트', () => {
    const a = demoSaltFor('Att111'), b = demoSaltFor('Att222');
    expect(a).toHaveLength(32);
    expect(Array.from(demoSaltFor('Att111'))).toEqual(Array.from(a));
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it('심는 자산은 해상풍력', () => {
    expect(WIND_ASSET.category).toBe(6);
  });
});

describe('demoExtraHolders(시연 고객사를 더 심기, D-LIVE-27)', () => {
  const h = (n: number, name = `모의 자산 ${n}`): PlanHolderV2 => ({
    key: `seed-holder-${n}`, company: `모의 회사 ${n}`, email: `seed-holder-${n}@demo.ppr.test`,
    assets: [{ category: 1, name, region: '서울', howItEarns: '모의', rawId: `MOCK-X-${n}`, docs: [] }],
  });

  it('고객사마다 가입·열쇠·승인·체인 등록·이름·자산 심기. 자동 응답할 이메일과 자산을 돌려줌', async () => {
    const { deps, calls, accounts } = fakes();
    const r = await demoExtraHolders(deps, [h(11), h(12)]);
    expect(r.emails).toEqual(['seed-holder-11@demo.ppr.test', 'seed-holder-12@demo.ppr.test']);
    expect(r.assets).toEqual(['Asset-MOCK-X-11', 'Asset-MOCK-X-12']);
    expect(r.failed).toEqual([]);
    const k11 = await demoHolderKey('seed-holder-11@demo.ppr.test');
    expect(accounts.get('seed-holder-11@demo.ppr.test')).toMatchObject({ role: 'holder', kyc: 'approved', company: '모의 회사 11', signer: k11.address });
    expect(calls.filter((c) => c.includes('seed-holder-11') || c.includes('모의 회사 11') || c.includes('모의 자산 11'))).toEqual([
      'login:seed-holder-11@demo.ppr.test', 'kyc:seed-holder-11@demo.ppr.test:holder', 'bind:seed-holder-11@demo.ppr.test', 'approve:seed-holder-11@demo.ppr.test',
      `registerIssuer:모의 회사 11:${k11.address.slice(0, 4)}`, 'putIssuer:모의 회사 11', `seedAsset:모의 자산 11:${k11.address.slice(0, 4)}`,
    ]);
  });

  it('한 곳이 실패해도 나머지는 이어서 하고, 실패한 곳을 알려 줌', async () => {
    const { deps } = fakes();
    const r = await demoExtraHolders(deps, [h(11, '모의 실패 자산'), h(12)]);
    expect(r.assets).toEqual(['Asset-MOCK-X-12']);
    expect(r.emails).toEqual(['seed-holder-12@demo.ppr.test']);
    expect(r.failed).toEqual(['seed-holder-11@demo.ppr.test']);
  });

  it('열쇠는 이메일에서 정해진 식으로(다시 떠도 같은 열쇠), 이메일이 다르면 다른 열쇠', async () => {
    const a = await demoHolderKey('seed-holder-11@demo.ppr.test');
    const b = await demoHolderKey('seed-holder-11@demo.ppr.test');
    const c = await demoHolderKey('seed-holder-12@demo.ppr.test');
    expect(a.address).toBe(b.address);
    expect(a.address).not.toBe(c.address);
  });
});

describe('demoSeedIntros(사용자 컴퓨터에서 심은 시연 고객사 10곳의 소개 글을 올림, D-LIVE-33)', () => {
  const h = (n: number, name = `모의 자산 ${n}`): PlanHolderV2 => ({
    key: `seed-holder-${n}`, company: `모의 회사 ${n}`, email: `seed-holder-${n}@demo.ppr.test`,
    assets: [{ category: 1, name, region: '서울', howItEarns: '모의', rawId: `MOCK-X-${n}`, docs: [], intro: '[모의 소개] 글' }],
  });
  it('승인되고 열쇠가 묶인 고객사만: 이메일로 들어가 자산마다 소개를 올림(체인 거래·서명 없음)', async () => {
    const { deps, calls } = fakes({
      'seed-holder-1@demo.ppr.test': { role: 'holder', kyc: 'approved', signer: 'Signer1' },
      'seed-holder-2@demo.ppr.test': { role: 'holder', kyc: 'pending', signer: 'Signer2' },
    });
    const r = await demoSeedIntros(deps, [h(1), h(2), h(3)]);
    expect(r).toEqual({ done: 1, skipped: 2, failed: 0 });
    expect(calls.filter((c) => c.startsWith('intro:'))).toEqual(['intro:모의 자산 1:Signer1']);
    expect(calls.some((c) => /^(kyc|bind|approve|registerIssuer|seedAsset)/.test(c))).toBe(false);
  });
  it('한 곳이 실패해도 나머지는 이어서 함', async () => {
    const { deps } = fakes({
      'seed-holder-1@demo.ppr.test': { role: 'holder', kyc: 'approved', signer: 'Signer1' },
      'seed-holder-2@demo.ppr.test': { role: 'holder', kyc: 'approved', signer: 'Signer2' },
    });
    expect(await demoSeedIntros(deps, [h(1, '모의 실패 자산'), h(2)])).toEqual({ done: 1, skipped: 0, failed: 1 });
  });
  it('소개 글이 없는 자산은 건드리지 않음', async () => {
    const { deps, calls } = fakes({ 'seed-holder-1@demo.ppr.test': { role: 'holder', kyc: 'approved', signer: 'Signer1' } });
    const plan = h(1); delete plan.assets[0]!.intro;
    expect(await demoSeedIntros(deps, [plan])).toEqual({ done: 0, skipped: 1, failed: 0 });
    expect(calls.filter((c) => c.startsWith('intro:'))).toEqual([]);
  });
});

