import { describe, it, expect } from 'vitest';
import { getAddressDecoder, getBase58Decoder, getBase64Decoder, type Address } from '@solana/kit';
import { getConfigEncoder } from '@ppr/registry-client/v1';
import { listMyAssets, readChainNow, readIssuerV2NameHashes, webRpc } from '../lib/chain';
import { ASSET_V2_DISCRIMINATOR, getAssetLinkEncoder, getAssetV2Encoder, getIssuerV2Encoder, issuer2Pda } from '@ppr/registry-client';
import { addr as fakeAddr, fakeAddresses, fakeRpc as fakeAcctRpc } from './fake-chain';
import type { WebAddresses } from '../lib/config';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const b64 = (b: Uint8Array) => getBase64Decoder().decode(b);
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const SYSVAR = 'Sysvar1111111111111111111111111111111111111' as Address;

// 1판 화면 시험(M1·M2가 옮김): 1판 양식 셋을 schemas 칸에 직접 둠(2판 주소표 파일에는 없는 칸, D-M0-5)
const ADDRS: WebAddresses = {
  cluster: 'localnet', program: addr(7), authority: addr(8), attester: addr(2), credential: addr(1), schema: addr(11),
  schemas: [addr(11), addr(12), addr(13)], config: addr(9), feePayer: addr(5),
};

type Acct = { owner: Address; data: Uint8Array };
/** 가짜 rpc: 주소 → 계정. 부른 주소와 설정을 적어 둠 */
function fakeRpc(accounts: Record<string, Acct>) {
  const calls: { address: string; config: unknown }[] = [];
  const rpc = {
    getAccountInfo: (address: Address, config: { commitment: 'confirmed'; encoding: 'base64' }) => ({
      send: async () => {
        calls.push({ address, config });
        const a = accounts[address];
        return { value: a ? { owner: a.owner, data: [b64(a.data), 'base64'] as const } : null };
      },
    }),
    getProgramAccounts: () => ({ send: async () => [] }),
  };
  return { rpc, calls };
}

function clockBytes(slot: bigint, unixTimestamp: bigint): Uint8Array {
  const b = new Uint8Array(40);
  const v = new DataView(b.buffer);
  v.setBigUint64(0, slot, true);
  v.setBigInt64(8, 1n, true); // epoch_start_timestamp(쓰지 않음)
  v.setBigUint64(16, 7n, true); // epoch
  v.setBigUint64(24, 8n, true); // leader_schedule_epoch
  v.setBigInt64(32, unixTimestamp, true);
  return b;
}

describe('체인 시계 읽기(readChainNow)', () => {
  it('Clock 계정의 slot(0~8)과 unix_timestamp(32~40)를 confirmed로 읽는다', async () => {
    const { rpc, calls } = fakeRpc({ [CLOCK]: { owner: SYSVAR, data: clockBytes(123_456n, 1_796_187_785n) } });
    expect(await readChainNow(rpc)).toEqual({ now: 1_796_187_785, slot: 123_456 });
    expect(calls).toEqual([{ address: CLOCK, config: { commitment: 'confirmed', encoding: 'base64' } }]);
  });

  it('Clock 계정이 없거나 짧으면 던진다', async () => {
    await expect(readChainNow(fakeRpc({}).rpc)).rejects.toThrow(/Clock/);
    await expect(readChainNow(fakeRpc({ [CLOCK]: { owner: SYSVAR, data: new Uint8Array(39) } }).rpc)).rejects.toThrow(/Clock/);
  });
});

describe('브라우저 rpc(webRpc)', () => {
  it('한 번 만든 rpc를 다시 쓴다(429 다시 시도 한 겹)', () => {
    const a = webRpc();
    expect(webRpc()).toBe(a);
    expect(typeof a.getAccountInfo).toBe('function');
    expect(typeof a.getProgramAccounts).toBe('function');
  });
});

describe('listMyAssets: 내 자산(2판 M1)', () => {
  it('걸러 읽기 조건: 크기 81, AssetV2 구분값, 자리 8 = 보유자. 잇기 계정(같은 81바이트)은 구분값으로 빠짐. 등록 시각 순', async () => {
    const a = await fakeAddresses();
    const me = fakeAddr(71);
    const v2 = (holder: Address, idFill: number, registeredAt: number) =>
      new Uint8Array(getAssetV2Encoder().encode({ holder, assetType: 4, idHash: new Uint8Array(32).fill(idFill), registeredAt: BigInt(registeredAt) }));
    const link = new Uint8Array(getAssetLinkEncoder().encode({ oldAsset: fakeAddr(90), newAsset: fakeAddr(91), oldHolderSigned: true, linkedAt: 5n }));
    link.set(new Uint8Array(32).fill(71), 8); // 잇기 계정의 old_asset 자리를 보유자 주소와 같게 둬도
    const { rpc, gpa } = fakeAcctRpc([
      { address: fakeAddr(81), owner: a.program, data: v2(me, 4, 3000) },
      { address: fakeAddr(82), owner: a.program, data: v2(me, 5, 1000) },
      { address: fakeAddr(83), owner: a.program, data: v2(fakeAddr(72), 6, 2000) },
      { address: fakeAddr(84), owner: a.program, data: link },
    ]);
    const rows = await listMyAssets(rpc, a, me);
    expect(gpa[0]!.config.filters).toEqual([
      { dataSize: 81n },
      { memcmp: { offset: 0n, bytes: getBase58Decoder().decode(ASSET_V2_DISCRIMINATOR), encoding: 'base58' } },
      { memcmp: { offset: 8n, bytes: me, encoding: 'base58' } },
    ]);
    expect(rows).toEqual([
      { address: fakeAddr(82), assetType: 4, idHash: '05'.repeat(32), registeredAt: 1000 },
      { address: fakeAddr(81), assetType: 4, idHash: '04'.repeat(32), registeredAt: 3000 },
    ]);
  });
});

describe('readIssuerV2NameHashes: 보유자 여럿의 이름 지문을 한 번에(D-LIVE-36)', () => {
  const issuerBytes = (signer: Address, fill: number, revokedAt = 0n) => new Uint8Array(getIssuerV2Encoder().encode({
    signer, kind: 6, nameHash: new Uint8Array(32).fill(fill), registeredAt: 1n, revokedAt, revokeReason: 0, reserved: new Uint8Array(64),
  }));
  /** 가짜 rpc: getMultipleAccounts만. 부른 주소 묶음을 적어 둠 */
  function multiRpc(accounts: Record<string, Acct>) {
    const calls: string[][] = [];
    const rpc = {
      getMultipleAccounts: (addresses: Address[]) => ({
        send: async () => {
          calls.push([...addresses]);
          return { value: addresses.map((a) => { const x = accounts[a]; return x ? { owner: x.owner, data: [b64(x.data), 'base64'] as const } : null; }) };
        },
      }),
    };
    return { rpc, calls };
  }

  it('보유자가 서른 곳이어도 체인에는 한 번만 묻고, 보유자마다 자기 지문을 돌려줌', async () => {
    const signers = Array.from({ length: 31 }, (_, i) => addr(40 + i));
    const accounts: Record<string, Acct> = {};
    for (const [i, s] of signers.entries()) accounts[await issuer2Pda(s, ADDRS.program)] = { owner: ADDRS.program, data: issuerBytes(s, i + 1) };
    const { rpc, calls } = multiRpc(accounts);
    const got = await readIssuerV2NameHashes(rpc, ADDRS, signers);
    expect(calls.length).toBe(1);
    expect(calls[0]!.length).toBe(31);
    expect([...got.keys()]).toEqual(signers);
    for (const [i, s] of signers.entries()) expect(got.get(s)).toEqual(new Uint8Array(32).fill(i + 1));
  });

  it('없는 계정, 등록부 소유가 아닌 계정, 크기·구분값이 다른 계정은 null', async () => {
    const [none, foreign, short, ok] = [addr(81), addr(82), addr(83), addr(84)];
    const accounts: Record<string, Acct> = {
      [await issuer2Pda(foreign, ADDRS.program)]: { owner: SYSVAR, data: issuerBytes(foreign, 9) },
      [await issuer2Pda(short, ADDRS.program)]: { owner: ADDRS.program, data: issuerBytes(short, 9).slice(0, 80) },
      [await issuer2Pda(ok, ADDRS.program)]: { owner: ADDRS.program, data: issuerBytes(ok, 7) },
    };
    const got = await readIssuerV2NameHashes(multiRpc(accounts).rpc, ADDRS, [none, foreign, short, ok]);
    expect(got.get(none)).toBeNull();
    expect(got.get(foreign)).toBeNull();
    expect(got.get(short)).toBeNull();
    expect(got.get(ok)).toEqual(new Uint8Array(32).fill(7));
  });

  it('백 곳을 넘으면 백 곳씩 나눠 묻고, 보유자가 없으면 묻지 않음', async () => {
    const signers = Array.from({ length: 130 }, (_, i) => getAddressDecoder().decode(new Uint8Array(32).fill(0).map((_, j) => (j === 0 ? 100 : j === 1 ? i : 0))));
    const { rpc, calls } = multiRpc({});
    const got = await readIssuerV2NameHashes(rpc, ADDRS, signers);
    expect(calls.map((c) => c.length)).toEqual([100, 30]);
    expect(got.size).toBe(130);
    const empty = multiRpc({});
    expect((await readIssuerV2NameHashes(empty.rpc, ADDRS, [])).size).toBe(0);
    expect(empty.calls.length).toBe(0);
  });
});
