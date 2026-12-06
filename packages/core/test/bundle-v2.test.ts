/**
 * 2판 증빙 꾸러미(2판 M1): 자료 모양이 문서 모델(문서 종류·순번·정정 순번)이라 판 2로 따로 둠. 1판 꾸러미(판 1)는 그대로 읽힘.
 * 꾸러미는 보유자의 기기에만 저장되고 서버로 가지 않음. 대조(받은 꾸러미·공개 대조)는 M2가 이 꼴을 읽음.
 */
import { describe, it, expect } from 'vitest';
import { BundleError, buildBundle, buildBundleV2, mergeBundlesV2, parseBundle, parseBundleV2, type BundleEntryMetaV2 } from '../src';

const meta = (o: Partial<BundleEntryMetaV2> = {}): BundleEntryMetaV2 => ({
  asset: '11111111111111111111111111111112', docType: 3, seq: 0, correction: 0, signer: '11111111111111111111111111111113',
  nonce: 'a'.repeat(64), salt: 'b'.repeat(64), fileName: '보험증권.pdf', fileSize: 3, docHash: 'c'.repeat(64), period: '2026-11', ...o,
});

describe('2판 증빙 꾸러미', () => {
  it('만들고 읽으면 그대로(판 2), 원본은 고유 번호 자리에', () => {
    const b = buildBundleV2([{ meta: meta(), bytes: new Uint8Array([1, 2, 3]) }]);
    const { manifest, files } = parseBundleV2(b);
    expect(manifest).toEqual({ format: 'ppr-bundle', version: 2, entries: [meta()] });
    expect(files.get('a'.repeat(64))).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('기간 표시는 없어도 됨(빈 글), 모양이 틀린 건은 받지 않음', () => {
    expect(parseBundleV2(buildBundleV2([{ meta: meta({ period: '' }), bytes: new Uint8Array([1]) }])).manifest.entries[0]!.period).toBe('');
    expect(() => parseBundleV2(buildBundleV2([{ meta: meta({ docType: 70000 }), bytes: new Uint8Array([1]) }]))).toThrow(BundleError);
  });
  it('판이 다르면 version 오류(1판 꾸러미를 2판으로, 2판을 1판으로 읽지 않음)', () => {
    const v2 = buildBundleV2([{ meta: meta(), bytes: new Uint8Array([1]) }]);
    expect(() => parseBundle(v2)).toThrow(expect.objectContaining({ reason: 'version' }));
    const v1 = buildBundle([{ meta: { asset: meta().asset, item: 1, commitmentVersion: 0, period: 0, amendSeq: 0, signer: meta().signer, nonce: 'd'.repeat(64), salt: 'b'.repeat(64), fileName: 'a', fileSize: 1, docHash: 'c'.repeat(64) }, bytes: new Uint8Array([1]) }]);
    expect(() => parseBundleV2(v1)).toThrow(expect.objectContaining({ reason: 'version' }));
  });
  it('여러 꾸러미 합치기(2판 M2, 보유자가 전달함에 여러 문서를 한 번에): 차례대로 모으고, 같은 고유 번호는 앞의 것 하나만', () => {
    const a = buildBundleV2([{ meta: meta({ nonce: '1'.repeat(64), fileName: 'a.pdf' }), bytes: new Uint8Array([1]) }]);
    const b = buildBundleV2([{ meta: meta({ nonce: '2'.repeat(64), fileName: 'b.pdf', seq: 1 }), bytes: new Uint8Array([2]) }]);
    const again = buildBundleV2([{ meta: meta({ nonce: '1'.repeat(64), fileName: 'a-다시.pdf' }), bytes: new Uint8Array([9]) }]);
    const { manifest, files } = parseBundleV2(mergeBundlesV2([a, b, again]));
    expect(manifest.entries.map((e) => e.fileName)).toEqual(['a.pdf', 'b.pdf']);
    expect(files.get('1'.repeat(64))).toEqual(new Uint8Array([1]));
  });
  it('합치기에 못 읽는 꾸러미가 섞이면 BundleError(1판 꾸러미는 version)', () => {
    const v1 = buildBundle([{ meta: { asset: meta().asset, item: 1, commitmentVersion: 0, period: 0, amendSeq: 0, signer: meta().signer, nonce: 'd'.repeat(64), salt: 'b'.repeat(64), fileName: 'a', fileSize: 1, docHash: 'c'.repeat(64) }, bytes: new Uint8Array([1]) }]);
    expect(() => mergeBundlesV2([v1])).toThrow(expect.objectContaining({ reason: 'version' }));
    expect(() => mergeBundlesV2([new Uint8Array([1, 2, 3])])).toThrow(BundleError);
  });
});
