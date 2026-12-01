"use client";
// SCR-01 자산 찾기 (4번 탭 SCR-01, 7-2번 탭 1절, 7-1번 탭 9.3절 "SCR-01 찾기").
// 영역 순서(7-2번 탭 1절의 표): 찾기 칸 → 안내 문구 → 정렬 → 자산 목록.
// 실제 식별값은 브라우저에서 해시로 바꾸고 해시만 서버로 보낸다(TC-QRY-01). 서버에 닿지 않으면 체인을 직접 읽는다(7-1번 탭 9.1절).
// 목록의 "보유자가 공개한 소개의 첫 줄"(W16, 7-1번 탭 14.5절: 첫 줄만, 60자에서 자름, 글자 그대로)과
// "같은 식별값의 다른 등록 표시"(W9-2, JDG-04)는 주소 칸 아래에 붙인다. 서버에 닿지 않아 체인에서 읽은 목록에는 소개가 없다.
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { isAddress } from "@solana/kit";
import { ASSET_TYPE_LABEL, idHash, toHex } from "@ppr/core";
import { api, ServerUnreachable, type AssetListRow } from "@/lib/api";
import { judgeFromChain, listAssets } from "@/lib/chain";
import { explorerAddress } from "@/lib/config";
import { periodDays, shorten } from "@/lib/format";
import { LIST_NOTICE, NO_ASSETS, NO_ASSETS_ID_HINT, say } from "@/lib/messages";
import { introFirstLine } from "@/lib/contact";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { Time } from "@/components/Time";
import { Copy, ExplorerLabel, Ico, InfoCircle, Search } from "@/components/Icon";

interface Row {
  asset: string;
  assetType: number;
  registeredAt: number;
  computedAt: number;
  /** 항목마다의 기록 수를 더한 값 (점검 보고서 A-14: 자산 한 줄에 합치는 방법이 문서에 없어 더함으로 정함) */
  records: number;
  /** 항목마다의 최근 기록 시각 가운데 가장 늦은 것 */
  lastRecordAt: number | null;
  /** 같은 식별값의 다른 등록 수 (JDG-04) */
  duplicates: number;
  /** 보유자가 공개한 소개의 첫 줄 (공개했을 때만) */
  intro: string | null;
}

type Sort = "recent" | "period";

function toRow(r: Pick<AssetListRow, "asset" | "assetType" | "registeredAt" | "computedAt" | "items" | "duplicates"> & { intro?: string | null }): Row {
  const last = r.items.map((i) => i.lastRecordAt).filter((x): x is number => x !== null);
  return {
    asset: r.asset, assetType: r.assetType, registeredAt: r.registeredAt, computedAt: r.computedAt,
    records: r.items.reduce((n, i) => n + i.records, 0),
    lastRecordAt: last.length ? Math.max(...last) : null,
    duplicates: r.duplicates.length,
    intro: introFirstLine(r.intro ?? null),
  };
}

/** 서버에 닿지 않을 때: 등록부 계정을 체인에서 걸러 읽고 자산마다 판정기를 돌림 (닫힌 기록 찾기는 하지 않음, 7-1번 탭 6.5절) */
async function rowsFromChain(q: { type?: number; idHash?: Uint8Array }): Promise<Row[]> {
  const found = await listAssets({ assetType: q.type, idHash: q.idHash });
  const out: Row[] = [];
  for (let i = 0; i < found.length; i += 4) {
    const part = await Promise.all(found.slice(i, i + 4).map((f) => judgeFromChain(f.address, undefined, false).catch(() => null)));
    for (const j of part) if (j) out.push(toRow(j));
  }
  return out;
}

/** 정렬: 최근 기록 순(기본), 실적 기간 긴 순. "기록 많은 순"은 두지 않음 (4번 탭 SCR-01, DEC-05) */
function sortRows(rows: Row[], sort: Sort): Row[] {
  const byAddr = (a: Row, b: Row) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0);
  return [...rows].sort((a, b) => {
    if (sort === "period") return a.registeredAt - b.registeredAt || byAddr(a, b);
    const la = a.lastRecordAt ?? -1, lb = b.lastRecordAt ?? -1;
    return lb - la || a.registeredAt - b.registeredAt || byAddr(a, b);
  });
}

export function AssetSearch() {
  const router = useRouter();
  const [type, setType] = useState<string>("");
  const [input, setInput] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [byId, setById] = useState(false);
  const [serverDown, setServerDown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (typeValue: string, raw: string) => {
    setError(null);
    const text = raw.trim();
    if (text && isAddress(text)) {
      router.push(`/asset/${text}`);
      return;
    }
    const t = typeValue ? Number(typeValue) : undefined;
    if (t === undefined) {
      setError(text
        ? say("찾지 않았습니다.", "식별값으로 찾으려면 자산 종류가 필요합니다.", "종류를 고른 뒤 다시 찾으세요.")
        : say("찾지 않았습니다.", "찾을 조건이 없습니다.", "자산 주소나 식별값을 넣거나, 자산 종류를 고르세요."));
      return;
    }
    // 식별값은 브라우저 안에서만 해시로 바꾸고, 해시만 씀 (4번 탭 SCR-01 "식별값은 서버로 보내지 않음")
    const h = text ? idHash(t, text) : undefined;
    setById(!!text);
    setLoading(true);
    try {
      const res = await api.assets({ type: t, idHash: h ? toHex(h) : undefined });
      setRows(res.assets.map(toRow));
      setServerDown(false);
    } catch (e) {
      if (e instanceof ServerUnreachable) {
        setServerDown(true);
        try { setRows(await rowsFromChain({ type: t, idHash: h })); } catch (ce) {
          setRows(null);
          setError(say("목록을 읽지 못했습니다.", `체인에도 연결할 수 없습니다(${String((ce as Error).message).slice(0, 80)}).`, "잠시 뒤 다시 찾으세요."));
        }
      } else {
        setRows(null);
        setError(say("목록을 받지 못했습니다.", `서버의 답: ${String((e as Error).message)}`, "조건을 확인한 뒤 다시 찾으세요."));
      }
    } finally {
      setLoading(false);
    }
  };

  const sorted = useMemo(() => (rows ? sortRows(rows, sort) : null), [rows, sort]);

  return (
    <>
      <h1>자산 찾기</h1>
      {serverDown && <ServerDown />}
      <section className="panel" aria-label="찾기 칸">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void search(type, input); }}>
          <label className="field">
            자산 종류
            <select
              value={type}
              data-testid="search-type"
              onChange={(e) => {
                setType(e.target.value);
                // 입력 칸을 비우고 종류만 고르면 그 종류의 목록 (4번 탭 SCR-01)
                if (!input.trim() && e.target.value) void search(e.target.value, "");
              }}
            >
              <option value="">종류 고르기</option>
              {Object.entries(ASSET_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>
            자산 주소 또는 실제 식별값(일련번호)
            <input
              type="text"
              className="wide"
              value={input}
              data-testid="search-input"
              placeholder="자산 주소, 또는 종류를 고르고 일련번호"
              onChange={(e) => setInput(e.target.value)}
              autoComplete="off"
            />
          </label>
          <button type="submit" className="btn" data-testid="search-submit" disabled={loading}><Ico icon={Search} />찾기</button>
        </form>
        <p className="muted small">식별값은 이 브라우저에서 해시로 바꿔 찾고, 식별값 자체는 서버로 보내지 않습니다.</p>
        <ErrorText text={error} testId="search-error" />
      </section>

      <p className="notice" data-testid="list-notice"><Ico icon={InfoCircle} className="notice-icon" />{LIST_NOTICE}</p>

      <section className="panel" aria-label="자산 목록">
        <div className="spread">
          <h2>자산 목록</h2>
          <label className="row small">
            정렬
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} data-testid="sort-select">
              <option value="recent">최근 기록 순</option>
              <option value="period">실적 기간 긴 순</option>
            </select>
          </label>
        </div>
        {loading && <p className="muted">읽는 중…</p>}
        {!loading && sorted === null && <p className="muted">종류를 고르거나 주소·식별값을 넣어 찾으세요.</p>}
        {!loading && sorted !== null && sorted.length === 0 && (
          <div data-testid="asset-list-empty">
            <p><strong>{NO_ASSETS}</strong></p>
            {byId && <p className="muted">{NO_ASSETS_ID_HINT}</p>}
          </div>
        )}
        {!loading && sorted && sorted.length > 0 && (
          <table className="list">
            <thead>
              <tr><th>자산 주소</th><th>종류</th><th>실적 기간</th><th>기록 수</th><th>최근 기록</th></tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.asset} className="clickable" data-testid="asset-row" data-asset={r.asset} onClick={() => router.push(`/asset/${r.asset}`)}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <Link href={`/asset/${r.asset}`} title={r.asset}><code>{shorten(r.asset)}</code></Link>{" "}
                    <a className="addr-explorer" href={explorerAddress(r.asset)} target="_blank" rel="noreferrer"><ExplorerLabel /></a>
                    {r.duplicates > 0 && (
                      <div><span className="badge badge-diamond tone-warning" data-testid="asset-duplicate-mark" data-count={r.duplicates}><Ico icon={Copy} className="badge-mark" />같은 식별값의 다른 등록 {r.duplicates}건</span></div>
                    )}
                    {r.intro && <div className="small" data-testid="asset-intro" title="보유자가 직접 적은 글이며 플랫폼이 확인한 내용이 아닙니다">소개: {r.intro}</div>}
                  </td>
                  <td>{ASSET_TYPE_LABEL[r.assetType] ?? `종류 ${r.assetType}`}</td>
                  <td>{periodDays(r.registeredAt, r.computedAt)}일</td>
                  <td>{r.records}건</td>
                  <td><Time sec={r.lastRecordAt} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
