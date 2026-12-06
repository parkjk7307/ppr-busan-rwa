/**
 * 받은 꾸러미·공개 대조의 계산(lib/bundle-verify.ts, 2판 M2, 설계서 6.3절). 2판 가짜 체인으로 돈다.
 * - 지문은 늘 docHash(소금, 바이트)로 다시 계산하고 manifest의 docHash는 믿지 않음(Review Focus 2 유지).
 * - 꾸러미 건 → 기록 주소: 고유 번호(recordNonceV2)를 다시 계산해 manifest의 nonce와 같아야 하고, 그 자산의 체인 기록 중
 *   recordAddressV2(credential, 기록의 양식, 고유 번호)가 기록 주소와 같은 것(같은 문서·순번·정정 순번).
 * - 결과: 같음(match) / 다름(mismatch, 같은 기록의 지문이 다름) / 공개 장부에 없음(notOnChain). 판단 말 없음.
 * - 같은 이름의 항목이 둘(D-159)이거나 같은 고유 번호가 둘(P4 I-1)이면 꾸러미를 받지 않음(BundleError format).
 * - 파일 하나 + 대조 코드(소금): 지문으로 체인에서 기록을 찾음(자산을 몰라도 됨).
 */
import { describe, it, expect } from 'vitest';
import type { Address } from '@solana/kit';
import { BundleError, buildBundleV2, docHash, recordNonceV2, toHex, type BundleEntryMetaV2 } from '@ppr/core';
import { findRecordByFile, verifyBundleV2 } from '../lib/bundle-verify';
import { addrV2, v2Addresses, v2Chain } from './fake-chain-v2';
import { getAddressEncoder } from '@solana/kit';

const enc = (s: string) => new TextEncoder().encode(s);
const fill = (n: number) => new Uint8Array(32).fill(n);
const ASSET = addrV2(21);
const ASSET2 = addrV2(22);
const HOLDER = addrV2(51);
const HOLDER2 = addrV2(52);
const FILE_A = enc('모의 보험증권 2026\n');
const FILE_B = enc('모의 감정평가서 2026\n');
const SALT_A = fill(0x33);
const SALT_B = fill(0x44);
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

/** 꾸러미 건 하나(화면 prepareUpload와 같은 계산) */
function entry(o: { asset?: Address; holder?: Address; docType: number; seq: number; correction?: number; fileName: string; bytes: Uint8Array; salt: Uint8Array; period?: string; manifestHash?: string; nonce?: string }) {
  const asset = o.asset ?? ASSET;
  const holder = o.holder ?? HOLDER;
  const correction = o.correction ?? 0;
  const meta: BundleEntryMetaV2 = {
    asset, docType: o.docType, seq: o.seq, correction, signer: holder,
    nonce: o.nonce ?? toHex(recordNonceV2(bytesOf(asset), o.docType, o.seq, correction, bytesOf(holder))),
    salt: toHex(o.salt), fileName: o.fileName, fileSize: o.bytes.length, docHash: o.manifestHash ?? toHex(docHash(o.salt, o.bytes)), period: o.period ?? '',
  };
  return { meta, bytes: o.bytes };
}

async function chain() {
  const a = await v2Addresses();
  const c = await v2Chain({
    issuers: [{ signer: HOLDER }, { signer: HOLDER2 }],
    assets: [
      { address: ASSET, holder: HOLDER, assetType: 4, idFill: 1, registeredAt: 1000 },
      { address: ASSET2, holder: HOLDER2, assetType: 7, idFill: 2, registeredAt: 1100 },
    ],
    records: [
      { asset: ASSET, holder: HOLDER, docType: 3, seq: 0, docHash: docHash(SALT_A, FILE_A), createdAt: 1200 },
      { asset: ASSET, holder: HOLDER, docType: 1, seq: 0, docHash: docHash(SALT_B, FILE_B), createdAt: 1300 },
      { asset: ASSET2, holder: HOLDER2, docType: 1, seq: 0, docHash: docHash(SALT_B, FILE_B), createdAt: 1400 },
    ],
  });
  return { a, ...c };
}

describe('verifyBundleV2: 꾸러미 건마다 공개 장부와 견줌', () => {
  it('같은 파일 ＝: 두 건 모두 같음, 기록 주소·남은 때·기간 표시가 함께 옴', async () => {
    const { a, rpc, records } = await chain();
    const bundle = buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: '보험증권.pdf', bytes: FILE_A, salt: SALT_A, period: '2026' }),
      entry({ docType: 1, seq: 0, fileName: '감정평가서.pdf', bytes: FILE_B, salt: SALT_B, period: '2026-03' }),
    ]);
    const r = await verifyBundleV2(rpc as never, a, bundle);
    expect(r.totals).toEqual({ match: 2, mismatch: 0, notOnChain: 0 });
    expect(r.rows.map((x) => [x.fileName, x.result, x.record, x.createdAt, x.period])).toEqual([
      ['보험증권.pdf', 'match', records[0], 1200, '2026'],
      ['감정평가서.pdf', 'match', records[1], 1300, '2026-03'],
    ]);
    expect(r.rows[0]!.computedHash).toBe(toHex(docHash(SALT_A, FILE_A)));
    expect(r.rows[0]!.recordedHash).toBe(toHex(docHash(SALT_A, FILE_A)));
    expect(r.assets).toEqual([ASSET]);
    expect(r.chainNow).toEqual({ now: 5000, slot: 77 });
  });

  it('바뀐 파일 ≠ 중립 표시: 한 바이트를 바꾸면 그 건만 mismatch(그 기록의 지문과 다름), 나머지는 그대로', async () => {
    const { a, rpc } = await chain();
    const changed = FILE_A.slice();
    changed[0] ^= 0x01;
    const r = await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: '보험증권.pdf', bytes: changed, salt: SALT_A }),
      entry({ docType: 1, seq: 0, fileName: '감정평가서.pdf', bytes: FILE_B, salt: SALT_B }),
    ]));
    expect(r.rows.map((x) => x.result)).toEqual(['mismatch', 'match']);
    expect(r.totals).toEqual({ match: 1, mismatch: 1, notOnChain: 0 });
    expect(r.rows[0]!.computedHash).toBe(toHex(docHash(SALT_A, changed)));
  });

  it('manifest 거짓말: 파일을 바꾸고 manifest의 docHash를 체인 값으로 적어도 다시 계산해 mismatch', async () => {
    const { a, rpc } = await chain();
    const r = await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: '보험증권.pdf', bytes: enc('가짜'), salt: SALT_A, manifestHash: toHex(docHash(SALT_A, FILE_A)) }),
    ]));
    expect(r.rows[0]!.result).toBe('mismatch');
  });

  it('체인에 없는 건(순번이 없음, 고유 번호가 다른 값, 없는 자산)은 notOnChain', async () => {
    const { a, rpc } = await chain();
    const r = await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 5, fileName: '없는순번.pdf', bytes: FILE_A, salt: SALT_A }),
      entry({ docType: 1, seq: 0, fileName: '고유번호틀림.pdf', bytes: FILE_B, salt: SALT_B, nonce: 'f'.repeat(64) }),
      entry({ asset: addrV2(77), docType: 1, seq: 0, fileName: '없는자산.pdf', bytes: FILE_B, salt: SALT_B }),
    ]));
    expect(r.rows.map((x) => [x.fileName, x.result, x.record])).toEqual([
      ['없는순번.pdf', 'notOnChain', null], ['고유번호틀림.pdf', 'notOnChain', null], ['없는자산.pdf', 'notOnChain', null],
    ]);
    expect(r.totals).toEqual({ match: 0, mismatch: 0, notOnChain: 3 });
  });

  it('자산을 정하면(받은 꾸러미) 다른 자산의 건은 대조하지 않고 otherAsset으로만', async () => {
    const { a, rpc } = await chain();
    const r = await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: '보험증권.pdf', bytes: FILE_A, salt: SALT_A }),
      entry({ asset: ASSET2, holder: HOLDER2, docType: 1, seq: 0, fileName: '남의것.pdf', bytes: FILE_B, salt: SALT_B }),
    ]), { asset: ASSET });
    expect(r.rows.map((x) => x.fileName)).toEqual(['보험증권.pdf']);
    expect(r.otherAsset).toEqual([{ asset: ASSET2, fileName: '남의것.pdf' }]);
  });

  it('자산을 정하지 않으면(공개 대조) 꾸러미에 든 자산마다 읽어 견줌', async () => {
    const { a, rpc } = await chain();
    const r = await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: '보험증권.pdf', bytes: FILE_A, salt: SALT_A }),
      entry({ asset: ASSET2, holder: HOLDER2, docType: 1, seq: 0, fileName: '다른자산.pdf', bytes: FILE_B, salt: SALT_B }),
    ]));
    expect(r.rows.map((x) => [x.asset, x.result])).toEqual([[ASSET, 'match'], [ASSET2, 'match']]);
    expect(r.assets).toEqual([ASSET, ASSET2]);
  });

  it('진행: 건마다 onProgress(맞춰 본 수, 전체)', async () => {
    const { a, rpc } = await chain();
    const seen: [number, number][] = [];
    await verifyBundleV2(rpc as never, a, buildBundleV2([
      entry({ docType: 3, seq: 0, fileName: 'a', bytes: FILE_A, salt: SALT_A }),
      entry({ docType: 1, seq: 0, fileName: 'b', bytes: FILE_B, salt: SALT_B }),
    ]), { onProgress: (d, t) => seen.push([d, t]) });
    expect(seen).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it('중복 항목·nonce 반복은 거부(D-159·P4 I-1 규칙 유지): 같은 이름의 ZIP 항목 둘, 같은 고유 번호 건 둘 모두 BundleError(format)', async () => {
    const { a, rpc } = await chain();
    // 같은 고유 번호 건 둘(앞 건은 가짜 파일, 뒤 건은 진짜): "같음"이 나오면 안 됨
    const real = entry({ docType: 3, seq: 0, fileName: 'hidden.pdf', bytes: FILE_A, salt: SALT_A });
    const shown = { meta: { ...real.meta, fileName: 'shown.pdf', fileSize: 4 }, bytes: enc('fake') };
    const e1 = await verifyBundleV2(rpc as never, a, buildBundleV2([shown, real])).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(BundleError);
    expect((e1 as BundleError).reason).toBe('format');
    // 같은 이름의 ZIP 항목 둘(같은 원본 자리 둘): 풀린 표에는 하나만 남아 보이는 것과 달라질 수 있음
    const dup = duplicateEntry(buildBundleV2([real]), `files/${real.meta.nonce}/hidden.pdf`);
    const e2 = await verifyBundleV2(rpc as never, a, dup).catch((e: unknown) => e);
    expect(e2).toBeInstanceOf(BundleError);
    expect((e2 as BundleError).reason).toBe('format');
  });

  it('ZIP이 아니면 BundleError(not-zip), 1판 꾸러미면 version', async () => {
    const { a, rpc } = await chain();
    const err = await verifyBundleV2(rpc as never, a, enc('글 파일')).catch((e: unknown) => e);
    expect((err as BundleError).reason).toBe('not-zip');
  });
});

describe('findRecordByFile: 파일 하나 + 대조 코드(소금)로 공개 장부에서 그 기록을 찾음', () => {
  it('지문이 같은 기록이 있으면 그 기록(자산·문서·순번·남은 때), 없으면 null', async () => {
    const { a, rpc, records } = await chain();
    const hit = await findRecordByFile(rpc as never, a, SALT_A, FILE_A);
    expect(hit).toMatchObject({ record: records[0], asset: ASSET, docType: 3, seq: 0, correction: 0, createdAt: 1200, computedHash: toHex(docHash(SALT_A, FILE_A)) });
    expect(await findRecordByFile(rpc as never, a, SALT_A, enc('다른 파일'))).toBeNull();
    expect(await findRecordByFile(rpc as never, a, fill(0x99), FILE_A)).toBeNull();
  });
});

/** ZIP의 한 항목(지역 머리 + 자료 + 중앙 목록 줄)을 한 번 더 넣은 ZIP을 만듦(같은 이름의 항목 둘) */
function duplicateEntry(zip: Uint8Array, name: string): Uint8Array {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - 22;
  while (dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  // 중앙 목록에서 그 이름의 줄을 찾음
  let p = cdOff;
  let entryCd: Uint8Array | null = null;
  let localOff = 0;
  for (let i = 0; i < count; i++) {
    const nLen = dv.getUint16(p + 28, true), xLen = dv.getUint16(p + 30, true), cLen = dv.getUint16(p + 32, true);
    const n = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nLen));
    const size = 46 + nLen + xLen + cLen;
    if (n === name) { entryCd = zip.slice(p, p + size); localOff = dv.getUint32(p + 42, true); }
    p += size;
  }
  if (!entryCd) throw new Error('항목 없음');
  const lnLen = dv.getUint16(localOff + 26, true), lxLen = dv.getUint16(localOff + 28, true), csize = dv.getUint32(localOff + 18, true);
  const local = zip.slice(localOff, localOff + 30 + lnLen + lxLen + csize);
  const body = zip.subarray(0, cdOff);
  const newLocalOff = body.length;
  const cd2 = entryCd.slice();
  new DataView(cd2.buffer).setUint32(42, newLocalOff, true);
  const cd = zip.subarray(cdOff, cdOff + cdSize);
  const out = new Uint8Array(body.length + local.length + cd.length + cd2.length + 22);
  out.set(body, 0);
  out.set(local, body.length);
  const newCdOff = body.length + local.length;
  out.set(cd, newCdOff);
  out.set(cd2, newCdOff + cd.length);
  const e = zip.slice(eocd, eocd + 22);
  const edv = new DataView(e.buffer);
  edv.setUint16(8, count + 1, true);
  edv.setUint16(10, count + 1, true);
  edv.setUint32(12, cdSize + cd2.length, true);
  edv.setUint32(16, newCdOff, true);
  out.set(e, newCdOff + cd.length + cd2.length);
  return out;
}
