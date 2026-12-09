/**
 * 데모용 간단 로그인(live-demo 브랜치, DECISIONS D-LIVE-8, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 웹 빌드 값 NEXT_PUBLIC_DEMO_LOGIN=1(라이브 데모 web.Dockerfile)일 때만 단추가 보임. 아니면 기존 로그인 그대로
 * - 누르면 미리 승인된 시연 계정으로: 코드 요청 → 시연 모드 서버가 돌려준 모의 코드로 바로 들어감(중계 서버는 바꾸지 않음)
 * - 서버가 모의 코드를 주지 않으면(시연 모드가 아님) 들어가지 않고 오류
 */
import { describe, it, expect } from 'vitest';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { loadWebConfig } from '../lib/config';
import { DEMO_ACCOUNTS, DemoLoginUnavailableError, demoLandingPath, demoSignIn } from '../lib/demo-login';
import type { Account } from '../lib/session';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const addressesJson = readFileSync(join(import.meta.dirname, '..', '..', '..', 'addresses.localnet.json'), 'utf8');
const acct = (o: Partial<Account>): Account => ({ id: 'a', email: 'x', role: 'firm', kyc: 'approved', company: null, signer: null, ...o });

function fakeClient(mockCode: string | undefined, account: Account) {
  const calls: string[] = [];
  return {
    calls,
    requestCode: async (email: string) => { calls.push(`code:${email}`); return mockCode === undefined ? { sent: true as const } : { sent: true as const, mockCode }; },
    verify: async (email: string, code: string) => { calls.push(`verify:${email}:${code}`); return account; },
  };
}

describe('보이는 조건', () => {
  it('NEXT_PUBLIC_DEMO_LOGIN=1일 때만 demoLogin', () => {
    expect(loadWebConfig({ addressesJson, demoLogin: '1' }).demoLogin).toBe(true);
    expect(loadWebConfig({ addressesJson }).demoLogin).toBe(false);
    expect(loadWebConfig({ addressesJson, demoLogin: 'true' }).demoLogin).toBe(false);
  });

  it('라이브 데모 화면 빌드(web.Dockerfile)에 그 값이 있음', () => {
    const docker = readFileSync(join(import.meta.dirname, '..', '..', '..', 'deploy', 'railway', 'web.Dockerfile'), 'utf8');
    expect(docker).toMatch(/NEXT_PUBLIC_DEMO_LOGIN=1/);
  });
});

describe('시연 계정으로 바로 들어가기', () => {
  it('시연 계정은 기존 공용 계정 둘(증권사·고객사)', () => {
    expect(DEMO_ACCOUNTS).toEqual({ firm: 'judge@demo.ppr.test', holder: 'judge-holder@demo.ppr.test' });
  });

  it('코드 요청 → 서버가 준 모의 코드로 확인 → 계정', async () => {
    const c = fakeClient('123456', acct({ role: 'firm' }));
    const a = await demoSignIn(c, 'firm');
    expect(a.role).toBe('firm');
    expect(c.calls).toEqual(['code:judge@demo.ppr.test', 'verify:judge@demo.ppr.test:123456']);
  });

  it('고객사 단추는 공용 고객사 계정', async () => {
    const c = fakeClient('654321', acct({ role: 'holder' }));
    await demoSignIn(c, 'holder');
    expect(c.calls[0]).toBe('code:judge-holder@demo.ppr.test');
  });

  it('서버가 모의 코드를 주지 않으면(시연 모드 아님) 확인하지 않고 오류', async () => {
    const c = fakeClient(undefined, acct({}));
    await expect(demoSignIn(c, 'firm')).rejects.toBeInstanceOf(DemoLoginUnavailableError);
    expect(c.calls).toEqual(['code:judge@demo.ppr.test']);
  });

  it('들어간 뒤 갈 곳: 승인된 증권사 → 둘러보기, 승인된 고객사 → 내 자산, 그 밖 → 가입 상태', () => {
    expect(demoLandingPath(acct({ role: 'firm', kyc: 'approved' }))).toBe('/');
    expect(demoLandingPath(acct({ role: 'holder', kyc: 'approved' }))).toBe('/holder/assets');
    expect(demoLandingPath(acct({ role: 'firm', kyc: 'pending' }))).toBe('/kyc');
  });
});

describe('화면 글자', () => {
  const a = COPY.account;
  it('단추 둘과 모의 표시', () => {
    expect(a.demoFirm).toBe('증권사로 둘러보기');
    expect(a.demoHolder).toBe('고객사로 둘러보기');
    expect(a.demoNote).toBe('데모용 시연 계정(모의)');
  });
  it('/demo 안내도 단추를 말함', () => {
    expect(COPY.demo.firmSteps.join(' ')).toContain(a.demoFirm);
    expect(COPY.demo.holderSteps.join(' ')).toContain(a.demoHolder);
  });
  it('금지어 없음', () => {
    const all = [a.demoTitle, a.demoFirm, a.demoHolder, a.demoNote, a.demoFailed, ...COPY.demo.firmSteps, ...COPY.demo.holderSteps];
    for (const w of FORBIDDEN_WORDS) expect(all.filter((s) => s.includes(w)), w).toEqual([]);
  });
});

describe('고객사로 둘러보기: 이 기기에 열쇠가 없으면 공개 백업을 저절로 불러옴(D-LIVE-16)', () => {
  it('열쇠가 이미 있으면 그대로, 없으면 공개 백업을 공개 암호로 불러옴, 실패해도 던지지 않음(null)', async () => {
    const { ensureDemoHolderKey, DEMO_HOLDER_PASSWORD, DEMO_HOLDER_BACKUP } = await import('../lib/demo-login');
    expect(COPY.demo.holderPassword).toContain(DEMO_HOLDER_PASSWORD);
    expect(DEMO_HOLDER_BACKUP).toBe(COPY.demo.holderFileHref);
    const holder = acct({ id: 'h1', role: 'holder', signer: 'Signer111' });
    const have = { address: 'Signer111' };
    const calls: string[] = [];
    const deps = {
      load: async () => { calls.push('load'); return null; },
      fetchBackup: async (href: string) => { calls.push(`fetch:${href}`); return new Blob(['{}']); },
      importBackup: async (_b: Blob, pw: string, id: string, expected?: string) => { calls.push(`import:${pw}:${id}:${expected}`); return have; },
    };
    expect(await ensureDemoHolderKey(holder, deps)).toBe(have);
    expect(calls).toEqual(['load', `fetch:${DEMO_HOLDER_BACKUP}`, `import:${DEMO_HOLDER_PASSWORD}:h1:Signer111`]);
    expect(await ensureDemoHolderKey(holder, { ...deps, load: async () => have })).toBe(have);
    expect(await ensureDemoHolderKey(holder, { ...deps, importBackup: async () => { throw new Error('bad'); } })).toBeNull();
    // 증권사·열쇠 없는 계정은 하지 않음
    expect(await ensureDemoHolderKey(acct({ role: 'firm' }), deps)).toBeNull();
    expect(await ensureDemoHolderKey(acct({ role: 'holder', signer: null }), deps)).toBeNull();
  });
});

describe('증권사로 둘러보기: 이 기기에 공용 증권사 열쇠를 저절로 둬 원본 받기를 켤 수 있게 함(D-LIVE-41)', () => {
  it('맞는 열쇠가 있으면 그대로, 없거나 다르면 공개 백업을 불러오고 계정에 묶인 열쇠가 다르면 다시 묶음, 실패해도 던지지 않음', async () => {
    const { ensureDemoFirmKey, DEMO_FIRM_BACKUP, DEMO_FIRM_PASSWORD } = await import('../lib/demo-login');
    expect(DEMO_FIRM_BACKUP).toBe('/samples/judge-firm-key.json');
    const demoKey = { address: 'DemoFirmKey111' };
    const calls: string[] = [];
    const deps = {
      load: async () => { calls.push('load'); return null as { address: string } | null; },
      fetchBackup: async (href: string) => { calls.push(`fetch:${href}`); return new Blob(['{}']); },
      importBackup: async (_b: Blob, pw: string, id: string, expected?: string) => { calls.push(`import:${pw}:${id}:${expected}`); return demoKey; },
      bind: async (a: ReturnType<typeof acct>, k: { address: string }) => { calls.push(`bind:${a.id}:${k.address}`); return { ...a, signer: k.address }; },
    };
    // 1) 계정에 다른 기기의 열쇠가 묶여 있고 이 기기에는 열쇠가 없음 → 백업 불러오기 + 다시 묶기
    const other = acct({ id: 'f1', role: 'firm', signer: 'SomeoneElse999' });
    const r1 = await ensureDemoFirmKey(other, deps);
    expect(r1?.key).toBe(demoKey);
    expect(r1?.account.signer).toBe('DemoFirmKey111');
    expect(calls).toEqual(['load', `fetch:${DEMO_FIRM_BACKUP}`, `import:${DEMO_FIRM_PASSWORD}:f1:undefined`, 'bind:f1:DemoFirmKey111']);
    // 2) 계정에 이미 공용 열쇠가 묶여 있음 → 불러오기만(다시 묶지 않음)
    calls.length = 0;
    const bound = acct({ id: 'f1', role: 'firm', signer: 'DemoFirmKey111' });
    const r2 = await ensureDemoFirmKey(bound, deps);
    expect(r2?.account).toBe(bound);
    expect(calls.filter((c) => c.startsWith('bind'))).toEqual([]);
    // 3) 이 기기에 계정과 맞는 열쇠가 이미 있음 → 아무것도 하지 않고 그대로
    calls.length = 0;
    const mine = { address: 'SomeoneElse999' };
    const r3 = await ensureDemoFirmKey(other, { ...deps, load: async () => mine });
    expect(r3?.key).toBe(mine);
    expect(calls).toEqual([]);
    // 4) 실패는 null(원본 받기만 못 켬, 둘러보기는 그대로), 고객사 계정은 하지 않음
    expect(await ensureDemoFirmKey(other, { ...deps, importBackup: async () => { throw new Error('bad'); } })).toBeNull();
    expect(await ensureDemoFirmKey(other, { ...deps, bind: async () => { throw new Error('409'); } })).toBeNull();
    expect(await ensureDemoFirmKey(acct({ role: 'holder', signer: 'x' }), deps)).toBeNull();
  });

  it('공개 백업 파일이 저장소에 있고 백업 형식이며, 공용 고객사 열쇠와 다른 열쇠다', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(__dirname, '..', 'public', 'samples');
    const firm = JSON.parse(readFileSync(join(dir, 'judge-firm-key.json'), 'utf8'));
    const holder = JSON.parse(readFileSync(join(dir, 'judge-holder-key.json'), 'utf8'));
    expect(firm.format).toBe(holder.format);
    expect(firm.iterations).toBe(holder.iterations);
    expect(typeof firm.ciphertext).toBe('string');
    expect(firm.publicKey).not.toBe(holder.publicKey);
  });
});
