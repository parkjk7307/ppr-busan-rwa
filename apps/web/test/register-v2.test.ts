/**
 * 가입 검토 승인 → 보유자 등록을 2판 register_issuer로(2판 M0 판정, ADR-0007, 설계서 5.7·6.1절).
 * - 거래: 관리 열쇠 지갑이 납부자이자 유일한 서명자, 체인에 직접 보냄. config = config2, issuer = issuer2(signer),
 *   name_hash = issuerNameHash(소금, 회사명). 소금·회사명은 서버가 승인 응답으로 준 값(issuers.salt 하나)
 * - 확정 뒤 API-09에 {pubkey, name, salt}를 넣음(서버가 체인 지문과 맞춰 봄). 이름 넣기가 실패해도 등록은 된 것
 * - 이미 같은 소금·이름으로 등록된 지갑은 거래 없이 이름만, 다른 지문이거나 해지됐으면 IssuerExistsError
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createKeyPairSignerFromPrivateKeyBytes, getAddressDecoder, getAddressEncoder, getBase64Encoder, getCompiledTransactionMessageDecoder,
  getTransactionDecoder, type Address, type Blockhash,
} from '@solana/kit';
import { fromHex, issuerNameHash, toHex } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS, config2Pda, getIssuerV2Encoder, getRegisterIssuerInstructionDataDecoder, getRevokeIssuerInstructionDataDecoder, issuer2Pda,
} from '@ppr/registry-client';
import { RelayClient } from '../lib/api';
import { parseAddresses } from '../lib/config';
import { testWalletFromBytes } from '../lib/test-wallet';
import { buildRegisterIssuerV2Tx, buildRevokeIssuerV2Tx, type TxStage } from '../lib/tx';
import { IssuerExistsError, submitRegisterIssuerV2 } from '../lib/register';
import type { WalletPort } from '../lib/wallet';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const SALT_HEX = toHex(new Uint8Array(32).map((_, i) => (i * 13 + 5) & 0xff));
const COMPANY = '모의 증류소 A사';

async function addresses() {
  return parseAddresses({
    cluster: 'localnet', program: PROGRAM, authority: addr(8), attester: addr(2), credential: addr(1), schema: addr(11),
    config: await config2Pda(PROGRAM), feePayer: addr(5),
  });
}

async function wallet(seedByte: number): Promise<WalletPort> {
  const seed = new Uint8Array(32).fill(seedByte);
  const s = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const bytes = new Uint8Array(64);
  bytes.set(seed, 0);
  bytes.set(bytesOf(s.address), 32);
  return testWalletFromBytes(bytes);
}

function chainRpc(accounts: Map<string, { owner: Address; data: Uint8Array }> = new Map()) {
  let n = 0;
  const sent: string[] = [];
  const rpc = {
    getLatestBlockhash: () => ({ send: async () => { n++; return { value: { blockhash: addr(150 + n) as unknown as Blockhash, lastValidBlockHeight: 2_000n } }; } }),
    getAccountInfo: (a: Address) => ({
      send: async () => {
        const x = accounts.get(a);
        return { context: { slot: 1n }, value: x ? { owner: x.owner, executable: false, lamports: 1n, space: BigInt(x.data.length), data: [Buffer.from(x.data).toString('base64'), 'base64'] as const } : null };
      },
    }),
    sendTransaction: (w: string) => ({ send: async () => { sent.push(w); return 'sig'; } }),
    getSignatureStatuses: () => ({ send: async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }) }),
    getBlockHeight: () => ({ send: async () => 1n }),
  };
  return { rpc, sent };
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

function issuerV2(signer: Address, nameHash: Uint8Array, revokedAt = 0n) {
  return { owner: PROGRAM, data: new Uint8Array(getIssuerV2Encoder().encode({ signer, kind: 6, nameHash, registeredAt: 1n, revokedAt, revokeReason: revokedAt ? 1 : 0, reserved: new Uint8Array(64) })) };
}

describe('buildRegisterIssuerV2Tx', () => {
  it('납부자·유일한 서명자는 admin, 명령은 2판 register_issuer(config2, issuer2), name_hash = issuerNameHash(소금, 회사명)', async () => {
    const a = await addresses();
    const admin = addr(3);
    const signer = addr(44);
    const { rpc } = chainRpc();
    const nameHash = issuerNameHash(fromHex(SALT_HEX), COMPANY);
    const built = await buildRegisterIssuerV2Tx({ rpc, addresses: a }, { admin, signer, nameHash });
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(admin);
    expect(msg.header.numSignerAccounts).toBe(1);
    const ix = msg.instructions.at(-1)!;
    expect(msg.staticAccounts[ix.programAddressIndex]).toBe(PROGRAM);
    const data = getRegisterIssuerInstructionDataDecoder().decode(ix.data!);
    expect(data.signer).toBe(signer);
    expect(new Uint8Array(data.nameHash)).toEqual(nameHash);
    const keys = (ix.accountIndices ?? []).map((i) => msg.staticAccounts[i]);
    expect(keys).toContain(await config2Pda(PROGRAM));
    expect(keys).toContain(await issuer2Pda(signer, PROGRAM));
  });
});

describe('buildRevokeIssuerV2Tx(SCR-07 2판 M2)', () => {
  it('납부자·유일한 서명자는 admin, 명령은 2판 revoke_issuer(config2, issuer2), 사유가 들어감', async () => {
    const a = await addresses();
    const admin = addr(3);
    const signer = addr(44);
    const { rpc } = chainRpc();
    const built = await buildRevokeIssuerV2Tx({ rpc, addresses: a }, { admin, signer, reason: 3 });
    const msg = getCompiledTransactionMessageDecoder().decode(built.transaction.messageBytes);
    expect(msg.staticAccounts[0]).toBe(admin);
    expect(msg.header.numSignerAccounts).toBe(1);
    const ix = msg.instructions.at(-1)!;
    expect(msg.staticAccounts[ix.programAddressIndex]).toBe(PROGRAM);
    expect(getRevokeIssuerInstructionDataDecoder().decode(ix.data!).reason).toBe(3);
    const keys = (ix.accountIndices ?? []).map((i) => msg.staticAccounts[i]);
    expect(keys).toContain(await config2Pda(PROGRAM));
    expect(keys).toContain(await issuer2Pda(signer, PROGRAM));
  });
});

describe('submitRegisterIssuerV2: 승인 응답의 {signer, salt}와 회사명으로 등록', () => {
  it('없으면 보내고, 확정 뒤 API-09에 {pubkey, name, salt}를 넣음', async () => {
    const a = await addresses();
    const admin = await wallet(41);
    const { rpc, sent } = chainRpc();
    const { fetchImpl, calls } = fakeRelay([{ status: 200, body: { pubkey: addr(91), name: COMPANY, salt: SALT_HEX } }]);
    const client = new RelayClient('http://relay.test', () => admin, fetchImpl as typeof fetch);
    (client as unknown as { tokens: Map<string, string> }).tokens.set(admin.address, 'TOK');
    const stages: TxStage[] = [];
    const r = await submitRegisterIssuerV2({ rpc, addresses: a }, client, admin, { signer: addr(91), name: COMPANY, salt: SALT_HEX }, (s) => stages.push(s));
    expect(sent).toHaveLength(1);
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(sent[0]!));
    expect(Object.keys(tx.signatures)).toEqual([admin.address]);
    expect(stages).toEqual(['awaitingSignature', 'sent', 'confirmed']);
    expect(r).toEqual({ signature: expect.any(String), nameSaved: true });
    expect(calls.map((c) => c.url)).toEqual(['http://relay.test/api/issuers']);
    expect(calls[0]!.body).toEqual({ pubkey: addr(91), name: COMPANY, salt: SALT_HEX });
  });

  it('같은 소금·이름으로 이미 등록됐으면 거래 없이 이름만, 다른 지문이거나 해지됐으면 IssuerExistsError(거래 없음)', async () => {
    const a = await addresses();
    const admin = await wallet(42);
    const signer = addr(92);
    const pda = await issuer2Pda(signer, PROGRAM);
    const right = issuerNameHash(fromHex(SALT_HEX), COMPANY);
    for (const [acct, ok] of [
      [issuerV2(signer, right), true],
      [issuerV2(signer, issuerNameHash(fromHex(SALT_HEX), '다른 회사')), false],
      [issuerV2(signer, right, 5n), false],
    ] as const) {
      const { rpc, sent } = chainRpc(new Map([[pda, acct]]));
      const { fetchImpl } = fakeRelay([{ status: 200, body: {} }]);
      const client = new RelayClient('http://relay.test', () => admin, fetchImpl as typeof fetch);
      (client as unknown as { tokens: Map<string, string> }).tokens.set(admin.address, 'TOK');
      const run = submitRegisterIssuerV2({ rpc, addresses: a }, client, admin, { signer, name: COMPANY, salt: SALT_HEX }, () => {});
      if (ok) expect(await run).toEqual({ signature: null, nameSaved: true });
      else await expect(run).rejects.toBeInstanceOf(IssuerExistsError);
      expect(sent).toHaveLength(0);
    }
  });

  it('소금이 16진수 64자가 아니면 거래를 만들지 않고 RangeError', async () => {
    const a = await addresses();
    const admin = await wallet(43);
    const { rpc, sent } = chainRpc();
    const client = new RelayClient('http://relay.test', () => admin, fakeRelay([]).fetchImpl as typeof fetch);
    await expect(submitRegisterIssuerV2({ rpc, addresses: a }, client, admin, { signer: addr(93), name: COMPANY, salt: 'zz' }, () => {})).rejects.toBeInstanceOf(RangeError);
    expect(sent).toHaveLength(0);
  });
});
