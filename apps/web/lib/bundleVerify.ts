// SCR-09 묶음 대조의 계산 (3번 탭 VFY-02, 7-1번 탭 15.3절 ③④, 5번 탭 3.7절).
// 체인에서 읽은 기록 목록과 풀어 낸 증빙 묶음을 받아 기록마다 결과를 붙인다. 이 함수는 체인도 서버도 부르지 않는다.
// - manifest의 docHash는 믿지 않고 파일과 소금으로 다시 계산한다(5번 탭 3.7절).
// - 결과는 4번 탭 SCR-09의 넷: 일치, 불일치, 원본 못 받음, 원본 없음.
//   1번 탭 7절은 결과를 셋(일치, 불일치, 원본 없음)으로 두고 "원본 없음"에 "보유자가 파일을 내지 못함"을 넣는다.
//   "원본 못 받음"은 그 가운데 "보유자가 파일을 내지 못함"을 따로 보인 것으로 읽었다(점검 보고서 A-6, 보고서 참고).
// - 묶음의 건 가운데 다른 자산의 것은 otherAsset, 이 자산의 것인데 체인에 그 기록이 없는 것은 notOnChain에 따로 모은다.
import { EMPTY_HASH, docHash, fromHex, toHex, type BundleEntryMeta, type ParsedBundle } from "@ppr/core";

export type BundleVerdict = "일치" | "불일치" | "원본 못 받음" | "원본 없음";
export const VERDICTS: readonly BundleVerdict[] = ["일치", "불일치", "원본 못 받음", "원본 없음"];

/** 4번 탭 SCR-09: 둘을 같은 말로 보이지 않음 */
export const VERDICT_MEANING: Record<BundleVerdict, string> = {
  일치: "계산한 해시가 체인의 원본 해시와 같음",
  불일치: "계산한 해시가 체인의 원본 해시와 다름",
  "원본 못 받음": "체인에 원본 해시가 있는데 묶음에 그 기록의 파일이 없음",
  "원본 없음": "기록에 원본 해시가 처음부터 없음",
};

/** 체인에서 직접 읽은 기록 한 건 (대조에 쓰는 칸만) */
export interface ChainRecordLite {
  address: string;
  item: number;
  version: number;
  period: number;
  correction: number;
  docHash: Uint8Array;
  createdAt: number | null;
}

export interface BundleRow {
  record: ChainRecordLite;
  verdict: BundleVerdict;
  /** 묶음에 든 그 기록의 파일 이름. 없으면 null */
  fileName: string | null;
  /** 이 브라우저가 계산한 해시(16진수). 파일이 없으면 null */
  computed: string | null;
}

export interface BundleCompare {
  rows: BundleRow[];
  totals: Record<BundleVerdict, number>;
  otherAsset: BundleEntryMeta[];
  notOnChain: BundleEntryMeta[];
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * @param asset 대조하려는 자산 주소
 * @param records 그 자산의 기록 전체(체인에서 직접 읽음)
 * @param parsed parseBundle의 결과
 * @param addressOf 건의 nonce로 기록 주소를 계산(7-1번 탭 5.3절의 1~3번, SCR-05의 ②와 같은 함수)
 */
export async function compareBundle(
  asset: string, records: ChainRecordLite[], parsed: ParsedBundle, addressOf: (m: BundleEntryMeta) => Promise<string | null>,
): Promise<BundleCompare> {
  const otherAsset: BundleEntryMeta[] = [];
  const notOnChain: BundleEntryMeta[] = [];
  const byAddress = new Map(records.map((r) => [r.address, r]));
  const found = new Map<string, { meta: BundleEntryMeta; computed: Uint8Array }>();
  for (const m of parsed.manifest.entries) {
    if (m.asset !== asset) { otherAsset.push(m); continue; }
    const address = await addressOf(m);
    if (!address || !byAddress.has(address)) { notOnChain.push(m); continue; }
    const bytes = parsed.files.get(m.nonce);
    if (!bytes) { notOnChain.push(m); continue; } // parseBundle이 이미 막지만 혹시 몰라
    found.set(address, { meta: m, computed: docHash(fromHex(m.salt), bytes) });
  }
  const rows: BundleRow[] = [...records]
    .sort((a, b) => a.item - b.item || a.version - b.version || a.period - b.period || a.correction - b.correction || (a.address < b.address ? -1 : 1))
    .map((r) => {
      const f = found.get(r.address);
      let verdict: BundleVerdict;
      if (same(r.docHash, EMPTY_HASH)) verdict = "원본 없음";
      else if (!f) verdict = "원본 못 받음";
      else verdict = same(f.computed, r.docHash) ? "일치" : "불일치";
      return { record: r, verdict, fileName: f?.meta.fileName ?? null, computed: f ? toHex(f.computed) : null };
    });
  const totals = { 일치: 0, 불일치: 0, "원본 못 받음": 0, "원본 없음": 0 } as Record<BundleVerdict, number>;
  for (const r of rows) totals[r.verdict]++;
  return { rows, totals, otherAsset, notOnChain };
}
