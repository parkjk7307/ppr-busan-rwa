/**
 * 내 소싱 화면과 종(알림)의 계산(2판 S3, 캔버스 Sourcing·Main). 서버 줄(GET /api/sourcing) + 둘러보기 카드 + 내가 보낸 연락 요청 → 화면 줄.
 * - 판단으로 읽히는 말은 쓰지 않음(새 문서 수와 시각만). 시각은 한국 시각 초까지.
 * - 카드(MarketCard)는 둘러보기와 같은 자료 자리(lib/assets.ts fetchMarket)에서 옴. 카드에 없는 자산도 줄은 지키고 주소 줄임만 보임.
 */
import { COPY, t } from './copy';
import type { ContactRequestRow } from './api';
import { formatKst, shortAddr } from './format';
import { categoryLabel, docLabel, type MarketCard } from './market-view';

/** 서버 줄(apps/relay sourcing.ts SourcingRow와 같은 모양) */
export type SourcingRowData = {
  asset: string; newDocs: number; lastUploadAt: number | null; watching: boolean;
  /** 새 문서를 세는 기준 시각(마지막 방문·저장·연락 중 먼저 있는 것, 서버 시각). 화면이 공개 장부의 기록으로 다시 셈(최종 검토 Minor 7) */
  since?: number;
  contact?: 'sent' | 'accepted' | 'bundle'; memo?: string; excludedAt?: number;
};
export type SourcingData = { saved: SourcingRowData[]; contacting: SourcingRowData[]; past: SourcingRowData[] };
export type NotificationItem = { asset: string; docType: number; at: number; read: boolean };

type Base = {
  asset: string; short: string; name: string; type: string; company: string;
  /** 자산 종류 번호(노선 색 표시, D-LIVE-24). 둘러보기에 없는 자산이면 null */
  category: number | null;
  hasNew: boolean; newDocs: number; newText: string; lastText: string; watching: boolean; alertText: string;
};
export type SavedView = Base;
/** 연락의 한 역: 지났으면 done과 그때의 글, 아니면 기다리는 말(없으면 빈 글) */
export type ContactStep = { key: 'sent' | 'accepted' | 'bundle'; label: string; done: boolean; text: string };
export type ContactView = Base & {
  state: 'sent' | 'accepted' | 'bundle'; statusText: string; timeline: string; contactText: string | null; requestId: number | null;
  /** 보냈어요 → 받아 줬어요 → 꾸러미 받았어요(D-LIVE-24). 글을 이으면 timeline과 같음 */
  steps: ContactStep[];
};
export type PastView = Base & { outAtText: string; memo: string };
export type SourcingView = {
  saved: SavedView[]; contacts: ContactView[]; past: PastView[];
  counts: { saved: number; contacting: number; past: number };
};

/** 자산의 공개 장부 기록(판정 결과 records의 createdAt·correction) */
export type ChainRecords = Map<string, { createdAt: number; correction: number }[]>;

/**
 * 새 문서 수·마지막 올림(최종 검토 Minor 7): 공개 장부의 기록을 받았으면 그것으로 셈(기준 시각 뒤의 원본만, 고쳐 올리기는 세지 않음.
 * 중계 서버를 거치지 않은 기록도 셈). 못 받았으면(둘러보기에 없는 자산 등) 서버 표의 값
 */
function counted(r: SourcingRowData, recs: { createdAt: number; correction: number }[] | undefined): SourcingRowData {
  if (!recs || r.since === undefined) return r;
  const since = r.since;
  return {
    ...r,
    newDocs: recs.filter((x) => x.correction === 0 && x.createdAt > since).length,
    lastUploadAt: recs.length ? Math.max(...recs.map((x) => x.createdAt)) : null,
  };
}

function base(raw: SourcingRowData, card: MarketCard | undefined, recs?: { createdAt: number; correction: number }[]): Base {
  const r = counted(raw, recs);
  return {
    asset: r.asset,
    short: card?.short ?? shortAddr(r.asset),
    name: card?.name ?? shortAddr(r.asset),
    type: card ? categoryLabel(card.category) : '',
    category: card ? card.category : null,
    company: card ? (card.holderName ?? COPY.market.holderUnknown) : COPY.sourcing.unknownAsset,
    hasNew: r.newDocs > 0,
    newDocs: r.newDocs,
    newText: r.newDocs > 0 ? t(COPY.sourcing.newDocs, { count: r.newDocs }) : COPY.sourcing.noNew,
    lastText: r.lastUploadAt === null ? COPY.sourcing.noUpload : t(COPY.sourcing.lastUpload, { time: formatKst(r.lastUploadAt) }),
    watching: r.watching,
    alertText: r.watching ? COPY.sourcing.alertOn : COPY.sourcing.alertOff,
  };
}

/** 그 자산에 가장 나중에 보낸(번호가 큰) 거절되지 않은 요청 */
function latestRequest(requests: ContactRequestRow[], asset: string): ContactRequestRow | null {
  const mine = requests.filter((q) => q.asset === asset && q.status !== 'rejected');
  return mine.length === 0 ? null : mine.reduce((a, b) => (b.id > a.id ? b : a));
}

/** 세 역(보냈어요 → 받아 줬어요 → 꾸러미 받았어요). 요청 줄을 못 찾으면 글 없이 상태만 */
function contactSteps(state: 'sent' | 'accepted' | 'bundle', q: ContactRequestRow | null): ContactStep[] {
  const S = COPY.sourcing;
  const accepted = state !== 'sent';
  const arrived = state === 'bundle' && !!q?.handoff;
  return [
    { key: 'sent', label: S.contactStatus.sent, done: true, text: q ? t(S.tlSent, { time: formatKst(q.createdAt) }) : '' },
    { key: 'accepted', label: S.contactStatus.accepted, done: accepted,
      text: !q ? '' : accepted ? t(S.tlAccepted, { time: formatKst(q.decidedAt ?? q.createdAt) }) : S.tlWaiting },
    { key: 'bundle', label: S.contactStatus.bundle, done: arrived || (state === 'bundle' && !q),
      text: !q || !accepted ? '' : arrived ? t(S.tlBundle, { time: formatKst(q.handoff!.uploadedAt) }) : S.tlBundlePending },
  ];
}

export function toSourcingView(p: { data: SourcingData; cards: MarketCard[]; requests: ContactRequestRow[]; records?: ChainRecords }): SourcingView {
  const card = new Map(p.cards.map((c) => [c.asset, c]));
  const recs = (a: string) => p.records?.get(a);
  return {
    saved: p.data.saved.map((r) => base(r, card.get(r.asset), recs(r.asset))),
    contacts: p.data.contacting.map((r) => {
      const state = r.contact ?? 'sent';
      const q = latestRequest(p.requests, r.asset);
      const steps = contactSteps(state, q);
      return {
        ...base(r, card.get(r.asset), recs(r.asset)),
        state,
        statusText: COPY.sourcing.contactStatus[state],
        timeline: steps.map((x) => x.text).filter(Boolean).join(' · '),
        steps,
        // 수락한 뒤에만 보유자의 연락 방법. 7일이 지나 지워졌으면 지워졌다는 말
        contactText: q && q.status === 'approved' ? (q.contact ?? COPY.scr08.contactDeleted) : null,
        requestId: q?.id ?? null,
      };
    }),
    past: p.data.past.map((r) => ({
      ...base(r, card.get(r.asset), recs(r.asset)),
      outAtText: r.excludedAt === undefined ? '' : t(COPY.sourcing.outAt, { time: formatKst(r.excludedAt) }),
      memo: r.memo ?? '',
    })),
    counts: { saved: p.data.saved.length, contacting: p.data.contacting.length, past: p.data.past.length },
  };
}

/** 저장함 위쪽 "비교하려고 고른 수" 안내 */
export function pickText(n: number): string {
  if (n === 0) return COPY.sourcing.pick0;
  return t(n < 2 ? COPY.sourcing.pick1 : COPY.sourcing.pickN, { count: n });
}

export type NotificationView = {
  key: string; asset: string; who: string; what: string; time: string; isNew: boolean; newText: string;
  /** 줄 머리의 자산 이름과 자산 종류(모르면 기록번호 줄임, 종류 없음), 오른쪽의 월-일 시:분:초(와이어플로우, D-LIVE-30) */
  name: string; category: number | null; shortTime: string;
};

export function notificationViews(items: NotificationItem[], cards: MarketCard[]): NotificationView[] {
  const card = new Map(cards.map((c) => [c.asset, c]));
  return items.map((n, i) => {
    const c = card.get(n.asset);
    return {
      key: `${n.asset}:${n.at}:${i}`,
      asset: n.asset,
      who: c ? `${c.holderName ?? COPY.market.holderUnknown} · ${c.name}` : shortAddr(n.asset),
      what: t(COPY.sourcing.notifWhat, { doc: docLabel(n.docType) }),
      time: formatKst(n.at),
      name: c ? c.name : shortAddr(n.asset),
      category: c ? c.category : null,
      shortTime: formatKst(n.at).slice(5),
      isNew: !n.read,
      newText: n.read ? '' : COPY.sourcing.bellNew,
    };
  });
}

export const unreadCount = (items: NotificationItem[]): number => items.filter((n) => !n.read).length;
export const bellAria = (unread: number): string => (unread > 0 ? t(COPY.sourcing.bellAria, { count: unread }) : COPY.sourcing.bellAriaNone);
