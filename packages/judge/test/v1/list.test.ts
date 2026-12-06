import { describe, it, expect } from 'vitest';
import { getBase58Decoder } from '@solana/kit';
import { ASSET_DISCRIMINATOR } from '@ppr/registry-client/v1';
import { ASSET_TYPE_OFFSET, ID_HASH_OFFSET, assetListFilters } from '../../src/v1';

// API-02 자산 목록의 걸러 읽기 조건(크기, 구분값, 종류, 식별값 지문). 중계 서버와 화면(서버가 꺼졌을 때)이 같이 씀(Task 5 리뷰 1)
const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
const memcmp = (offset: number, bytes: Uint8Array) => ({ memcmp: { offset: BigInt(offset), bytes: b58(bytes), encoding: 'base58' } });

describe('자산 목록 걸러 읽기 조건(assetListFilters)', () => {
  it('asset_type 자리는 40, id_hash 자리는 41(생성된 코덱에서 구함)', () => {
    expect(ASSET_TYPE_OFFSET).toBe(40);
    expect(ID_HASH_OFFSET).toBe(41);
  });

  it('거름 없음: 크기 226과 Asset 구분값', () => {
    expect(assetListFilters({})).toEqual([{ dataSize: 226n }, memcmp(0, ASSET_DISCRIMINATOR)]);
  });

  it('종류와 식별값 지문: 자리 40에 종류 1바이트, 자리 41에 지문 32바이트', () => {
    const hex = '0a'.repeat(32);
    expect(assetListFilters({ assetType: 7, idHash: hex })).toEqual([
      { dataSize: 226n }, memcmp(0, ASSET_DISCRIMINATOR), memcmp(40, Uint8Array.of(7)), memcmp(41, new Uint8Array(32).fill(10)),
    ]);
  });

  it('종류가 0~255 정수가 아니거나 지문이 소문자 16진수 64자가 아니면 던진다', () => {
    expect(() => assetListFilters({ assetType: 256 })).toThrow(RangeError);
    expect(() => assetListFilters({ assetType: 1.5 })).toThrow(RangeError);
    expect(() => assetListFilters({ idHash: 'AA'.repeat(32) })).toThrow(RangeError);
    expect(() => assetListFilters({ idHash: 'ab' })).toThrow(RangeError);
  });
});
