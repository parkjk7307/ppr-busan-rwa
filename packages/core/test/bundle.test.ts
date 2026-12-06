import { describe, it, expect } from 'vitest';
import { zipSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import {
  buildBundle, parseBundle, mergeBundles, bundleFileName, BundleError,
  docHash, recordNonce, newSalt, toHex, type BundleEntryMeta,
} from '../src';

const ASSET = 'EhZLerfNeMqj4f6D47i28ajabeaunsgYU9MfDUcYTkey';

function make(item: number, period: number, fileName: string, content: string) {
  const bytes = new TextEncoder().encode(content);
  const salt = newSalt();
  const assetBytes = new Uint8Array(32).fill(7);
  const signer = new Uint8Array(32).fill(9);
  const meta: BundleEntryMeta = {
    asset: ASSET, item, commitmentVersion: 1, period, amendSeq: 0, signer: ASSET,
    nonce: toHex(recordNonce(assetBytes, item, 1, period, 0, signer)),
    salt: toHex(salt), fileName, fileSize: bytes.length, docHash: toHex(docHash(salt, bytes)),
  };
  return { meta, bytes };
}

const reasonOf = (fn: () => unknown) => {
  try { fn(); } catch (e) { return e instanceof BundleError ? e.reason : 'other'; }
  return 'none';
};
const enc = (o: unknown) => strToU8(JSON.stringify(o));

describe('증빙 묶음(TC-REC-07 계산 부분)', () => {
  it('두 건으로 만들어 풀면 건과 원본 바이트·소금이 그대로 나온다', () => {
    const a = make(1, 12, 'a.csv', 'one'), b = make(2, 12, 'b.pdf', 'two two');
    const out = parseBundle(buildBundle([a, b]));
    expect(out.manifest).toEqual({ format: 'ppr-bundle', version: 1, entries: [a.meta, b.meta] });
    expect(out.files.get(a.meta.nonce)).toEqual(a.bytes);
    expect(out.files.get(b.meta.nonce)).toEqual(b.bytes);
    expect(out.manifest.entries[0]!.salt).toBe(a.meta.salt);
  });

  it('원본 자리는 files/<nonce>/<fileName>, manifest.json이 맨 위', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const bytes = buildBundle([a]);
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.indexOf('manifest.json')).toBeLessThan(text.indexOf('files/'));
    expect(text).toContain(`files/${a.meta.nonce}/a.csv`);
  });

  it('fileName의 /와 \\는 _로 바뀐다', () => {
    const a = make(1, 12, 'a/b\\c.csv', 'x');
    const bytes = buildBundle([a]);
    expect(new TextDecoder('latin1').decode(bytes)).toContain(`files/${a.meta.nonce}/a_b_c.csv`);
    expect(parseBundle(bytes).files.get(a.meta.nonce)).toEqual(a.bytes);
  });

  it('압축하지 않는다: 첫 로컬 머리의 압축 방식(자리 8, 2바이트)이 0', () => {
    const bytes = buildBundle([make(1, 12, 'a.csv', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')]);
    expect(bytes[0]).toBe(0x50); expect(bytes[1]).toBe(0x4b);
    expect(bytes[8]).toBe(0); expect(bytes[9]).toBe(0);
  });

  it('합치기: 한 건짜리 둘은 2건, 같은 nonce는 먼저 온 것만', () => {
    const a = make(1, 12, 'a.csv', 'one'), b = make(2, 12, 'b.csv', 'two');
    const merged = parseBundle(mergeBundles([buildBundle([a]), buildBundle([b])]));
    expect(merged.manifest.entries.map((e) => e.nonce)).toEqual([a.meta.nonce, b.meta.nonce]);
    const dup = { meta: { ...a.meta, fileName: 'other.csv' }, bytes: strToU8('different') };
    const m2 = parseBundle(mergeBundles([buildBundle([a]), buildBundle([dup, b])]));
    expect(m2.manifest.entries).toHaveLength(2);
    expect(m2.manifest.entries[0]!.fileName).toBe('a.csv');
    expect(m2.files.get(a.meta.nonce)).toEqual(a.bytes);
  });

  it('거부: ZIP이 아님', () => {
    expect(reasonOf(() => parseBundle(strToU8('not a zip at all')))).toBe('not-zip');
  });

  it('거부: format 다름, version 2, manifest 없음, 파일 없음', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const zip = (m: unknown) => zipSync({ 'manifest.json': enc(m) }, { level: 0 });
    expect(reasonOf(() => parseBundle(zip({ format: 'x', version: 1, entries: [] })))).toBe('format');
    expect(reasonOf(() => parseBundle(zip({ format: 'ppr-bundle', version: 2, entries: [] })))).toBe('version');
    expect(reasonOf(() => parseBundle(zipSync({ 'a.txt': enc('x') })))).toBe('format');
    expect(reasonOf(() => parseBundle(zip({ format: 'ppr-bundle', version: 1, entries: [a.meta] })))).toBe('missing-file');
  });
});

describe('거부 더하기(리뷰 반영)', () => {
  const zipM = (m: unknown, extra: Record<string, Uint8Array> = {}) =>
    zipSync({ 'manifest.json': enc(m), ...extra }, { level: 0 });
  it('잘린 ZIP은 not-zip', () => {
    const b = buildBundle([make(1, 12, 'a.csv', 'one')]);
    expect(reasonOf(() => parseBundle(b.slice(0, b.length - 30)))).toBe('not-zip');
  });
  it('manifest의 nonce가 ../x 면 format', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const m = { format: 'ppr-bundle', version: 1, entries: [{ ...a.meta, nonce: '../x' }] };
    expect(reasonOf(() => parseBundle(zipM(m)))).toBe('format');
  });
  it('entries가 null이면 format', () => {
    expect(reasonOf(() => parseBundle(zipM({ format: 'ppr-bundle', version: 1, entries: null })))).toBe('format');
  });
  it('meta 칸 모양이 다르면 format', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const bad = (patch: object) => reasonOf(() => parseBundle(zipM(
      { format: 'ppr-bundle', version: 1, entries: [{ ...a.meta, ...patch }] },
      { [`files/${a.meta.nonce}/a.csv`]: a.bytes })));
    expect(bad({})).toBe('none');
    expect(bad({ salt: 'AB' })).toBe('format');
    expect(bad({ docHash: a.meta.docHash.toUpperCase() })).toBe('format');
    expect(bad({ asset: 'not base58!' })).toBe('format');
    expect(bad({ signer: 5 })).toBe('format');
    expect(bad({ item: -1 })).toBe('format');
    expect(bad({ period: 1.5 })).toBe('format');
    expect(bad({ fileSize: '3' })).toBe('format');
  });
  it('한 묶음 안에 같은 nonce가 두 번 있으면 format(최종 검토 I-1, D-77 (3)을 바꿈: 이름·소금과 바이트가 다른 건에서 오지 않게)', () => {
    const a = make(1, 12, 'a.csv', 'one');
    // 같은 이름 둘
    expect(reasonOf(() => parseBundle(buildBundle([a, { meta: a.meta, bytes: strToU8('second') }])))).toBe('format');
    // 이름이 다른 둘(앞 건의 이름 옆에 뒤 건의 바이트가 오던 모양)
    const shown = { meta: { ...a.meta, fileName: 'shown.txt' }, bytes: strToU8('fake') };
    const hidden = { meta: { ...a.meta, fileName: 'hidden.txt' }, bytes: a.bytes };
    expect(reasonOf(() => parseBundle(buildBundle([shown, hidden])))).toBe('format');
    // 한 번씩이면 그대로 풂
    expect(reasonOf(() => parseBundle(buildBundle([a, make(1, 13, 'b.csv', 'two')])))).toBe('none');
  });
  it('합치기는 묶음마다 따로 풀므로 두 묶음에 같은 nonce가 있어도 먼저 온 것만 남김(I-1 뒤에도)', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const later = { meta: { ...a.meta, fileName: 'later.csv' }, bytes: strToU8('later') };
    const merged = parseBundle(mergeBundles([buildBundle([a]), buildBundle([later])]));
    expect(merged.manifest.entries.map((e) => e.fileName)).toEqual(['a.csv']);
    expect(merged.files.get(a.meta.nonce)).toEqual(a.bytes);
  });
  it('압축 폭탄: 한도를 넘는 원래 크기는 풀지 않고 too-large', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const big = new Uint8Array(3 * 1024 * 1024); // 0으로 찬 3MB가 수 KB로 줄어듦
    const bomb = zipSync({
      'manifest.json': enc({ format: 'ppr-bundle', version: 1, entries: [a.meta] }),
      [`files/${a.meta.nonce}/a.csv`]: big,
    }, { level: 9 });
    expect(bomb.length).toBeLessThan(20_000);
    const small = { maxFileBytes: 1024 * 1024, maxTotalBytes: 10 * 1024 * 1024 };
    expect(reasonOf(() => parseBundle(bomb, small))).toBe('too-large');
    expect(reasonOf(() => parseBundle(bomb, { maxFileBytes: 4 * 1024 * 1024, maxTotalBytes: 1024 * 1024 }))).toBe('too-large');
    expect(reasonOf(() => parseBundle(bomb))).toBe('none');
  });
  it('같은 이름의 zip 항목이 둘이면 format(D-159, I-1의 zip 쪽)', () => {
    const dupZip = (items: [string, Uint8Array][]) => {
      const chunks: Uint8Array[] = [];
      const z = new Zip((err, chunk) => { if (err) throw err; chunks.push(chunk); });
      for (const [name, data] of items) {
        const f = new ZipPassThrough(name);
        z.add(f);
        f.push(data, true);
      }
      z.end();
      const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    };
    const a = make(1, 12, 'a.csv', 'one');
    const manifest = enc({ format: 'ppr-bundle', version: 1, entries: [a.meta] });
    const path = `files/${a.meta.nonce}/a.csv`;
    const ok = dupZip([['manifest.json', manifest], [path, a.bytes]]);
    expect(reasonOf(() => parseBundle(ok))).toBe('none');
    expect(reasonOf(() => parseBundle(dupZip([['manifest.json', manifest], [path, a.bytes], [path, strToU8('other')]])))).toBe('format');
    expect(reasonOf(() => parseBundle(dupZip([['manifest.json', manifest], ['manifest.json', manifest], [path, a.bytes]])))).toBe('format');
    // 범위 밖 이름의 중복은 상관없음
    expect(reasonOf(() => parseBundle(dupZip([['manifest.json', manifest], [path, a.bytes], ['x.bin', a.bytes], ['x.bin', a.bytes]])))).toBe('none');
    // 정상 묶음은 그대로 풀리고 합쳐진다
    const b = make(2, 12, 'b.csv', 'two');
    expect(parseBundle(mergeBundles([buildBundle([a]), buildBundle([b])])).files.size).toBe(2);
  });
  it('files/ 밖의 항목은 풀지 않는다', () => {
    const a = make(1, 12, 'a.csv', 'one');
    const z = zipSync({
      'manifest.json': enc({ format: 'ppr-bundle', version: 1, entries: [a.meta] }),
      [`files/${a.meta.nonce}/a.csv`]: a.bytes,
      'junk.bin': new Uint8Array(3 * 1024 * 1024),
    }, { level: 0 });
    expect(reasonOf(() => parseBundle(z, { maxFileBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 }))).toBe('none');
  });
});

describe('bundleFileName(P3-22, 한국 시각)', () => {
  it('앞 8자와 KST', () => {
    expect(bundleFileName(ASSET, 1796187785)).toBe('ppr-bundle-EhZLerfN-20261202-140305.zip');
  });
});
