/**
 * pnpm holder:register(P3-21): 사람이 Phantom으로 확인할 때 그 지갑을 시험용 체인의 보유자로 등록하는 도움 스크립트.
 * 2판(Task C3, ADR-0007): 이름 지문 = issuerNameHash(소금 32바이트, 이름), 소금은 새로 만들어 중계 서버에 이름과 함께 넣음
 */
import { describe, it, expect, vi } from 'vitest';
import { generateKeyPairSigner, getAddressDecoder, type Address } from '@solana/kit';
import { issuerNameHash, nameHash, toHex } from '@ppr/core';
import { config2Pda, getRegisterIssuerInstructionDataDecoder, issuer2Pda } from '@ppr/registry-client';
import { assertLocalRelay, registerHolder, type HolderRegisterDeps } from '../register-holder';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

type D = HolderRegisterDeps;

const SALT = new Uint8Array(32).fill(0x5a);

async function deps(readIssuer?: D['readIssuer'], knownSalt: Uint8Array | null = null) {
  const admin = await generateKeyPairSigner();
  const feePayer = await generateKeyPairSigner();
  const d = {
    loadAdmin: vi.fn<D['loadAdmin']>(async () => admin),
    loadFeePayer: vi.fn<D['loadFeePayer']>(async () => feePayer),
    loadAddresses: vi.fn<D['loadAddresses']>(() => ({ program: addr(7), config: addr(9) })),
    readIssuer: vi.fn<D['readIssuer']>(readIssuer ?? (async () => null)),
    readSalt: vi.fn<D['readSalt']>(async () => knownSalt),
    randomSalt: vi.fn<D['randomSalt']>(() => SALT),
    send: vi.fn<D['send']>(async () => 'SIG'),
    pushNames: vi.fn<D['pushNames']>(async () => ({ pushed: [addr(40)], failed: [] })),
    log: vi.fn<D['log']>(),
  };
  return { d, admin, feePayer };
}

const calledAny = (d: Record<string, { mock: { calls: unknown[] } }>) =>
  Object.entries(d).filter(([k, f]) => k !== 'log' && f.mock.calls.length > 0).map(([k]) => k);

describe('pnpm holder:register', () => {
  it('시험용 체인(localnet)이 아닌 RPC 주소면 열쇠도 읽지 않고 거래 없이 멈춘다', async () => {
    for (const rpcUrl of ['https://api.devnet.solana.com', 'https://api.mainnet-beta.solana.com', 'https://example.com']) {
      const { d } = await deps();
      await expect(registerHolder({ argv: [addr(40), '모의 보유자 사람확인'], rpcUrl, relayUrl: 'http://127.0.0.1:8787' }, d)).rejects.toThrow(/localnet|알 수 없는 RPC/);
      expect(calledAny(d)).toEqual([]);
    }
  });

  it('중계 서버 주소(RELAY_URL)가 내 컴퓨터가 아니면 열쇠도 읽지 않고 아무것도 부르지 않고 멈춘다', async () => {
    for (const relayUrl of ['https://relay.devnet.example.com', 'http://10.0.0.5:8787', 'not a url']) {
      const { d } = await deps();
      await expect(registerHolder({ argv: [addr(40), '모의 보유자 사람확인'], rpcUrl: 'http://127.0.0.1:8899', relayUrl }, d)).rejects.toThrow(/중계 서버/);
      expect(calledAny(d)).toEqual([]);
    }
    // localhost는 통과
    const ok = await deps();
    await registerHolder({ argv: [addr(40), '모의 보유자 사람확인'], rpcUrl: 'http://127.0.0.1:8899', relayUrl: 'http://localhost:8787' }, ok.d);
    expect(ok.d.send).toHaveBeenCalledTimes(1);
  });

  it('중계 서버 주소를 거부하는 글에는 주소의 경로·물음표 뒤(API 키)를 내지 않는다(redactUrl, M-7)', () => {
    for (const url of ['https://relay.example/secret-path?api-key=SECRETVALUE123456789', 'http://10.0.0.5:8787/SECRETVALUE123456789', 'not a url SECRETVALUE123456789']) {
      let msg = '';
      try { assertLocalRelay(url); } catch (e) { msg = (e as Error).message; }
      expect(msg, url).toMatch(/중계 서버/);
      expect(msg, url).not.toContain('SECRETVALUE');
      expect(msg, url).not.toContain('secret-path');
    }
  });

  it('주소 형식이 틀리거나 이름이 없으면 거래 없이 멈춘다', async () => {
    for (const argv of [['not-an-address', '이름'], [addr(40)], [addr(40), '   '], []]) {
      const { d } = await deps();
      await expect(registerHolder({ argv, rpcUrl: 'http://127.0.0.1:8899', relayUrl: undefined }, d)).rejects.toThrow();
      expect(calledAny(d)).toEqual([]);
    }
  });

  it('register_issuer 하나를 관리 열쇠로 보내고 이름과 소금을 넣는다(name_hash = issuerNameHash(소금, 이름)). pnpm이 넘긴 -- 는 건너뜀', async () => {
    const { d, admin } = await deps();
    const r = await registerHolder({ argv: ['--', addr(40), '모의 보유자 사람확인'], rpcUrl: 'http://127.0.0.1:8899', relayUrl: 'http://127.0.0.1:8787' }, d);
    expect(r.signature).toBe('SIG');
    expect(d.send).toHaveBeenCalledTimes(1);
    const [ixs, signers] = d.send.mock.calls[0]!;
    expect(ixs).toHaveLength(1);
    const data = getRegisterIssuerInstructionDataDecoder().decode(ixs[0]!.data!);
    expect(toHex(new Uint8Array(data.nameHash))).toBe(toHex(issuerNameHash(SALT, '모의 보유자 사람확인')));
    expect(toHex(new Uint8Array(data.nameHash))).not.toBe(toHex(nameHash('모의 보유자 사람확인'))); // 소금 없는 1판 방식이 아님
    // 2판 계정 자리: config = ["config2"], issuer = ["issuer2", signer]
    expect(ixs[0]!.accounts![2]!.address).toBe(await config2Pda(addr(7)));
    expect(ixs[0]!.accounts![3]!.address).toBe(await issuer2Pda(addr(40), addr(7)));
    expect(signers.map((s) => s.address)).toEqual([admin.address]);
    expect(d.pushNames).toHaveBeenCalledWith(expect.objectContaining({ relayUrl: 'http://127.0.0.1:8787', admin, issuers: { [addr(40)]: { name: '모의 보유자 사람확인', salt: toHex(SALT) } } }));
    // 열쇠 바이트는 출력하지 않음
    const printed = d.log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).not.toMatch(/\[\s*\d+\s*,\s*\d+/);
  });

  it('같은 이름으로 이미 등록된 지갑이면(중계 서버의 소금으로 맞춰 봄) 거래 없이 이름만 넣고, 다른 이름·소금을 모름·해지됐으면 멈춘다', async () => {
    const same = await deps(async () => ({ nameHash: issuerNameHash(SALT, '가'), revokedAt: 0n }), SALT);
    const r = await registerHolder({ argv: [addr(40), '가'], rpcUrl: 'http://localhost:8899', relayUrl: 'http://127.0.0.1:8787' }, same.d);
    expect(r.signature).toBeNull();
    expect(same.d.send).not.toHaveBeenCalled();
    expect(same.d.pushNames).toHaveBeenCalledWith(expect.objectContaining({ issuers: { [addr(40)]: { name: '가', salt: toHex(SALT) } } }));

    const other = await deps(async () => ({ nameHash: issuerNameHash(SALT, '나'), revokedAt: 0n }), SALT);
    await expect(registerHolder({ argv: [addr(40), '가'], rpcUrl: 'http://127.0.0.1:8899', relayUrl: undefined }, other.d)).rejects.toThrow();
    expect(other.d.send).not.toHaveBeenCalled();

    const noSalt = await deps(async () => ({ nameHash: issuerNameHash(SALT, '가'), revokedAt: 0n }), null);
    await expect(registerHolder({ argv: [addr(40), '가'], rpcUrl: 'http://127.0.0.1:8899', relayUrl: 'http://127.0.0.1:8787' }, noSalt.d)).rejects.toThrow(/소금/);
    expect(noSalt.d.send).not.toHaveBeenCalled();
    expect(noSalt.d.pushNames).not.toHaveBeenCalled();

    const revoked = await deps(async () => ({ nameHash: issuerNameHash(SALT, '가'), revokedAt: 5n }), SALT);
    await expect(registerHolder({ argv: [addr(40), '가'], rpcUrl: 'http://127.0.0.1:8899', relayUrl: undefined }, revoked.d)).rejects.toThrow();
    expect(revoked.d.send).not.toHaveBeenCalled();
  });
});
