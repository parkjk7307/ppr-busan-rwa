/**
 * SCR-04 자산 등록·SCR-07 보유자 등록 관리의 계산과 보내기(P3 Task 7, W6-5·W6-7).
 * - (2판 M1: 약속 검사·시연용 바로 넣기·약속 변경은 2판에서 없어져 그 시험을 지움. 자산 등록은 2판 register_asset)
 * - listIssuers: 걸러 읽기 조건(크기 + 구분값)
 * - 자산 등록 보내기: BLOCKHASH_EXPIRED 뒤 다시 누르면 새 거래(새 블록해시, PF-14)
 * - 보유자 등록: 관리 열쇠가 직접 보내고 이름을 넣음. 이름 넣기가 실패해도 등록은 됨
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressEncoder,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
  type Blockhash,
  type Transaction,
} from '@solana/kit';
import { idHash, nameHash, toHex } from '@ppr/core';
import { ISSUER_DISCRIMINATOR, getIssuerEncoder, issuerPda } from '@ppr/registry-client/v1';
import { asset2Pda, getAssetV2Encoder } from '@ppr/registry-client';
import { inspectTx } from '@ppr/relay/relay';
import { listIssuers } from '../lib/chain';
import { ApiError, LoginCancelledError, RelayClient } from '../lib/api';
import { COPY } from '../lib/copy';
import { testWalletFromBytes } from '../lib/test-wallet';
import { needsNewTransaction, type TxStage } from '../lib/tx';
import type { WalletPort } from '../lib/wallet';
import {
  IssuerExistsError,
  findExistingAsset,
  idHashHexOf,
  nameSaveErrorText,
  parseHolderInput,
  submitRegisterAsset,
  submitRegisterIssuerV2,
} from '../lib/register';
import { PROGRAM, addr, assetAcct, fakeAddresses, fakeRpc, type Acct } from './fake-chain';

const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

describe('idHashHexOf: 브라우저가 계산하는 식별값 지문(@ppr/core idHash)', () => {
  it('idHash의 소문자 16진수 64자', () => {
    expect(idHashHexOf(1, 'MOCK-E2E-1')).toBe(toHex(idHash(1, 'MOCK-E2E-1')));
    expect(idHashHexOf(1, 'mock e2e 1')).toBe(idHashHexOf(1, 'MOCK-E2E-1'));
  });
  it('비었거나 공백·붙임표뿐이면 null', () => {
    expect(idHashHexOf(1, '')).toBeNull();
    expect(idHashHexOf(1, ' - ')).toBeNull();
  });
});

describe('parseHolderInput: SCR-07 등록 입력', () => {
  it('주소 형식이 틀리면 badPubkey, 이름이 비었거나 50자를 넘으면 badName', () => {
    expect(parseHolderInput('not-an-address', '모의 보유자')).toEqual({ error: 'badPubkey' });
    expect(parseHolderInput(addr(8), '  ')).toEqual({ error: 'badName' });
    expect(parseHolderInput(addr(8), '가'.repeat(51))).toEqual({ error: 'badName' });
  });
  it('맞으면 주소와 앞뒤 공백을 뺀 이름', () => {
    expect(parseHolderInput(` ${addr(8)} `, ' 모의 보유자 ')).toEqual({ signer: addr(8), name: '모의 보유자' });
  });
});

function issuerAcct(address: Address, o: { signer: Address; name: string; registeredAt: number; revokedAt?: number; revokeReason?: number }): Acct {
  return {
    address, owner: PROGRAM,
    data: new Uint8Array(getIssuerEncoder().encode({
      signer: o.signer, kind: 6, nameHash: nameHash(o.name), registeredAt: BigInt(o.registeredAt),
      revokedAt: BigInt(o.revokedAt ?? 0), revokeReason: o.revokeReason ?? 0, reserved: new Uint8Array(64),
    })),
  };
}

describe('listIssuers: 보유자 목록(SCR-07)', () => {
  it('걸러 읽기 조건: 크기 154, Issuer 구분값. 줄은 등록 시각 순', async () => {
    const a = await fakeAddresses();
    const { rpc, gpa } = fakeRpc([
      issuerAcct(addr(51), { signer: addr(61), name: '가', registeredAt: 2000 }),
      issuerAcct(addr(52), { signer: addr(62), name: '나', registeredAt: 1000, revokedAt: 1500, revokeReason: 2 }),
      assetAcct(addr(53), { registeredAt: 900 }),
    ]);
    const rows = await listIssuers(rpc, a);
    expect(gpa).toHaveLength(1);
    expect(gpa[0]!.program).toBe(a.program);
    expect(gpa[0]!.config.commitment).toBe('confirmed');
    expect(gpa[0]!.config.filters).toEqual([
      { dataSize: 154n },
      { memcmp: { offset: 0n, bytes: b58(ISSUER_DISCRIMINATOR), encoding: 'base58' } },
    ]);
    expect(rows).toEqual([
      { signer: addr(62), nameHash: toHex(nameHash('나')), registeredAt: 1000, revokedAt: 1500, revokeReason: 2 },
      { signer: addr(61), nameHash: toHex(nameHash('가')), registeredAt: 2000, revokedAt: 0, revokeReason: 0 },
    ]);
  });
});

describe('findExistingAsset: 같은 식별값을 이미 등록했는가(서명 전에 막음, 2판 M1)', () => {
  it('asset2Pda(보유자, 지문)에 등록부의 2판 자산 계정이 있으면 그 주소, 없으면 null', async () => {
    const a = await fakeAddresses();
    const me = addr(73);
    const hash = new Uint8Array(32).fill(6);
    const at = await asset2Pda(me, hash, a.program);
    const data = new Uint8Array(getAssetV2Encoder().encode({ holder: me, assetType: 1, idHash: hash, registeredAt: 1n }));
    const { rpc } = fakeRpc([{ address: at, owner: PROGRAM, data }]);
    expect(await findExistingAsset(rpc, a, me, hash)).toBe(at);
    expect(await findExistingAsset(rpc, a, me, new Uint8Array(32).fill(7))).toBeNull();
  });
});

// ---- 보내기 ----

/** 부를 때마다 다른 블록해시 */
function blockhashRpc() {
  let n = 0;
  return {
    rpc: {
      getLatestBlockhash: () => ({
        send: async () => {
          n++;
          return { value: { blockhash: addr(150 + n) as unknown as Blockhash, lastValidBlockHeight: 2_000n + BigInt(n) } };
        },
      }),
    },
    calls: () => n,
  };
}

async function wallet(seedByte: number): Promise<WalletPort> {
  const seed = new Uint8Array(32).fill(seedByte);
  const s = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const bytes = new Uint8Array(64);
  bytes.set(seed, 0);
  bytes.set(bytesOf(s.address), 32);
  return testWalletFromBytes(bytes);
}

function fakeRelay(answers: { status: number; body: unknown }[]) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ans = answers.shift() ?? { status: 500, body: { code: 'INTERNAL' } };
    return new Response(JSON.stringify(ans.body), { status: ans.status, headers: { 'content-type': 'application/json' } });
  });
  return { fetchImpl, calls };
}

describe('submitRegisterAsset: SCR-04 등록 단추(PF-14)', () => {
  it('BLOCKHASH_EXPIRED 뒤 다시 누르면 새 블록해시로 거래를 새로 만든다. 자산 주소는 같다', async () => {
    const a = await fakeAddresses();
    const holder = await wallet(31);
    const { rpc, calls } = blockhashRpc();
    const { fetchImpl, calls: sent } = fakeRelay([
      { status: 422, body: { code: 'BLOCKHASH_EXPIRED', message: 'x' } },
      { status: 200, body: { signature: 'SIG-A' } },
    ]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    const p = { assetType: 1, rawId: 'MOCK-UNIT-1' };
    const stages: [TxStage, string | undefined][] = [];
    const onStage = (s: TxStage, text?: string) => stages.push([s, text]);

    const first = await submitRegisterAsset({ rpc, addresses: a }, client, holder, p, onStage).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ApiError);
    expect(needsNewTransaction(first)).toBe(true);
    expect(stages.at(-1)).toEqual(['failed', COPY.errors.BLOCKHASH_EXPIRED]);

    const second = await submitRegisterAsset({ rpc, addresses: a }, client, holder, p, onStage);
    expect(second.signature).toBe('SIG-A');
    expect(calls()).toBe(2);
    const relayed = sent.filter((c) => c.url.endsWith('/api/relay')).map((c) => (c.body as { tx: string }).tx);
    expect(relayed).toHaveLength(2);
    const [r1, r2] = relayed.map((tx) => inspectTx(tx, a.feePayer, { registry: a.program }));
    if (!r1!.ok || !r2!.ok) throw new Error('inspect');
    const life = (t: Transaction) => getCompiledTransactionMessageDecoder().decode(t.messageBytes).lifetimeToken;
    expect(life(r1!.transaction)).not.toBe(life(r2!.transaction));
    expect(r1!.assets).toEqual(r2!.assets);
    expect(second.asset).toBe(await asset2Pda(holder.address, idHash(1, 'MOCK-UNIT-1'), a.program));
    expect(stages.map((s) => s[0])).toEqual(['awaitingSignature', 'sent', 'failed', 'awaitingSignature', 'sent', 'confirmed']);
  });

  it('서버로 가는 본문에 실제 식별값이 없다(지문만 거래 안에)', async () => {
    const a = await fakeAddresses();
    const holder = await wallet(32);
    const { rpc } = blockhashRpc();
    const { fetchImpl, calls: sent } = fakeRelay([{ status: 200, body: { signature: 'S' } }]);
    const client = new RelayClient('http://relay.test', () => holder, fetchImpl as typeof fetch);
    await submitRegisterAsset({ rpc, addresses: a }, client, holder, { assetType: 1, rawId: 'SECRET-SERIAL-77' }, () => {});
    const all = JSON.stringify(sent);
    expect(all).not.toContain('SECRET');
    const wire = Buffer.from((sent[0]!.body as { tx: string }).tx, 'base64');
    expect(wire.toString('latin1')).not.toContain('SECRETSERIAL77');
  });
});

describe('nameSaveErrorText: SCR-07 이름 저장이 실패한 이유별 글(P3 사람 확인 24번, D-118)', () => {
  it('로그인 서명을 닫았으면 nameSaveCancelled, 그 밖은 nameSaveFailed', () => {
    expect(nameSaveErrorText(new LoginCancelledError())).toBe(COPY.scr07.nameSaveCancelled);
    expect(nameSaveErrorText(new ApiError('CHAIN_UNAVAILABLE', 503))).toBe(COPY.scr07.nameSaveFailed);
    expect(nameSaveErrorText(new Error('x'))).toBe(COPY.scr07.nameSaveFailed);
  });
  it('submitRegisterIssuerV2는 이름 저장 실패의 원인을 nameError로 돌려줌(로그인 취소도). 1판 submitRegisterIssuer는 지움(최종 검토 Minor 10)', async () => {
    const a = await fakeAddresses();
    const admin = await wallet(35);
    const { rpc } = (() => {
      const { rpc: bh } = blockhashRpc();
      return { rpc: { ...bh, getAccountInfo: () => ({ send: async () => ({ value: null }) }), sendTransaction: () => ({ send: async () => 'sig' }),
        getSignatureStatuses: () => ({ send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }) }), getBlockHeight: () => ({ send: async () => 1n }) } };
    })();
    const client = { putIssuerName: async () => { throw new LoginCancelledError(); } } as unknown as RelayClient;
    const r = await submitRegisterIssuerV2({ rpc, addresses: a }, client, admin, { signer: addr(93), name: '모의 보유자', salt: 'ab'.repeat(32) }, () => {});
    expect(r.nameSaved).toBe(false);
    expect(nameSaveErrorText(r.nameError)).toBe(COPY.scr07.nameSaveCancelled);
  });
});
