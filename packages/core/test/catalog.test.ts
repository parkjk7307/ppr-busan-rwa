import { describe, it, expect } from 'vitest';
import { ASSET_CATEGORY, DOC_TYPE, CUSTOM_DOC_TYPE_MIN, requiredDocs, isCustomDocType } from '../src';

describe('catalog: 자산 종류·문서 종류', () => {
  it('자산 종류는 1~10, 문서 종류는 1~15, 코드와 키 중복 없음', () => {
    expect(ASSET_CATEGORY.map((c) => c.code)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(DOC_TYPE.map((d) => d.code)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    for (const list of [ASSET_CATEGORY, DOC_TYPE]) {
      expect(new Set(list.map((x) => x.code)).size).toBe(list.length);
      expect(new Set(list.map((x) => x.key)).size).toBe(list.length);
      for (const x of list) expect(x.label.length).toBeGreaterThan(0);
    }
  });
  it('requiredDocs: 모든 종류에 1개 이상, 모두 DOC_TYPE에 있고 겹치지 않음', () => {
    const codes = new Set(DOC_TYPE.map((d) => d.code));
    for (const c of ASSET_CATEGORY) {
      const docs = requiredDocs(c.code);
      expect(docs.length).toBeGreaterThanOrEqual(1);
      expect(new Set(docs).size).toBe(docs.length);
      for (const d of docs) expect(codes.has(d)).toBe(true);
    }
  });
  it('requiredDocs: 모르는 종류는 던짐', () => {
    expect(() => requiredDocs(0)).toThrow();
    expect(() => requiredDocs(11)).toThrow();
  });
  it('직접 입력 문서 경계', () => {
    expect(CUSTOM_DOC_TYPE_MIN).toBe(0x8000);
    expect(isCustomDocType(0x7fff)).toBe(false);
    expect(isCustomDocType(0x8000)).toBe(true);
    expect(isCustomDocType(0xffff)).toBe(true);
    expect(isCustomDocType(0x10000)).toBe(false);
  });
});
