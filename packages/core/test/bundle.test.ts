// 7-1번 탭 15.5절: 만들어 풀면 원본과 소금이 그대로 나옴. 합치면 건수가 맞고 같은 nonce는 하나.
// 형식이 틀리면 BundleError. (TC-REC-07, TC-VFY-04의 계산 부분)
import { describe, expect, it } from "vitest";
import { getAddressDecoder } from "@solana/kit";
import { strToU8, zipSync, unzipSync } from "fflate";
import {
  buildBundle, parseBundle, mergeBundles, bundleFileName, BundleError,
  docHash, recordNonce, newSalt, toHex, fromHex, EMPTY_HASH,
  type BundleEntryMeta,
} from "../src/index";

const fill = (b: number, n = 32) => new Uint8Array(n).fill(b);
const utf8 = (s: string) => new TextEncoder().encode(s);
const b58 = (bytes: Uint8Array) => getAddressDecoder().decode(bytes) as string;

const ASSET_A = fill(0x11);
const ASSET_B = fill(0x44);
const SIGNER = fill(0x22);

/** 화면(SCR-05 ③)이 하듯 core 함수로 meta를 채운다 (7-1번 탭 15.2절) */
function entry(opts: {
  asset?: Uint8Array; item?: number; version?: number; period: number; correction?: number;
  fileName: string; bytes: Uint8Array; salt?: Uint8Array;
}) {
  const asset = opts.asset ?? ASSET_A;
  const item = opts.item ?? 1;
  const version = opts.version ?? 0;
  const correction = opts.correction ?? 0;
  const salt = opts.salt ?? newSalt();
  const nonce = recordNonce(asset, item, version, opts.period, correction, SIGNER);
  const meta: BundleEntryMeta = {
    asset: b58(asset),
    item,
    commitmentVersion: version,
    period: opts.period,
    amendSeq: correction,
    signer: b58(SIGNER),
    nonce: toHex(nonce),
    salt: toHex(salt),
    fileName: opts.fileName,
    fileSize: opts.bytes.length,
    docHash: toHex(docHash(salt, opts.bytes)),
  };
  return { meta, bytes: opts.bytes };
}

/** manifest.json만 바꿔 넣은 ZIP을 만든다 (형식 오류 시험용) */
function zipWith(manifest: unknown, files: Record<string, Uint8Array> = {}) {
  return zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...files }, { level: 0 });
}

describe("buildBundle → parseBundle (TC-REC-07의 계산 부분)", () => {
  it("만들어 풀면 원본과 소금이 그대로 나옴", () => {
    const file = utf8("PPR-PLAINTEXT-CHECK 가동 로그 2026-11");
    const salt = newSalt();
    const e = entry({ period: 12, fileName: "가동로그-11월.pdf", bytes: file, salt });
    const zip = buildBundle([e]);

    const { manifest, files } = parseBundle(zip);
    expect(manifest.format).toBe("ppr-bundle");
    expect(manifest.version).toBe(1);
    expect(manifest.entries).toEqual([e.meta]);
    expect(manifest.entries[0].salt).toBe(toHex(salt));
    expect(files.get(e.meta.nonce)).toEqual(file);
    // 풀어 낸 소금과 파일로 다시 계산한 해시가 처음 계산한 값과 같음
    expect(toHex(docHash(salt, files.get(e.meta.nonce)!))).toBe(e.meta.docHash);
  });

  it("ZIP 안의 자리: 맨 위 manifest.json, files/<nonce 64자>/<파일 이름>, 압축하지 않음(level 0)", () => {
    const file = utf8("PPR-PLAINTEXT-CHECK");
    const e = entry({ period: 3, fileName: "a.txt", bytes: file });
    const zip = buildBundle([e]);
    const raw = unzipSync(zip);
    expect(Object.keys(raw)).toEqual(["manifest.json", `files/${e.meta.nonce}/a.txt`]);
    expect(e.meta.nonce).toMatch(/^[0-9a-f]{64}$/);
    // 첫 로컬 파일 머리의 압축 방식 칸(8번째 바이트부터 2바이트)이 0 = 담기만 함
    expect(new DataView(zip.buffer, zip.byteOffset).getUint16(8, true)).toBe(0);
    // 압축하지 않았으므로 원본 글자가 ZIP 바이트에 그대로 보임
    expect(toHex(zip)).toContain(toHex(file));
  });

  it("파일 이름의 / 와 \\ 는 _ 로 바뀜", () => {
    const e = entry({ period: 1, fileName: "a/b\\c.pdf", bytes: utf8("x") });
    const zip = buildBundle([e]);
    expect(Object.keys(unzipSync(zip))).toContain(`files/${e.meta.nonce}/a_b_c.pdf`);
    const { manifest, files } = parseBundle(zip);
    expect(manifest.entries[0].fileName).toBe("a_b_c.pdf");
    expect(files.get(e.meta.nonce)).toEqual(utf8("x"));
  });

  it("meta와 원본이 맞지 않으면 만들지 않음 (BundleError)", () => {
    const e = entry({ period: 1, fileName: "a.txt", bytes: utf8("hello") });
    expect(() => buildBundle([{ meta: e.meta, bytes: utf8("hellp") }])).toThrow(BundleError);
    expect(() => buildBundle([{ meta: { ...e.meta, fileSize: 4 }, bytes: e.bytes }])).toThrow(BundleError);
    expect(() => buildBundle([{ meta: { ...e.meta, salt: toHex(fill(0x33)) }, bytes: e.bytes }])).toThrow(BundleError);
    expect(() => buildBundle([{ meta: { ...e.meta, period: 2 }, bytes: e.bytes }])).toThrow(BundleError);
    expect(() => buildBundle([e, e])).toThrow(BundleError);
  });
});

describe("mergeBundles (TC-REC-07의 계산 부분)", () => {
  const e1 = entry({ period: 1, fileName: "1월.pdf", bytes: utf8("one") });
  const e2 = entry({ period: 2, fileName: "2월.pdf", bytes: utf8("two") });
  const b1 = buildBundle([e1]);
  const b2 = buildBundle([e2]);

  it("한 건짜리 묶음 두 개를 합치면 두 건", () => {
    const { manifest, files } = parseBundle(mergeBundles([b1, b2]));
    expect(manifest.entries.map((x) => x.nonce)).toEqual([e1.meta.nonce, e2.meta.nonce]);
    expect(files.get(e1.meta.nonce)).toEqual(utf8("one"));
    expect(files.get(e2.meta.nonce)).toEqual(utf8("two"));
  });

  it("같은 nonce가 둘이면 하나만 남고, 먼저 온 것을 남김", () => {
    const merged = parseBundle(mergeBundles([b1, b2, b1]));
    expect(merged.manifest.entries).toHaveLength(2);

    // 같은 기록(같은 nonce)인데 소금과 파일이 다른 묶음: 먼저 온 쪽이 남음
    const e1b = entry({ period: 1, fileName: "1월-다른.pdf", bytes: utf8("ONE") });
    expect(e1b.meta.nonce).toBe(e1.meta.nonce);
    const first = parseBundle(mergeBundles([b1, buildBundle([e1b])]));
    expect(first.manifest.entries).toEqual([e1.meta]);
    expect(first.files.get(e1.meta.nonce)).toEqual(utf8("one"));
    const firstB = parseBundle(mergeBundles([buildBundle([e1b]), b1]));
    expect(firstB.manifest.entries).toEqual([e1b.meta]);
  });

  it("합친 묶음을 다시 합쳐도 건수가 맞음", () => {
    const e3 = entry({ period: 3, fileName: "3월.pdf", bytes: utf8("three") });
    const m = mergeBundles([mergeBundles([b1, b2]), buildBundle([e3]), b2]);
    expect(parseBundle(m).manifest.entries.map((x) => x.period)).toEqual([1, 2, 3]);
  });

  it("읽을 수 없는 파일이 섞이면 합치지 않고, 몇 번째 파일인지 알림", () => {
    try {
      mergeBundles([b1, utf8("묶음 아님"), b2]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BundleError);
      expect((err as BundleError).index).toBe(1);
    }
  });

  it("원본이 바뀐 묶음(meta와 원본이 맞지 않음)이 섞여도 합치지 않고, 몇 번째인지 알림", () => {
    const tampered = zipWith(
      { format: "ppr-bundle", version: 1, entries: [e2.meta] },
      { [`files/${e2.meta.nonce}/2월.pdf`]: utf8("TWO") },
    );
    try {
      mergeBundles([b1, tampered]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BundleError);
      expect((err as BundleError).index).toBe(1);
    }
  });
});

describe("parseBundle의 형식 검사 (BundleError)", () => {
  const good = entry({ period: 1, fileName: "a.txt", bytes: utf8("a") });
  const goodManifest = { format: "ppr-bundle", version: 1, entries: [good.meta] };
  const goodFiles = { [`files/${good.meta.nonce}/a.txt`]: utf8("a") };

  it("올바른 손 ZIP은 읽힘 (아래 시험의 대조군)", () => {
    expect(parseBundle(zipWith(goodManifest, goodFiles)).manifest.entries).toHaveLength(1);
  });

  it("ZIP이 아님", () => {
    expect(() => parseBundle(utf8("hello"))).toThrow(BundleError);
    expect(() => parseBundle(new Uint8Array(0))).toThrow(BundleError);
  });

  it("manifest.json이 없거나 JSON이 아님", () => {
    expect(() => parseBundle(zipSync({ "a.txt": utf8("a") }))).toThrow(BundleError);
    expect(() => parseBundle(zipSync({ "manifest.json": utf8("{not json") }))).toThrow(BundleError);
  });

  it("format이 ppr-bundle이 아님", () => {
    expect(() => parseBundle(zipWith({ ...goodManifest, format: "other" }, goodFiles))).toThrow(BundleError);
  });

  it("version이 1이 아님", () => {
    expect(() => parseBundle(zipWith({ ...goodManifest, version: 2 }, goodFiles))).toThrow(BundleError);
  });

  it("entries의 건에 해당하는 파일이 없음", () => {
    expect(() => parseBundle(zipWith(goodManifest, {}))).toThrow(BundleError);
  });

  it("entries의 칸 모양이 틀림", () => {
    expect(() => parseBundle(zipWith({ ...goodManifest, entries: "x" }, goodFiles))).toThrow(BundleError);
    expect(() => parseBundle(zipWith(
      { ...goodManifest, entries: [{ ...good.meta, salt: "zz" }] }, goodFiles))).toThrow(BundleError);
    expect(() => parseBundle(zipWith(
      { ...goodManifest, entries: [{ ...good.meta, period: "1" }] }, goodFiles))).toThrow(BundleError);
  });

  it("같은 nonce가 한 묶음에 둘", () => {
    expect(() => parseBundle(zipWith(
      { ...goodManifest, entries: [good.meta, good.meta] }, goodFiles))).toThrow(BundleError);
  });

  it("원본이 바뀐 묶음은 형식 오류가 아님 (대조에서 불일치로 드러나야 함)", () => {
    const tampered = zipWith(goodManifest, { [`files/${good.meta.nonce}/a.txt`]: utf8("b") });
    const { files } = parseBundle(tampered);
    expect(files.get(good.meta.nonce)).toEqual(utf8("b"));
  });
});

describe("TC-VFY-04의 계산 부분: 묶음 하나로 기록 전체를 대조할 재료", () => {
  // 체인의 기록 세 건(원본 있음 둘, 원본 없음 하나)을 흉내 낸다. 판정은 화면(W15)의 일이고,
  // 여기서는 parseBundle과 docHash만으로 네 가지 결과를 가를 수 있는지 본다.
  const r1 = entry({ period: 1, fileName: "1.pdf", bytes: utf8("원본 1") });
  const r2 = entry({ period: 2, fileName: "2.pdf", bytes: utf8("원본 2") });
  const chain = [
    { nonce: r1.meta.nonce, docHash: r1.meta.docHash },
    { nonce: r2.meta.nonce, docHash: r2.meta.docHash },
    { nonce: toHex(recordNonce(ASSET_A, 1, 0, 3, 0, SIGNER)), docHash: toHex(EMPTY_HASH) },
  ];
  const assetA = b58(ASSET_A);

  function judge(bundle: Uint8Array) {
    const { manifest, files } = parseBundle(bundle);
    const otherAsset = manifest.entries.filter((m) => m.asset !== assetA);
    const mine = new Map(manifest.entries.filter((m) => m.asset === assetA).map((m) => [m.nonce, m]));
    const results = chain.map((rec) => {
      if (rec.docHash === toHex(EMPTY_HASH)) return "원본 없음";
      const m = mine.get(rec.nonce);
      if (!m) return "원본 못 받음";
      const h = toHex(docHash(fromHex(m.salt), files.get(m.nonce)!));
      return h === rec.docHash ? "일치" : "불일치";
    });
    return { results, otherAsset: otherAsset.length };
  }

  it("원본 하나만 든 묶음: 일치 1, 원본 못 받음 1, 원본 없음 1", () => {
    expect(judge(buildBundle([r1]))).toEqual({ results: ["일치", "원본 못 받음", "원본 없음"], otherAsset: 0 });
  });

  it("원본의 한 바이트를 바꾼 묶음: 불일치", () => {
    const tampered = zipWith(
      { format: "ppr-bundle", version: 1, entries: [r1.meta] },
      { [`files/${r1.meta.nonce}/1.pdf`]: utf8("원본 2") },
    );
    expect(judge(tampered).results[0]).toBe("불일치");
  });

  it("다른 자산의 묶음: 따로 모이고 대조되지 않음", () => {
    const other = entry({ asset: ASSET_B, period: 1, fileName: "x.pdf", bytes: utf8("다른 자산") });
    expect(judge(mergeBundles([buildBundle([other])]))).toEqual({
      results: ["원본 못 받음", "원본 못 받음", "원본 없음"], otherAsset: 1,
    });
  });

  it("묶음이 아닌 파일: BundleError (화면의 \"읽을 수 없는 파일\")", () => {
    expect(() => judge(utf8("%PDF-1.7"))).toThrow(BundleError);
  });
});

describe("bundleFileName", () => {
  it("ppr-bundle-<자산 주소 앞 8자>-<한국 시각 YYYYMMDD-HHmmss>.zip", () => {
    const asset = b58(ASSET_A);
    // 2026-12-01 15:04:05 UTC = 2026-12-02 00:04:05 한국 시각
    expect(bundleFileName(asset, new Date("2026-12-01T15:04:05Z")))
      .toBe(`ppr-bundle-${asset.slice(0, 8)}-20261202-000405.zip`);
    expect(bundleFileName(asset, new Date("2026-01-02T03:04:05Z")))
      .toBe(`ppr-bundle-${asset.slice(0, 8)}-20260102-120405.zip`);
  });
});
