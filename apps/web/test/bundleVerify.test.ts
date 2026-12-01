// lib/bundleVerify.ts: SCR-09 묶음 대조의 계산 부분 (TC-VFY-04, 7-1번 탭 15.3절 ③④, 3번 탭 VFY-02)
// 체인 읽기는 빼고, 체인에서 읽은 기록 목록과 풀어 낸 묶음을 넣어 결과를 본다.
import { describe, expect, it } from "vitest";
import { getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { EMPTY_HASH, buildBundle, docHash, parseBundle, recordNonce, toHex, type BundleEntryMeta } from "@ppr/core";
import { compareBundle, type ChainRecordLite } from "@/lib/bundleVerify";

const addr = (seed: number) => getAddressDecoder().decode(new Uint8Array(32).fill(seed));
const ab = (a: string) => Uint8Array.from(getAddressEncoder().encode(a as never));
const ASSET = addr(1);
const OTHER = addr(2);
const SIGNER = addr(3);
const enc = new TextEncoder();

function entry(asset: string, period: number, text: string, salt = new Uint8Array(32).fill(period + 7)) {
  const bytes = enc.encode(text);
  const nonce = toHex(recordNonce(ab(asset), 1, 0, period, 0, ab(SIGNER)));
  const meta: BundleEntryMeta = {
    asset, item: 1, commitmentVersion: 0, period, amendSeq: 0, signer: SIGNER, nonce, salt: toHex(salt),
    fileName: `p${period}.csv`, fileSize: bytes.length, docHash: toHex(docHash(salt, bytes)),
  };
  return { meta, bytes, hash: docHash(salt, bytes) };
}

// 기록 세 건: 원본 있음 둘(0, 1번 주기), 원본 없음 하나(2번 주기). TC-VFY-04의 준비
const e0 = entry(ASSET, 0, "원본 0");
const e1 = entry(ASSET, 1, "원본 1");
const records: ChainRecordLite[] = [
  { address: "R0", item: 1, version: 0, period: 0, correction: 0, docHash: e0.hash, createdAt: 100 },
  { address: "R1", item: 1, version: 0, period: 1, correction: 0, docHash: e1.hash, createdAt: 160 },
  { address: "R2", item: 1, version: 0, period: 2, correction: 0, docHash: EMPTY_HASH, createdAt: 220 },
];
/** 건의 nonce → 기록 주소 (실제로는 7-1번 탭 5.3절의 주소 계산) */
const addressOf = async (m: BundleEntryMeta) => (m.nonce === e0.meta.nonce ? "R0" : m.nonce === e1.meta.nonce ? "R1" : `X-${m.period}`);

describe("묶음 대조 (TC-VFY-04)", () => {
  it("원본 하나만 든 묶음: 일치 1, 원본 못 받음 1, 원본 없음 1", async () => {
    const parsed = parseBundle(buildBundle([{ meta: e0.meta, bytes: e0.bytes }]));
    const r = await compareBundle(ASSET, records, parsed, addressOf);
    expect(r.rows.map((x) => [x.record.address, x.verdict])).toEqual([["R0", "일치"], ["R1", "원본 못 받음"], ["R2", "원본 없음"]]);
    expect(r.totals).toEqual({ 일치: 1, 불일치: 0, "원본 못 받음": 1, "원본 없음": 1 });
    expect(r.rows[0].fileName).toBe("p0.csv");
    expect(r.rows[0].computed).toBe(toHex(e0.hash));
    expect(r.otherAsset).toEqual([]);
    expect(r.notOnChain).toEqual([]);
  });
  it("원본의 한 바이트를 바꾼 묶음: 불일치 (manifest의 docHash는 믿지 않고 다시 계산)", async () => {
    const changed = enc.encode("원본 0");
    changed[0] ^= 1;
    const zip = buildBundle([{ meta: { ...e0.meta, docHash: toHex(docHash(new Uint8Array(32).fill(7), changed)), fileSize: changed.length }, bytes: changed }]);
    const r = await compareBundle(ASSET, records, parseBundle(zip), addressOf);
    expect(r.rows[0].verdict).toBe("불일치");
    expect(r.totals.불일치).toBe(1);
  });
  it("다른 자산의 건은 따로 모으고 대조하지 않음", async () => {
    const o = entry(OTHER, 0, "다른 자산");
    const r = await compareBundle(ASSET, records, parseBundle(buildBundle([{ meta: o.meta, bytes: o.bytes }])), addressOf);
    expect(r.otherAsset.map((m) => m.asset)).toEqual([OTHER]);
    expect(r.rows.map((x) => x.verdict)).toEqual(["원본 못 받음", "원본 못 받음", "원본 없음"]);
  });
  it("이 자산의 건인데 체인에 그 기록이 없으면 따로 모음 (7-1번 탭 15.3절 ③)", async () => {
    const e5 = entry(ASSET, 5, "체인에 없는 주기");
    const r = await compareBundle(ASSET, records, parseBundle(buildBundle([{ meta: e5.meta, bytes: e5.bytes }])), addressOf);
    expect(r.notOnChain.map((m) => m.period)).toEqual([5]);
    expect(r.totals.일치).toBe(0);
  });
  it("줄은 항목, 약속 판, 주기, 정정 순번 순", async () => {
    const shuffled = [records[2], records[0], records[1]];
    const r = await compareBundle(ASSET, shuffled, parseBundle(buildBundle([{ meta: e1.meta, bytes: e1.bytes }])), addressOf);
    expect(r.rows.map((x) => x.record.address)).toEqual(["R0", "R1", "R2"]);
    expect(r.rows[1].verdict).toBe("일치");
  });
});
