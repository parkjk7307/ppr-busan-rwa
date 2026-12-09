/**
 * 자산 상세(캔버스 Asset)의 계산(2판 S2, 설계서 6.3·5.6). 판정 결과(JudgeResultV2) + 자산 소개 칸 → 화면에 놓을 사실.
 * - 위쪽: 카드와 같은 사실(market-view toCard) + 사실 칸 넷.
 * - 이 자산 종류의 기본 필수 문서(플랫폼 기준): requiredDocs(종류) 차례, 문서마다 올라옴/아직 없음과 마지막 올린 날.
 * - 문서별 올린 기록: 필수 차례 다음 그 밖의 문서. 3건 이상이면 최근 12달 칸, 아니면 올린 날 목록.
 * - 달력: 최근 26주(월요일부터), 하루 한 칸, 단계는 그날 올린 건수(0, 1, 2 이상).
 * - 공개 장부에서 확인하기: 기록마다 지문·기록번호(앞 4자…뒤 4자)·한국 시각·Solana 탐색기 링크(개발망 cluster=devnet, 시험용은 custom).
 * - 투명성 안내(사실만): 관리 권한이 바뀜(trust.ok false), 지워진 흔적(gaps), 보유자 해지, 이어진 자산, 같은 식별값. 기록마다 afterUpgrade 등 표시.
 * - 규칙을 바꿀 수 있는 열쇠(업그레이드 권한자, 앞 4자…뒤 4자)와 마지막으로 바뀐 때(한국 시각)를 사실로(최종 검토 I-3, 설계서 5.6).
 * - 공개 장부에서 직접 다시 확인(최종 검토 I-5): 브라우저가 같은 판정기로 체인을 읽어 trust·gaps를 서버 값과 견줌(reconcileWithChain).
 *   다르면 공개 장부 값으로 보이고 맨 앞에 사실 안내. 운영자 서버가 투명성 안내를 숨겨도 화면이 알아챔
 */
import { formatKst, requiredDocs } from '@ppr/core';
import type { JudgeResultV2 } from '@ppr/judge';
import { COPY, t } from './copy';
import { docSource, type DocSource } from './doc-source';
import { WEB_CONFIG } from './config';
import { explorerUrl, shortAddr } from './format';
import type { Account } from './session';
import { docLabel, kstDay, monthStrip, toCard, type AssetMeta, type MarketCard, type MonthStrip } from './market-view';

export type ExplorerEnv = { cluster: 'devnet' | 'localnet'; rpcUrl?: string };

type Flag = JudgeResultV2['records'][number]['flags'][number];
const FLAG_NOTE: Record<Flag, string> = {
  afterUpgrade: COPY.market.afterUpgrade,
  revokedSigner: COPY.market.revokedSignerNote,
  leakDispute: COPY.market.leakDisputeNote,
};

export type Notice =
  | { kind: 'chainDiffers'; text: string }
  | { kind: 'trust'; text: string }
  | { kind: 'gap'; text: string }
  | { kind: 'holderRevoked'; text: string }
  | { kind: 'linked'; text: string; link: string }
  | { kind: 'duplicates'; text: string; links: string[] };

export type RequiredRow = { docType: number; label: string; has: boolean; lastAt: number | null };
export type DocRow = { docType: number; label: string; count: number; lastAt: number; strip: MonthStrip | null; dates: number[] };
export type RecordRow = {
  address: string; short: string; docType: number; label: string; seq: number; createdAt: number;
  /** 서류 출처(live-demo D-LIVE-6, 문서 종류 기준) */
  source: DocSource;
  docHash: string; shortHash: string; explorer: string; notes: string[];
};
export type LookItem = { q: string; fact: string };

/** 브라우저가 공개 장부에서 직접 다시 읽은 투명성 값과 서버 값을 견준 결과(I-5). unchecked = 아직 못 읽었거나 읽지 못함 */
export type ChainCheck = 'same' | 'differs' | 'unchecked';
/** 규칙(등록부 프로그램)을 바꿀 수 있는 열쇠와 마지막으로 바뀐 때(I-3) */
export type UpgradeFact = { authority: string | null; text: string; lastDeployAt: number | null; timeText: string; explorer: string };

export type AssetDetailView = {
  card: MarketCard;
  upgrade: UpgradeFact;
  chainCheck: ChainCheck;
  intro: string | null;
  required: RequiredRow[];
  extraDocs: { docType: number; label: string }[];
  docRows: DocRow[];
  records: RecordRow[];
  /** 이 자산에 아직 없는 필수 문서(requiredDocs 차례, live-demo D-LIVE-10) */
  missing: RequiredRow[];
  notices: Notice[];
  checklist: LookItem[];
  /** 달력 거르기 칸: 올린 적 있는 문서 종류(필수 차례 다음 그 밖) */
  calendarDocTypes: number[];
};

/** 몇 건부터 달 칸으로 보이는지(그보다 적으면 올린 날 목록) */
const STRIP_MIN = 3;
const kstDate = (unix: number) => formatKst(unix).slice(0, 10);

/**
 * 견줄 투명성 값(차례가 달라도 같은 gaps는 같게). 마지막 배포 시각은 둘 다 읽었을 때만 견줌(withTime):
 * readTrust는 getBlockTime이 실패하면 null을 돌려주므로, 한쪽만 null이면 다른 게 아니라 "못 읽음"(재검토 N-1)
 */
const trustKey = (r: JudgeResultV2, withTime: boolean) => JSON.stringify({
  ok: r.trust.ok, upgradeAuthority: r.trust.upgradeAuthority, lastDeployAt: withTime ? r.trust.lastDeployAt : null,
  gaps: [...r.gaps].sort((a, b) => a.docType - b.docType || a.counter - b.counter || a.found - b.found),
});

/**
 * 서버 판정(API-03)과 브라우저가 체인에서 직접 한 판정을 견줌(I-5). 관리 권한(trust.ok)·바꿀 수 있는 열쇠·마지막으로 바뀐 때·지워진 흔적(gaps)이
 * 다르면 그 칸은 공개 장부 값으로 바꿈(differs). 체인 값이 없으면 서버 값 그대로(unchecked).
 * 마지막 배포 시각을 한쪽이 못 읽었으면 그 칸은 견주지 않고, 공개 장부 쪽이 못 읽었으면 서버 시각을 지우지 않음(재검토 N-1)
 */
export function reconcileWithChain(server: JudgeResultV2, chain: JudgeResultV2 | null): { result: JudgeResultV2; check: ChainCheck } {
  if (!chain) return { result: server, check: 'unchecked' };
  const withTime = server.trust.lastDeployAt !== null && chain.trust.lastDeployAt !== null;
  if (trustKey(server, withTime) === trustKey(chain, withTime)) return { result: server, check: 'same' };
  const trust = { ...chain.trust, lastDeployAt: chain.trust.lastDeployAt ?? server.trust.lastDeployAt };
  return { result: { ...server, trust, gaps: chain.gaps }, check: 'differs' };
}

export function toAssetDetail(
  r: JudgeResultV2, meta: AssetMeta, me: Account | null, env: ExplorerEnv = { cluster: WEB_CONFIG.addresses.cluster, rpcUrl: WEB_CONFIG.rpcUrl },
  chainCheck: ChainCheck = 'unchecked',
): AssetDetailView {
  const card = toCard(r, meta, me);
  const req = requiredDocs(r.assetType);
  const byType = new Map<number, number[]>();
  for (const x of r.records) byType.set(x.docType, [...(byType.get(x.docType) ?? []), x.createdAt]);
  const lastOf = (d: number) => { const ts = byType.get(d); return ts && ts.length ? Math.max(...ts) : null; };

  const required: RequiredRow[] = req.map((docType) => {
    const fromJudge = r.required.find((x) => x.docType === docType);
    const has = fromJudge ? fromJudge.has : byType.has(docType);
    return { docType, label: docLabel(docType), has, lastAt: lastOf(docType) };
  });
  const others = [...byType.keys()].filter((d) => !req.includes(d)).sort((a, b) => a - b);
  const order = [...req.filter((d) => byType.has(d)), ...others];

  const docRows: DocRow[] = order.map((docType) => {
    const times = [...byType.get(docType)!].sort((a, b) => a - b);
    return {
      docType, label: docLabel(docType), count: times.length, lastAt: times.at(-1)!,
      strip: times.length >= STRIP_MIN ? monthStrip(times, r.registeredAt, r.computedAt) : null,
      dates: times.length >= STRIP_MIN ? [] : times,
    };
  });

  const records: RecordRow[] = [...r.records]
    .sort((a, b) => (b.createdAt - a.createdAt) || (a.address < b.address ? -1 : 1))
    .map((x) => ({
      address: x.address, short: shortAddr(x.address), docType: x.docType, label: docLabel(x.docType), seq: x.seq, createdAt: x.createdAt, source: docSource(x.docType),
      docHash: x.docHash, shortHash: shortAddr(x.docHash), explorer: explorerUrl('address', x.address, env.cluster, env.rpcUrl),
      notes: [...x.flags.map((f) => FLAG_NOTE[f]), ...(x.corrected ? [COPY.market.correctedNote] : [])],
    }));

  const notices: Notice[] = [];
  if (chainCheck === 'differs') notices.push({ kind: 'chainDiffers', text: COPY.market.chainDiffers });
  if (!r.trust.ok) notices.push({ kind: 'trust', text: COPY.market.trustChanged });
  for (const g of r.gaps) notices.push({ kind: 'gap', text: t(COPY.market.gapNotice, { doc: docLabel(g.docType), counter: g.counter, found: g.found }) });
  if (r.holderRevoked) notices.push({ kind: 'holderRevoked', text: t(COPY.market.holderRevoked, { time: formatKst(r.holderRevoked.at) }) });
  if (r.linkedFrom) notices.push({ kind: 'linked', text: r.linkedFrom.oldHolderSigned ? COPY.market.linkedSigned : COPY.market.linkedUnsigned, link: r.linkedFrom.asset });
  if (r.duplicates.length) notices.push({ kind: 'duplicates', text: t(COPY.market.duplicates, { count: r.duplicates.length }), links: r.duplicates.map((d) => d.asset) });

  const ua = r.trust.upgradeAuthority;
  const upgrade: UpgradeFact = {
    authority: ua,
    text: ua ? t(COPY.market.upgradeKeyValue, { short: shortAddr(ua) }) : COPY.market.upgradeKeyNone,
    lastDeployAt: r.trust.lastDeployAt,
    timeText: r.trust.lastDeployAt !== null ? formatKst(r.trust.lastDeployAt) : COPY.market.upgradeTimeUnknown,
    explorer: explorerUrl('address', WEB_CONFIG.addresses.program, env.cluster, env.rpcUrl),
  };

  return {
    card,
    upgrade,
    chainCheck,
    intro: r.intro !== null && r.intro.trim() !== '' ? r.intro : null,
    required,
    extraDocs: others.map((docType) => ({ docType, label: docLabel(docType) })),
    docRows,
    records,
    missing: required.filter((x) => !x.has),
    notices,
    checklist: lookList(docRows, required, r.records),
    calendarDocTypes: order,
  };
}

/** "이 자산을 검토할 때 볼 것": 판단 없이 사실만 */
function lookList(rows: DocRow[], required: RequiredRow[], recs: JudgeResultV2['records']): LookItem[] {
  const m = COPY.market;
  const join = (xs: string[]) => (xs.length ? xs.join(m.listJoin) : m.lookNone);
  const recent = [...rows].sort((a, b) => b.lastAt - a.lastAt).slice(0, 2).map((d) => t(m.lookDocAt, { doc: d.label, date: kstDate(d.lastAt) }));
  const stale = required.filter((x) => x.lastAt !== null).sort((a, b) => a.lastAt! - b.lastAt!).slice(0, 2)
    .map((x) => t(m.lookStaleFact, { doc: x.label, date: kstDate(x.lastAt!) }));
  const frequent = rows.filter((d) => d.strip && d.strip.run >= 3).map((d) => t(m.lookFrequentFact, { doc: d.label, months: d.strip!.run }));
  const batches = new Map<string, { docType: number; day: number; count: number; at: number }>();
  for (const x of recs) {
    const key = `${x.docType}:${kstDay(x.createdAt)}`;
    const b = batches.get(key) ?? { docType: x.docType, day: kstDay(x.createdAt), count: 0, at: x.createdAt };
    b.count++;
    batches.set(key, b);
  }
  const batch = [...batches.values()].filter((b) => b.count >= 2).sort((a, b) => b.at - a.at).slice(0, 2)
    .map((b) => t(m.lookBatchFact, { doc: docLabel(b.docType), count: b.count, date: kstDate(b.at) }));
  return [
    { q: m.lookRecent, fact: join(recent) },
    { q: m.lookStale, fact: join(stale) },
    { q: m.lookFrequent, fact: join(frequent) },
    { q: m.lookBatch, fact: join(batch) },
    { q: m.lookIntro, fact: m.lookIntroFact },
  ];
}

export type CalendarDay = { date: string; dow: number; count: number; docs: { docType: number; seq: number }[]; future: boolean };
export type CalendarWeek = { month: number | null; days: CalendarDay[] };

/** 최근 weeks주(월요일부터 일요일), 하루 한 칸. docType을 주면 그 종류만 셈. 오늘 뒤의 날은 future */
export function calendarWeeks(recs: { docType: number; seq: number; createdAt: number }[], now: number, docType: number | null, weeks = 26): CalendarWeek[] {
  const today = kstDay(now);
  const monday = today - ((today + 3) % 7);
  const start = monday - (weeks - 1) * 7;
  const byDay = new Map<number, { docType: number; seq: number }[]>();
  for (const x of recs) {
    if (docType !== null && x.docType !== docType) continue;
    const d = kstDay(x.createdAt);
    byDay.set(d, [...(byDay.get(d) ?? []), { docType: x.docType, seq: x.seq }]);
  }
  const out: CalendarWeek[] = [];
  for (let w = 0; w < weeks; w++) {
    const days: CalendarDay[] = [];
    let month: number | null = null;
    for (let i = 0; i < 7; i++) {
      const day = start + w * 7 + i;
      const date = new Date(day * 86_400_000).toISOString().slice(0, 10);
      if (i === 0 && new Date(day * 86_400_000).getUTCDate() <= 7) month = new Date(day * 86_400_000).getUTCMonth() + 1;
      const docs = byDay.get(day) ?? [];
      days.push({ date, dow: i, count: docs.length, docs, future: day > today });
    }
    out.push({ month, days });
  }
  return out;
}

const DOW_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const dowText = (i: number): string => COPY.market.dow[DOW_KEYS[i]!];

/** 달력 칸 하나의 글(칸의 이름, 고른 날 글) */
export function calendarDayText(d: CalendarDay): { label: string; selected: string } {
  const docs = d.docs.map((x) => docLabel(x.docType)).join(COPY.market.listJoin);
  const text = d.count ? t(COPY.market.calCount, { count: d.count, docs }) : COPY.market.calZero;
  return {
    label: t(COPY.market.calDay, { date: d.date, dow: dowText(d.dow), text }),
    selected: t(COPY.market.calDay, { date: d.date, dow: dowText(d.dow), text: d.count ? t(COPY.market.calSel, { count: d.count, docs }) : COPY.market.calNone }),
  };
}

/** 고객사 올리기 화면의 자산·문서 자리(내 자산 화면의 "올리기"와 같은 주소, live-demo D-LIVE-10) */
export const uploadHref = (asset: string, docType: number): string => `/holder/upload?asset=${encodeURIComponent(asset)}&doc=${docType}`;
