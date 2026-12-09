/**
 * 고객사(보유자) 화면의 자료(2판 M1, 캔버스 Upload·Upload-List). 내 자산·문서 올리기·올린 문서가 함께 씀.
 * - 내 자산: 체인에서 이 보유자의 2판 자산(listMyAssets) → 자산마다 2판 판정(@ppr/judge loadAndJudge, 브라우저가 직접 읽어 올린 직후도 바로 보임)
 *   + 자산 소개 칸(이름·지역, GET /api/asset-meta) + 직접 입력 문서 이름·기간 표시(GET /api/doc-labels/:asset). 서버에 닿지 않으면 이름 없이.
 * - 보이는 사실(판단 없음): 기록번호(자산 주소 줄임), 자산 종류, 이름, 기록한 날, 올린 문서 수, 최근 올림, 필수 문서 N개 중 M개와 빠진 문서.
 * - 올린 문서: 모든 자산의 기록을 새것부터(문서·기간·자산·지문·한국 시각·기록번호·Solana 링크). 고쳐 올린 기록은 고쳐 올림 표시.
 * 정렬은 시각 순만(기록 많은 순 없음).
 */
import type { Address } from '@solana/kit';
import { mapLimit } from '@ppr/chain';
import { formatKst, requiredDocs } from '@ppr/core';
import { loadAndJudge, type JudgeResultV2, type JudgeRpcV2 } from '@ppr/judge';
import { listMyAssets, webRpc, type ListRpc } from './chain';
import { COPY, t } from './copy';
import { WEB_CONFIG, type WebAddresses } from './config';
import { explorerUrl, periodDays, shortAddr } from './format';
import { agoText, categoryLabel, docLabel, monthStrip, type MonthStrip } from './market-view';
import { periodLabel } from './upload-view';
import { lineStrip, type LineStrip } from './line-strip';
import type { ContactRequestRow } from './api';

const READ_CONCURRENCY = 4;

export type MetaRow = { name: string; region: string; category: number; howItEarns: string | null };
export type DocLabels = { labels: { docType: number; name: string }[]; periods: Record<string, string> };

export type HolderAsset = {
  result: JudgeResultV2;
  name: string;
  /** 소개 칸(이름·지역)이 서버에 있는가 */
  named: boolean;
  /** 서버 소개 칸 그대로(소개 고치기 시트의 처음 값, 2판 M2). 없으면 null */
  meta?: { name: string; region: string; howItEarns: string | null } | null;
  labels: Map<number, string>;
  periods: Record<string, string>;
};

/** 문서 이름: 플랫폼 목록이면 그 이름, 직접 입력이면 서버의 이름(없으면 "고객사가 이름 붙인 문서") */
export const docName = (docType: number, labels?: Map<number, string>): string => labels?.get(docType) ?? docLabel(docType);

export type ReqRow = { docType: number; label: string; has: boolean; lastAt: number | null; count: number };
export type HolderAssetView = {
  asset: string; code: string; category: number; categoryLabel: string; name: string;
  daysText: string; metaText: string; reqTotal: number; reqDone: number; required: ReqRow[]; missing: ReqRow[];
  /** 올린 적 있는 문서(필수 밖 포함). 문서 고르기의 "올라옴 · 최근" */
  lastByDoc: Map<number, number>;
  /** 달마다 올린 기록(노선 위의 역, D-LIVE-24). 둘러보기 줄과 같은 계산 */
  strip: MonthStrip;
  /** 소개 칸의 지역(없으면 null) */
  region: string | null;
  /** 늘 열두 달(지금 달까지). 공개 장부 기록만(내 자산에는 모의 이력을 겹치지 않음, D-LIVE-28) */
  line: LineStrip;
};

export function toHolderAssetView(h: HolderAsset): HolderAssetView {
  const r = h.result;
  const days = periodDays(r.registeredAt, r.computedAt);
  const daysText = days === 0 ? COPY.holder.daysToday : t(COPY.holder.daysRecording, { days: days.toLocaleString('ko-KR') });
  const lastByDoc = new Map<number, number>();
  const countByDoc = new Map<number, number>();
  for (const x of r.records) {
    lastByDoc.set(x.docType, Math.max(lastByDoc.get(x.docType) ?? 0, x.createdAt));
    countByDoc.set(x.docType, (countByDoc.get(x.docType) ?? 0) + 1);
  }
  const lastAt = r.records.length ? Math.max(...r.records.map((x) => x.createdAt)) : null;
  const required = requiredDocs(r.assetType).map((docType) => ({
    docType, label: docName(docType, h.labels), has: lastByDoc.has(docType), lastAt: lastByDoc.get(docType) ?? null, count: countByDoc.get(docType) ?? 0,
  }));
  const metaText = lastAt === null
    ? t(COPY.holder.assetMetaNone, { days: daysText })
    : t(COPY.holder.assetMeta, { days: daysText, count: r.records.length, ago: agoText(lastAt, r.computedAt) });
  const strip = monthStrip(r.records.map((x) => x.createdAt), r.registeredAt, r.computedAt);
  return {
    asset: r.asset, code: shortAddr(r.asset), category: r.assetType, categoryLabel: categoryLabel(r.assetType), name: h.name,
    daysText, metaText, reqTotal: required.length, reqDone: required.filter((x) => x.has).length, required, missing: required.filter((x) => !x.has),
    lastByDoc,
    strip,
    region: h.meta?.region ?? null,
    line: lineStrip({ strip, docTimes: r.records.map((x) => ({ docType: x.docType, at: x.createdAt })), now: r.computedAt }, null),
  };
}

/**
 * 내 자산 위의 "받은 연락 요청" 띠(와이어플로우 "고객사 가", D-LIVE-28). 답을 기다리는 요청만 셈.
 * 한 줄은 가장 최근 요청: 회사 이름과 자산 이름을 알면 함께, 모르면 이름 없이
 */
export function requestBanner(
  rows: readonly Pick<ContactRequestRow, 'asset' | 'status' | 'createdAt' | 'requesterCompany'>[], nameOf: (asset: string) => string | null,
): { count: number; title: string; line: string } | null {
  const pending = rows.filter((r) => r.status === 'pending').sort((a, b) => b.createdAt - a.createdAt);
  if (pending.length === 0) return null;
  const top = pending[0]!;
  const asset = nameOf(top.asset);
  const line = top.requesterCompany && asset ? t(COPY.holder.reqBannerLine, { company: top.requesterCompany, asset }) : COPY.holder.reqBannerLineBare;
  return { count: pending.length, title: t(COPY.holder.reqBannerTitle, { count: pending.length }), line };
}

export type UploadRow = {
  record: string; short: string; asset: string; assetName: string; docType: number; doc: string; period: string;
  seq: number; correction: number; schema: string; docHash: string; fp: string; createdAt: number; time: string; explorer: string;
};

/** 올린 문서: 모든 자산의 기록을 새것부터(같으면 기록 주소 순). 기간 표시는 서버의 것(없으면 빈 글) */
export function uploadRows(assets: HolderAsset[], env: { cluster: WebAddresses['cluster']; rpcUrl?: string } = { cluster: WEB_CONFIG.addresses.cluster, rpcUrl: WEB_CONFIG.rpcUrl }): UploadRow[] {
  return assets.flatMap((h) => h.result.records.map((x): UploadRow => ({
    record: x.address, short: shortAddr(x.address), asset: h.result.asset, assetName: h.name, docType: x.docType, doc: docName(x.docType, h.labels),
    period: periodLabel(h.periods[x.address] ?? ''), seq: x.seq, correction: x.correction, schema: x.schema, docHash: x.docHash, fp: shortAddr(x.docHash),
    createdAt: x.createdAt, time: formatKst(x.createdAt), explorer: explorerUrl('address', x.address, env.cluster, env.rpcUrl),
  }))).sort((a, b) => (b.createdAt - a.createdAt) || (a.record < b.record ? -1 : a.record > b.record ? 1 : 0));
}

// ── 읽기 ──────────────────────────────────────────────────────────────────

async function relayGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${WEB_CONFIG.relayUrl.replace(/\/+$/, '')}${path}`);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null; // 서버에 닿지 않음: 이름·기간 없이 보임
  }
}

/** 이 보유자의 자산 모두(등록 순). 자산 하나의 판정이 실패하면 그 자산은 빼고, 모두 실패하면 첫 오류를 던짐 */
export async function loadHolderAssets(holder: Address): Promise<HolderAsset[]> {
  const rpc = webRpc();
  const mine = await listMyAssets(rpc as unknown as ListRpc, WEB_CONFIG.addresses, holder);
  const metas = (await relayGet<{ metas: Record<string, MetaRow> }>('/api/asset-meta'))?.metas ?? {};
  let firstError: unknown = null;
  const rows = await mapLimit(mine, READ_CONCURRENCY, async (m): Promise<HolderAsset | null> => {
    try {
      const [result, dl] = await Promise.all([
        loadAndJudge(rpc as unknown as JudgeRpcV2, m.address, { program: WEB_CONFIG.addresses.program }),
        relayGet<DocLabels>(`/api/doc-labels/${encodeURIComponent(m.address)}`),
      ]);
      const meta = metas[m.address];
      return {
        result, name: meta?.name ?? shortAddr(m.address), named: !!meta,
        meta: meta ? { name: meta.name, region: meta.region, howItEarns: meta.howItEarns } : null,
        labels: new Map((dl?.labels ?? []).map((l) => [l.docType, l.name])), periods: dl?.periods ?? {},
      };
    } catch (e) {
      firstError ??= e;
      return null;
    }
  });
  if (rows.length > 0 && rows.every((r) => r === null)) throw firstError;
  return rows.filter((r): r is HolderAsset => r !== null);
}
