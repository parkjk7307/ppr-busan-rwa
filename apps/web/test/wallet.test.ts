import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import {
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Decoder,
  getTransactionEncoder,
  getTransactionDecoder,
  type Address,
} from '@solana/kit';
import { config2Pda, getConfigV2Encoder, getIssuerV2Encoder, issuer2Pda } from '@ppr/registry-client';
import type { WebAddresses } from '../lib/config';
import { connectPhantom, menuFor, menuTestId, rolesOf, testWalletEnabled, WalletNotFoundError, type Roles } from '../lib/wallet';
import { connectOwnWallet, testWalletFromBytes, testWalletFromWindow, withTestSignHook } from '../lib/test-wallet';
import { WalletRejectedError } from '../lib/wallet-errors';
import { buildRegisterAssetTxV2 } from '../lib/tx';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const b64 = (b: Uint8Array) => getBase64Decoder().decode(b);
const SYSTEM = '11111111111111111111111111111111' as Address;

// 1판 화면 시험(M1·M2가 옮김): 1판 양식 셋을 schemas 칸에 직접 둠(2판 주소표 파일에는 없는 칸, D-M0-5)
const ADDRS: WebAddresses = {
  cluster: 'localnet', program: addr(7), authority: addr(8), attester: addr(2), credential: addr(1), schema: addr(11),
  schemas: [addr(11), addr(12), addr(13)], config: addr(9), feePayer: addr(5),
};

/** 시험 열쇠(solana-keygen 꼴 64바이트: 비밀 32 ‖ 공개 32) */
async function testKey(seedByte: number): Promise<{ bytes: Uint8Array; address: Address }> {
  const seed = new Uint8Array(32).fill(seedByte);
  const s = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const bytes = new Uint8Array(64);
  bytes.set(seed, 0);
  bytes.set(getAddressEncoder().encode(s.address), 32);
  return { bytes, address: s.address };
}

describe('시험용 지갑 켜짐 조건(P3-02)', () => {
  it('NEXT_PUBLIC_TEST_WALLET=1이고 localnet일 때만 켜진다', () => {
    expect(testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: '1' }, 'localnet')).toBe(true);
    expect(testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: '1' }, 'devnet')).toBe(false);
    expect(testWalletEnabled({}, 'localnet')).toBe(false);
    expect(testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: 'true' }, 'localnet')).toBe(false);
  });
});

describe('testWalletFromWindow: 조건을 지날 때만 window의 열쇠를 읽는다(PF-12)', () => {
  const g = globalThis as unknown as { window?: { __PPR_TEST_WALLET__?: unknown } };
  afterEach(() => {
    vi.unstubAllEnvs();
    delete g.window;
  });

  it('조건이 꺼져 있으면 window에 열쇠가 있어도 읽지 않는다', async () => {
    const k = await testKey(3);
    let reads = 0;
    g.window = {};
    Object.defineProperty(g.window, '__PPR_TEST_WALLET__', { get: () => { reads++; return Array.from(k.bytes); } });
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '');
    expect(testWalletFromWindow()).toBeNull();
    expect(reads).toBe(0);
  });

  it('조건이 켜져 있고 64바이트 열쇠가 있으면 그 지갑(kind test)', async () => {
    const k = await testKey(4);
    g.window = { __PPR_TEST_WALLET__: Array.from(k.bytes) };
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '1');
    const w = testWalletFromWindow();
    expect(w?.kind).toBe('test');
    expect(w?.address).toBe(k.address);
  });

  it('열쇠가 없거나 모양이 틀리면 null', () => {
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '1');
    g.window = {};
    expect(testWalletFromWindow()).toBeNull();
    g.window = { __PPR_TEST_WALLET__: [1, 2, 3] };
    expect(testWalletFromWindow()).toBeNull();
    g.window = { __PPR_TEST_WALLET__: Array.from({ length: 64 }, () => 300) };
    expect(testWalletFromWindow()).toBeNull();
  });

  it('시험용 지갑은 받은 거래에 제 서명만 채우고 글 서명은 64바이트다', async () => {
    const k = await testKey(5);
    const w = testWalletFromBytes(k.bytes);
    const rpc = { getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: addr(77) as unknown as string, lastValidBlockHeight: 99n } }) }) };
    const built = await buildRegisterAssetTxV2({ rpc: rpc as never, addresses: ADDRS }, {
      holder: w.address, assetType: 1, idHash: new Uint8Array(32).fill(1),
    });
    const signed = await w.signTransaction(built.transaction);
    expect(signed.messageBytes).toEqual(built.transaction.messageBytes);
    expect(signed.signatures[w.address]).toBeTruthy();
    expect(signed.signatures[ADDRS.feePayer]).toBeNull();
    expect((await w.signMessage(new TextEncoder().encode('hi'))).length).toBe(64);
  });
});

describe('connectOwnWallet: "이미 지갑이 있어요"(2판 M3)', () => {
  const g = globalThis as unknown as { window?: { __PPR_TEST_WALLET__?: unknown } };
  afterEach(() => {
    vi.unstubAllEnvs();
    delete g.window;
  });
  it('시험용 지갑 조건이 꺼져 있으면 Phantom 연결 그대로(window 열쇠를 보지 않음)', async () => {
    const k = await testKey(6);
    g.window = { __PPR_TEST_WALLET__: Array.from(k.bytes) };
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '');
    const phantom = { kind: 'phantom' as const, address: addr(40) } as never;
    const connect = vi.fn(async () => phantom);
    expect(await connectOwnWallet(connect)).toBe(phantom);
    expect(connect).toHaveBeenCalledTimes(1);
  });
  it('조건이 켜져 있고 window에 열쇠가 있으면 그 시험용 지갑(Phantom을 부르지 않음)', async () => {
    const k = await testKey(7);
    g.window = { __PPR_TEST_WALLET__: Array.from(k.bytes) };
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '1');
    const connect = vi.fn(async () => { throw new Error('Phantom을 부름'); });
    const w = await connectOwnWallet(connect);
    expect(w.kind).toBe('test');
    expect(w.address).toBe(k.address);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('withTestSignHook: 시험용 지갑 조건에서만 서명 거절·늦춤(2판 M1·M3)', () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    delete g.window;
  });
  const port = () => ({ kind: 'browser' as const, address: addr(41), signMessage: vi.fn(), signTransaction: vi.fn(async (tx: unknown) => tx) }) as never;

  it('조건이 꺼져 있으면 받은 열쇠 그대로(window 값을 보지 않음)', () => {
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '');
    const p = port();
    expect(withTestSignHook(p)).toBe(p);
  });
  it('__PPR_TEST_SIGN_REJECT__만큼 거절하고 그 뒤에는 서명', async () => {
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '1');
    g.window = { __PPR_TEST_SIGN_REJECT__: 1 };
    const w = withTestSignHook(port());
    await expect(w.signTransaction({} as never)).rejects.toBeInstanceOf(WalletRejectedError);
    await expect(w.signTransaction({ ok: 1 } as never)).resolves.toEqual({ ok: 1 });
  });
  it('__PPR_TEST_SIGN_DELAY_MS__만큼 기다린 뒤 서명(사람이 지갑 창에서 허락하는 시간을 흉내, 2판 M3)', async () => {
    vi.stubEnv('NEXT_PUBLIC_TEST_WALLET', '1');
    vi.useFakeTimers();
    g.window = { __PPR_TEST_SIGN_DELAY_MS__: 500 };
    const p = port() as unknown as { signTransaction: ReturnType<typeof vi.fn> };
    const w = withTestSignHook(p as never);
    let done = false;
    const pending = w.signTransaction({ ok: 2 } as never).then((x) => { done = true; return x; });
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    expect(p.signTransaction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: 2 });
  });
});

describe('connectPhantom: wallet-standard 지갑 고르기(P3-03)', () => {
  type Feature = Record<string, unknown>;
  const account = (a: Address) => ({ address: a, publicKey: getAddressEncoder().encode(a), chains: ['solana:devnet'], features: [] });

  it('solana:signTransaction을 가진 지갑을 고르고, 체인 이름은 solana:devnet으로 요청한다', async () => {
    const k = await testKey(6);
    const inner = testWalletFromBytes(k.bytes);
    const chains: string[] = [];
    const noSign = { name: 'Other', version: '1.0.0', chains: ['solana:devnet'], accounts: [], features: { 'standard:connect': {} } as Feature, icon: 'data:,' };
    const phantom = {
      name: 'Phantom', version: '1.0.0', chains: ['solana:devnet'], icon: 'data:,', accounts: [],
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account(k.address)] }) },
        'solana:signTransaction': {
          version: '1.0.0', supportedTransactionVersions: [0],
          signTransaction: async (...inputs: { transaction: Uint8Array; chain?: string }[]) => Promise.all(inputs.map(async (i) => {
            chains.push(i.chain ?? '');
            const signed = await inner.signTransaction(getTransactionDecoder().decode(i.transaction));
            return { signedTransaction: new Uint8Array(getTransactionEncoder().encode(signed)) };
          })),
        },
        'solana:signMessage': {
          version: '1.0.0',
          signMessage: async (...inputs: { message: Uint8Array }[]) => Promise.all(inputs.map(async (i) => ({ signedMessage: i.message, signature: await inner.signMessage(i.message) }))),
        },
      } as Feature,
    };
    const w = await connectPhantom({ cluster: 'localnet', wallets: [noSign, phantom] as never });
    expect(w.kind).toBe('phantom');
    expect(w.address).toBe(k.address);
    const rpc = { getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: addr(77) as unknown as string, lastValidBlockHeight: 99n } }) }) };
    const built = await buildRegisterAssetTxV2({ rpc: rpc as never, addresses: ADDRS }, {
      holder: w.address, assetType: 1, idHash: new Uint8Array(32).fill(1),
    });
    const signed = await w.signTransaction(built.transaction);
    expect(signed.signatures[k.address]).toBeTruthy();
    expect(chains).toEqual(['solana:devnet']);
    expect((await w.signMessage(new Uint8Array([1, 2]))).length).toBe(64);
  });

  it('맞는 지갑이 없으면 WalletNotFoundError', async () => {
    await expect(connectPhantom({ cluster: 'devnet', wallets: [] })).rejects.toBeInstanceOf(WalletNotFoundError);
  });
});

describe('역할에 맞는 메뉴(menuFor)', () => {
  // 2판 M3: 받은 연락 요청(/holder/requests)·보낸 연락 요청(/viewer/requests)은 이메일 계정 화면으로 옮겨(D-M2-2·5) 지갑 메뉴에서 뺌(D-M3-2)
  const r = (x: Partial<Roles>): Roles => ({ admin: false, holder: false, revokedHolder: false, ...x });
  const hrefs = (roles: Roles | null) => menuFor(roles).map((m) => m.href);

  it('연결 안 함은 자산 찾기만', () => {
    expect(hrefs(null)).toEqual(['/']);
  });
  it('보는 사람(역할 없음, 연결함)도 자산 찾기만(보낸 연락 요청은 증권사 계정의 내 소싱)', () => {
    expect(hrefs(r({}))).toEqual(['/']);
  });
  it('보유자는 자산 등록, 문서 올리기를 더함(받은 연락 요청은 이메일 계정 메뉴)', () => {
    expect(hrefs(r({ holder: true }))).toEqual(['/', '/holder/assets', '/holder/upload']);
  });
  it('운영자는 보유자 등록 관리를 더함', () => {
    expect(hrefs(r({ admin: true }))).toEqual(['/', '/admin/holders']);
    expect(hrefs(r({ admin: true, holder: true }))).toEqual(['/', '/holder/assets', '/holder/upload', '/admin/holders']);
  });
  it('해지된 보유자는 보유자 메뉴가 없다', () => {
    expect(hrefs(r({ revokedHolder: true }))).toEqual(['/']);
  });
  it('이름표는 menu-search, menu-holder-*, menu-admin-holders. 옛 연락 요청 칸은 없음', () => {
    const all = menuFor(r({ admin: true, holder: true })).map(menuTestId);
    expect(all).toEqual(['menu-search', 'menu-holder-assets', 'menu-holder-upload', 'menu-admin-holders']);
  });
});

// 2판 M1: 역할은 2판 설정(config2.admin)과 IssuerV2(["issuer2", 지갑])에서 읽음. 기대 결과는 1판 시험 그대로
describe('체인에서 역할 읽기(rolesOf, P3-06)', () => {
  const ADMIN = addr(3);
  const configData = new Uint8Array(getConfigV2Encoder().encode({ admin: ADMIN, pendingAdmin: addr(0), credential: addr(1), schema: addr(20) }));
  let CONFIG: Address;
  beforeAll(async () => { CONFIG = await config2Pda(ADDRS.program); });
  const issuerPda = (h: Address, p: Address) => issuer2Pda(h, p);
  const issuerData = (signer: Address, revokedAt: bigint) => new Uint8Array(getIssuerV2Encoder().encode({
    signer, kind: 6, nameHash: new Uint8Array(32).fill(1), registeredAt: 10n, revokedAt, revokeReason: revokedAt > 0n ? 1 : 0, reserved: new Uint8Array(64),
  }));
  type Acct = { owner: Address; data: Uint8Array };
  const fakeRpc = (accounts: Record<string, Acct>) => ({
    getAccountInfo: (address: Address) => ({
      send: async () => {
        const a = accounts[address];
        return { value: a ? { owner: a.owner, data: [b64(a.data), 'base64'] as const } : null };
      },
    }),
  });

  it('config.admin과 같으면 admin', async () => {
    const roles = await rolesOf(fakeRpc({ [CONFIG]: { owner: ADDRS.program, data: configData } }) as never, ADDRS, ADMIN);
    expect(roles).toEqual({ admin: true, holder: false, revokedHolder: false });
  });

  it('등록부 소유이고 revokedAt == 0인 Issuer가 있으면 holder', async () => {
    const h = addr(40);
    const issuer = await issuerPda(h, ADDRS.program);
    const roles = await rolesOf(fakeRpc({
      [CONFIG]: { owner: ADDRS.program, data: configData },
      [issuer]: { owner: ADDRS.program, data: issuerData(h, 0n) },
    }) as never, ADDRS, h);
    expect(roles).toEqual({ admin: false, holder: true, revokedHolder: false });
  });

  it('revokedAt > 0이면 holder가 아니고 revokedHolder', async () => {
    const h = addr(41);
    const issuer = await issuerPda(h, ADDRS.program);
    const roles = await rolesOf(fakeRpc({
      [CONFIG]: { owner: ADDRS.program, data: configData },
      [issuer]: { owner: ADDRS.program, data: issuerData(h, 1_700_000_000n) },
    }) as never, ADDRS, h);
    expect(roles).toEqual({ admin: false, holder: false, revokedHolder: true });
  });

  it('시스템 소유 계정(돈만 보낸 주소), 짧은 자료, 다른 구분값은 holder가 아니다(D-54와 같은 판단)', async () => {
    const h = addr(42);
    const issuer = await issuerPda(h, ADDRS.program);
    const base = { [CONFIG]: { owner: ADDRS.program, data: configData } };
    const none = { admin: false, holder: false, revokedHolder: false };
    expect(await rolesOf(fakeRpc({ ...base, [issuer]: { owner: SYSTEM, data: new Uint8Array(0) } }) as never, ADDRS, h)).toEqual(none);
    expect(await rolesOf(fakeRpc({ ...base, [issuer]: { owner: SYSTEM, data: issuerData(h, 0n) } }) as never, ADDRS, h)).toEqual(none);
    expect(await rolesOf(fakeRpc({ ...base, [issuer]: { owner: ADDRS.program, data: issuerData(h, 0n).slice(0, 100) } }) as never, ADDRS, h)).toEqual(none);
    const wrong = issuerData(h, 0n);
    wrong[0] = (wrong[0]! + 1) % 256;
    expect(await rolesOf(fakeRpc({ ...base, [issuer]: { owner: ADDRS.program, data: wrong } }) as never, ADDRS, h)).toEqual(none);
    expect(await rolesOf(fakeRpc(base) as never, ADDRS, h)).toEqual(none);
  });
});
