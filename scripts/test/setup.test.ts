import { describe, it, expect } from 'vitest';
import { address } from '@solana/kit';
import { assertLocalnet, clusterOf, assertCredentialSigners, assertConfigMatches, toAddresses } from '../lib/setup';

const A = address('SysvarC1ock11111111111111111111111111111111');
const B = address('SysvarRent111111111111111111111111111111111');
const C = address('Stake11111111111111111111111111111111111111');

const DEV = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAIN = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const KEYED = 'https://devnet.helius-rpc.com/v1/PATHKEY?api-key=SECRET123';

describe('clusterOf', () => {
  const never = async () => { throw new Error('네트워크를 부르면 안 됨'); };
  it('로컬 주소는 묻지 않고 localnet', async () => {
    expect(await clusterOf('http://127.0.0.1:8899', { getGenesisHash: never })).toBe('localnet');
    expect(await clusterOf('http://localhost:8899', { getGenesisHash: never })).toBe('localnet');
  });
  it('개발망의 첫 블록 해시면 어떤 호스트든(개인 주소 포함) devnet', async () => {
    expect(await clusterOf('https://api.devnet.solana.com', { getGenesisHash: async () => DEV })).toBe('devnet');
    expect(await clusterOf(KEYED, { getGenesisHash: async () => DEV })).toBe('devnet');
  });
  it('다른 체인은 오류이고, 오류 글에 API 키·경로가 없음', async () => {
    const err = await clusterOf(KEYED, { getGenesisHash: async () => MAIN }).then(() => new Error('통과하면 안 됨'), (e: Error) => e);
    expect(err.message).toMatch(/개발망/);
    expect(err.message).not.toMatch(/SECRET123|PATHKEY|api-key/);
    expect(err.message).toContain('devnet.helius-rpc.com');
  });
  it('물을 수 없을 때의 오류 글에도 API 키가 없음', async () => {
    const err = await clusterOf(KEYED, { getGenesisHash: async () => { throw new Error(`fetch failed (${KEYED})`); } }).then(() => new Error('통과하면 안 됨'), (e: Error) => e);
    expect(err.message).not.toMatch(/SECRET123|PATHKEY|api-key/);
  });
  it('읽을 수 없는 주소는 오류', async () => {
    await expect(clusterOf('not a url', { getGenesisHash: never })).rejects.toThrow();
  });
});

describe('assertCredentialSigners(2판: 권한자는 등록부 authority PDA)', () => {
  it('권한자가 authority PDA이고 [attester]이면 통과', () => {
    expect(() => assertCredentialSigners({ authority: A, authorizedSigners: [B] }, A, B)).not.toThrow();
  });
  it('권한자가 authority PDA가 아니면(관리 열쇠 등) 오류', () => {
    expect(() => assertCredentialSigners({ authority: C, authorizedSigners: [B] }, A, B)).toThrow(/권한자/);
  });
  it('서명자 목록이 [attester]가 아니면 오류(빈 것, 더 많은 것, 다른 것)', () => {
    expect(() => assertCredentialSigners({ authority: A, authorizedSigners: [] }, A, B)).toThrow(/서명자/);
    expect(() => assertCredentialSigners({ authority: A, authorizedSigners: [B, C] }, A, B)).toThrow(/서명자/);
    expect(() => assertCredentialSigners({ authority: A, authorizedSigners: [C] }, A, B)).toThrow(/서명자/);
  });
});

describe('assertConfigMatches(2판)', () => {
  it('같으면 통과', () => {
    expect(() => assertConfigMatches({ admin: A, credential: B, schema: C }, { admin: A, credential: B, schema: C })).not.toThrow();
  });
  it('admin·credential·schema 중 하나라도 다르면 오류', () => {
    expect(() => assertConfigMatches({ admin: C, credential: B, schema: C }, { admin: A, credential: B, schema: C })).toThrow(/admin/);
    expect(() => assertConfigMatches({ admin: A, credential: C, schema: C }, { admin: A, credential: B, schema: C })).toThrow(/credential/);
    expect(() => assertConfigMatches({ admin: A, credential: B, schema: A }, { admin: A, credential: B, schema: C })).toThrow(/schema/);
  });
});

import { assertSchemaMatches } from '../lib/setup';
import { SCHEMA_FIELD_NAMES_V2, SCHEMA_LAYOUT_V2 } from '@ppr/core';
describe('assertSchemaMatches(2판 양식)', () => {
  it('다른 layout이면 오류(1판 layout도)', () => {
    expect(() => assertSchemaMatches('n', A, { layout: [1, 2], fieldNames: '' as any, isPaused: false })).toThrow(/layout/);
    expect(() => assertSchemaMatches('n', A, { layout: [4, 4, 0, 2, 0, 4, 4, 0], fieldNames: '' as any, isPaused: false })).toThrow(/layout/);
  });
  it('멈춘 양식이면 오류', () => {
    expect(() => assertSchemaMatches('n', A, { layout: SCHEMA_LAYOUT_V2, fieldNames: '' as any, isPaused: true })).toThrow(/멈춤/);
  });
  it('fieldNames를 읽을 수 없거나 다르면 오류', () => {
    expect(() => assertSchemaMatches('n', A, { layout: SCHEMA_LAYOUT_V2, fieldNames: '' as any, isPaused: false })).toThrow(/fieldNames/);
    void SCHEMA_FIELD_NAMES_V2;
  });
});

describe('assertLocalnet', () => {
  it('시험용 체인만 통과, 개발망과 모르는 주소는 오류', () => {
    expect(() => assertLocalnet('http://127.0.0.1:8899')).not.toThrow();
    expect(() => assertLocalnet('https://api.devnet.solana.com')).toThrow(/localnet/);
    expect(() => assertLocalnet('https://example.com')).toThrow();
    expect(() => { try { assertLocalnet(KEYED); } catch (e) { expect((e as Error).message).not.toMatch(/SECRET123|api-key/); throw e; } }).toThrow();
  });
});

import { programDataPda } from '@ppr/registry-client';
describe('programDataPda', () => {
  it('업그레이드 가능 로더의 ProgramData 주소: SAS 프로그램의 것은 스냅샷의 HqaxR5hg…Q73v', async () => {
    expect(await programDataPda(address('22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG'))).toBe('HqaxR5hg8yYyuM5QPiWMhSAvXGWwfDBbvthvYpqMQ73v');
  });
});

describe('addresses.<cluster>.json의 모양(P2 최종 검토, D-51)', () => {
  it('2판: feePayer(수수료 지갑 공개키)와 authority·schema 하나를 담음. 칸 순서 고정, 그 밖의 값은 담지 않음', () => {
    const r = { program: A, authority: A, attester: B, credential: C, schema: A, config: B, extra: 1 } as unknown as Parameters<typeof toAddresses>[1];
    const out = toAddresses('localnet', r, C);
    expect(Object.keys(out)).toEqual(['cluster', 'program', 'authority', 'attester', 'credential', 'schema', 'config', 'feePayer']);
    expect(out.feePayer).toBe(C);
    expect(out.cluster).toBe('localnet');
  });
});
