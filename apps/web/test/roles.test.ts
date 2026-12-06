/**
 * 역할 읽기의 상태(M-9, T3-f): 읽기가 한 번 실패해도 보유자·운영자 화면이 "읽는 중"에 머물지 않고,
 * 다른 지갑으로 바꾸면 앞 지갑의 실패가 남지 않으며, 다시 읽기로 다시 시도한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAddressDecoder, type Address } from '@solana/kit';
import { loadRoles, roleGate, type RolesState } from '../lib/roles';
import type { Roles } from '../lib/wallet';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const HOLDER: Roles = { admin: false, holder: true, revokedHolder: false };

/** 부르는 쪽이 답을 정하는 가짜 읽기 */
function deferredReader() {
  const pending = new Map<string, { resolve: (r: Roles) => void; reject: (e: unknown) => void }>();
  const read = (w: Address) => new Promise<Roles>((resolve, reject) => { pending.set(w, { resolve, reject }); });
  return { read, pending };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('loadRoles', () => {
  it('지갑이 없으면 none. 있으면 먼저 loading, 답이 오면 ready', async () => {
    const states: RolesState[] = [];
    const r = deferredReader();
    loadRoles(r.read, null, (s) => states.push(s));
    expect(states).toEqual([{ status: 'none' }]);
    loadRoles(r.read, addr(1), (s) => states.push(s));
    expect(states.at(-1)).toEqual({ status: 'loading' });
    r.pending.get(addr(1))!.resolve(HOLDER);
    await tick();
    expect(states.at(-1)).toEqual({ status: 'ready', roles: HOLDER });
  });

  it('읽기가 실패하면 failed(읽는 중에 머물지 않음)', async () => {
    const states: RolesState[] = [];
    const r = deferredReader();
    loadRoles(r.read, addr(1), (s) => states.push(s));
    r.pending.get(addr(1))!.reject(new Error('rpc down'));
    await tick();
    expect(states.at(-1)).toEqual({ status: 'failed' });
  });

  it('실패 뒤 다른 지갑으로 바꾸면 처음부터 loading(앞 실패가 남지 않음). 앞 지갑의 늦은 답은 버림', async () => {
    const states: RolesState[] = [];
    const r = deferredReader();
    const cancelA = loadRoles(r.read, addr(1), (s) => states.push(s));
    r.pending.get(addr(1))!.reject(new Error('rpc down'));
    await tick();
    expect(states.at(-1)).toEqual({ status: 'failed' });
    // 늦게 오는 답을 흉내: 다시 A를 읽다가 B로 바꿈
    cancelA();
    const cancelA2 = loadRoles(r.read, addr(1), (s) => states.push(s));
    cancelA2();
    loadRoles(r.read, addr(2), (s) => states.push(s));
    expect(states.at(-1)).toEqual({ status: 'loading' });
    r.pending.get(addr(1))!.resolve({ admin: true, holder: false, revokedHolder: false });
    r.pending.get(addr(2))!.resolve(HOLDER);
    await tick();
    expect(states.at(-1)).toEqual({ status: 'ready', roles: HOLDER });
    expect(states.filter((s) => s.status === 'ready')).toHaveLength(1);
  });

  it('같은 지갑으로 다시 읽기(retry)는 loading → ready', async () => {
    const states: RolesState[] = [];
    let n = 0;
    const read = async () => { if (n++ === 0) throw new Error('once'); return HOLDER; };
    loadRoles(read, addr(1), (s) => states.push(s));
    await tick();
    expect(states.at(-1)).toEqual({ status: 'failed' });
    loadRoles(read, addr(1), (s) => states.push(s));
    expect(states.at(-1)).toEqual({ status: 'loading' });
    await tick();
    expect(states.at(-1)).toEqual({ status: 'ready', roles: HOLDER });
  });
});

describe('roleGate(보유자·운영자 화면이 무엇을 보일지)', () => {
  it('연결 안 함 / 읽는 중 / 읽지 못함 / 역할에 따라', () => {
    expect(roleGate(false, { status: 'none' }, 'holder')).toBe('noWallet');
    expect(roleGate(true, { status: 'loading' }, 'holder')).toBe('loading');
    // 지갑은 있는데 아직 읽기를 시작하지 않은 첫 그림도 읽는 중(안내가 잠깐 번쩍이지 않게)
    expect(roleGate(true, { status: 'none' }, 'admin')).toBe('loading');
    expect(roleGate(false, { status: 'ready', roles: HOLDER }, 'holder')).toBe('noWallet');
    expect(roleGate(true, { status: 'failed' }, 'holder')).toBe('failed');
    expect(roleGate(true, { status: 'ready', roles: HOLDER }, 'holder')).toBe('allowed');
    expect(roleGate(true, { status: 'ready', roles: HOLDER }, 'admin')).toBe('denied');
    expect(roleGate(true, { status: 'ready', roles: { admin: true, holder: false, revokedHolder: false } }, 'admin')).toBe('allowed');
  });

  // 2판 M1: 내 자산·문서 올리기는 지갑 역할 대신 이메일 계정 + 서명 열쇠 + 체인 등록(HolderShell)으로 들어감. 지갑 역할을 쓰는 화면만 봄
  // 2판 M2: 받은 연락 요청(SCR-06)도 HolderShell로 옮김. 지갑 역할을 쓰는 화면은 보유자 관리(SCR-07)만
  it('SCR-07은 읽지 못함일 때 다시 읽기 단추(roles-retry)를 보이는 RolesFailed를 쓴다', () => {
    const web = join(import.meta.dirname, '..');
    for (const f of ['app/admin/holders/page.tsx']) {
      const src = readFileSync(join(web, f), 'utf8');
      expect(src, f).toMatch(/roleGate\(/);
      expect(src, f).toMatch(/<RolesFailed \/>/);
    }
    const failed = readFileSync(join(web, 'components', 'RolesFailed.tsx'), 'utf8');
    expect(failed).toContain('data-testid="roles-retry"');
    expect(failed).toMatch(/retryRoles/);
    // 지갑을 바꿀 때마다 역할 상태를 처음부터(loadRoles가 loading부터 알림)
    const provider = readFileSync(join(web, 'components', 'WalletProvider.tsx'), 'utf8');
    expect(provider).toMatch(/loadRoles\(/);
  });
});
