'use client';
// 자산 상세(2판 S2, 캔버스 Asset, 설계서 6.3·5.6, ADR-0008).
// - 위(상품 페이지 머리): 사진 자리, 태그(종류·지역·기록번호), 이름, 고객사, "어떻게 돈이 되나요?"(고객사가 쓴 말), 사실 칸 넷,
//   연락 요청하기·비교·저장하기(승인된 증권사만). 보유자의 자기 자산이면 "내 자산" + 올리러 가기, 로그인 안 함은 보기만.
// - 투명성 안내(사실만, 맨 위): 관리 권한이 바뀜, 지워진 흔적, 보유자 해지, 이어진 자산, 같은 식별값(lib/asset-view.ts)
// - 본문: 어떤 자산인가요(+ 고객사가 쓴 소개), 이 자산 종류의 기본 필수 문서(플랫폼 기준), 문서별 올린 기록, 문서 올린 날 달력,
//   공개 장부에서 확인하기(가진 파일로 대조하기 → /verify, 기록마다 Solana에서 확인 ↗ + 기록 뒤 프로그램이 바뀜 등 표시)
// - 비교함 띠는 캔버스 Asset에 없어 그리지 않음(비교 단추의 "비교 중"과 둘러보기·비교함 탭에서 봄). 3곳이 차 있으면 안내 한 줄
// - 옆(넓은 화면): 이 고객사에 연락해 볼까요?(승인된 증권사만. 원본 받기를 켜면 이 기기의 서명 열쇠로 암호화 공개키에 서명해 보냄, 2판 S3), 이 자산을 검토할 때 볼 것(사실만)
// - 자료는 lib/assets.ts fetchMarketAsset 한 곳(중계 서버 API-03 + 소개 칸, 2판 M0). 그린 뒤 브라우저가 체인에서 직접 판정해(judgeOnChain)
//   투명성 값을 서버 값과 견주고, 다르면 공개 장부 값으로 보이며 맨 앞에 사실 안내(최종 검토 I-5). 규칙을 바꿀 수 있는 열쇠·마지막으로 바뀐 때는
//   공개 장부에서 확인하기 칸에 사실로(I-3).
// - "노선 색" 테마(D-LIVE-24, 사용자 결정 2026-12-08): 머리에서 사진 자리를 빼고 자산 종류의 노선 색 표시·이름·사실 칸 넷·"어떻게 돈이 되나요"만.
//   본문 위에 붙어 다니는 건너뛰기 줄(한눈에 보기 / 필수 문서 / 올린 기록 / 공개 장부에서 확인 — 누르면 그 자리로 감, 내용은 모두 그대로 펼쳐 둠),
//   "한눈에 보기"에 달마다 올린 기록(노선 위의 역)과 연락 전에 볼 서류. 연락 요청·저장하기·비교는 오른쪽에 붙어 다니는 칸 하나로 모음
// - 와이어플로우 "증권사 3"(D-LIVE-29): 머리의 수는 기록한 날·올린 문서·필수 문서(M / T)·마지막 올림 차례. "한눈에 보기"는 칸 없이
//   "최근 12달 가운데 N달 올림" + 노선 + 연락 전에 볼 서류 줄(범례 없음, 모의 안내는 한 줄). 옆에는 연락 칸과 안내 한 줄만 두고
//   "이 자산을 검토할 때 볼 것"은 본문 맨 아래로, "어떤 자산인가요"(무엇·누가·어디·어떻게 돈이 되나요 + 고객사가 쓴 소개)는 한눈에 보기 아래에 둠(D-LIVE-33에서 되살림).
//   화면 틀의 이름표(class)는 dv-로 시작함: ad-로 시작하면 브라우저의 광고 차단 기능이 머리·노선·옆 칸을 숨김(D-LIVE-33)
//   건너뛰기 줄은 진짜 탭으로 바꾸지 않음: e2e(demo·perf·screens)가 문서별 줄과 공개 장부 줄을 한 화면에서 함께 읽음
// - 이름표: asset-nav, asset-actions, explorer-link, contact-request-button, mine-mark, asset-upgrade(data-authority, data-check: same·differs·unchecked)
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { isAddress } from '@solana/kit';
import CheckIcon from '@neaticons/react/sharp-stroke/check';
import FileText from '@neaticons/react/sharp-stroke/file-text';
import { COPY, t } from '../../../lib/copy';
import { fetchMarketAsset, judgeOnChain, type MarketEntry } from '../../../lib/assets';
import type { JudgeResultV2 } from '@ppr/judge';
import { agoText, categoryLabel, docLabel, stripHint, type MarketCard } from '../../../lib/market-view';
import { reconcileWithChain, toAssetDetail, type AssetDetailView, uploadHref } from '../../../lib/asset-view';
import { formatKst, shortAddr } from '../../../lib/format';
import { WEB_CONFIG } from '../../../lib/config';
import { indexedDbKeyStore } from '@ppr/crypto';
import { ensureEncKey, EncKeySignFailedError, SigCheckUnavailableError } from '../../../lib/handoff';
import { uiErrorText } from '../../../lib/errors';
import { EncKeyStep } from '../../../components/EncKeyStep';
import { useSourcing } from '../../../components/useSourcing';
import { MonthBars } from '../../../components/market/MonthBars';
import { LineBadge, StationLine, StationMonths } from '../../../components/market/LineMark';
import { lineStrip, lineStripOf } from '../../../lib/line-strip';
import { lineStyle } from '../../../lib/category-line';
import { CompareButton, SaveButton } from '../../../components/market/CardActions';
import { FactLines } from '../../../components/market/FactLines';
import { MONTHLY_MONTHS, docMonthRows, docOnceRows } from '../../../lib/doc-days';
import { ON_TIME_DAYS } from '../../../lib/interest';
import { mockHistoryFor } from '../../../lib/mock-history';
import { useAccount } from '../../../components/AccountProvider';

type View = { kind: 'loading' } | { kind: 'error'; text: string } | { kind: 'ready'; entry: MarketEntry };

/** 처음에 보이는 기록 수(나머지는 "이전 기록 더 보기") */
const FIRST_RECORDS = 6;
const kstDate = (unix: number) => formatKst(unix).slice(0, 10);

export default function AssetPage() {
  const params = useParams<{ address: string }>();
  const raw = decodeURIComponent(params?.address ?? '');
  const [view, setView] = useState<View>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    if (!isAddress(raw)) {
      setView({ kind: 'error', text: COPY.errors.BAD_ADDRESS });
      return;
    }
    setView({ kind: 'loading' });
    fetchMarketAsset(raw).then(
      (e) => { if (alive) setView(e ? { kind: 'ready', entry: e } : { kind: 'error', text: COPY.errors.NOT_FOUND }); },
      () => { if (alive) setView({ kind: 'error', text: COPY.errors.unknown }); },
    );
    return () => { alive = false; };
  }, [raw]);

  if (view.kind !== 'ready') {
    return (
      <div className="market-page mk-detail">
        <h1 className="page-title">{COPY.scr02.title}</h1>
        {view.kind === 'loading' ? <p className="muted-line" role="status">{COPY.common.loading}</p> : <p className="error-line" role="alert">{view.text}</p>}
      </div>
    );
  }
  return <Detail entry={view.entry} />;
}

function Detail({ entry }: { entry: MarketEntry }) {
  const { account } = useAccount();
  // I-5: 서버 값을 그린 뒤 체인에서 직접 판정해 견줌(서버 없이 체인에서 읽은 것이면 할 필요 없음)
  const [chain, setChain] = useState<JudgeResultV2 | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setChain(undefined);
    if (entry.fromChain) return;
    void judgeOnChain(entry.result.asset).then((r) => { if (alive) setChain(r); });
    return () => { alive = false; };
  }, [entry]);
  const v = useMemo(() => {
    if (entry.fromChain) return toAssetDetail(entry.result, entry.meta, account, undefined, 'same');
    const rec = reconcileWithChain(entry.result, chain ?? null);
    return toAssetDetail(rec.result, entry.meta, account, undefined, rec.check);
  }, [entry, account, chain]);
  const c = v.card;
  const [note, setNote] = useState<string | null>(null);
  const firm = c.actions.length > 0;
  const api = useSourcing();
  // 승인된 증권사가 자산 화면을 열면 마지막 방문 시각을 남김(내 소싱의 "새 문서"는 이 시각 뒤로 셈, 서버 시각 기준)
  useEffect(() => { if (firm) void api.visit(c.asset).catch(() => {}); }, [api, firm, c.asset]);
  const holder = !!account && account.role === 'holder';

  return (
    <div className="market-page mk-detail">
      <nav aria-label={COPY.market.crumbLabel} className="mk-crumb">
        <ol>
          <li><Link href="/">{COPY.market.tabs.browse}</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link href="/">{categoryLabel(c.category)}</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" data-user-text="">{c.name}</li>
        </ol>
      </nav>

      {v.notices.length > 0 && (
        <ul className="mk-notices" data-testid="asset-notices">
          {v.notices.map((n, i) => (
            <li key={`${n.kind}-${i}`} className="mk-notice" data-kind={n.kind}>
              <strong>{n.text}</strong>
              {n.kind === 'trust' && <span>{COPY.market.trustLead}</span>}
              {n.kind === 'linked' && <Link href={`/asset/${n.link}`}>{COPY.market.linkedOpen}</Link>}
            </li>
          ))}
        </ul>
      )}

      <div className="mk-detail-cols dv-cols">
        <div className="mk-detail-main">
          <Head v={v} />
          {note && <p className="mk-note" role="status">{note}</p>}
          <SectionNav v={v} />
          <Overview v={v} />
          <Required v={v} />
          <DocRows v={v} />
          <DocDays v={v} />
          <Ledger v={v} />
          <Checklist v={v} />
        </div>
        <aside className="mk-detail-side dv-side" aria-label={COPY.market.lookTitle}>
          {firm && <Contact card={c} onNote={setNote} onFull={() => setNote(COPY.market.trayFull)} />}
          {!firm && (c.mine || !holder) && (
            <div className="mk-panel dv-acts" data-testid="asset-actions">
              {c.mine && <Link href="/holder/upload" className="mk-main-btn mk-block">{COPY.market.goUpload}</Link>}
              {c.mine && <p className="mk-sub">{COPY.market.mineNote}</p>}
              {!c.mine && <p className="mk-sub mk-anon-inline">{COPY.market.anonNote}</p>}
            </div>
          )}
          <p className="mk-sub dv-side-note">{COPY.market.facts.note}</p>
        </aside>
      </div>
    </div>
  );
}

const SECTIONS = ['overview', 'required', 'records', 'ledger'] as const;
type SectionKey = (typeof SECTIONS)[number];

/** 본문 위에 붙어 다니는 건너뛰기 줄. 내용은 숨기지 않고 그 자리로 옮겨 감. 지금 보이는 자리를 굵게 + 밑줄(aria-current) */
function SectionNav({ v }: { v: AssetDetailView }) {
  const N = COPY.market.detailNav;
  const [now, setNow] = useState<SectionKey>('overview');
  const root = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((es) => {
      for (const e of es) seen.set(e.target.id, e.isIntersecting);
      const first = SECTIONS.find((k) => seen.get(k));
      if (first) setNow(first);
    }, { rootMargin: '-140px 0px -55% 0px' });
    for (const k of SECTIONS) { const el = document.getElementById(k); if (el) io.observe(el); }
    return () => io.disconnect();
  }, []);
  const label: Record<SectionKey, React.ReactNode> = {
    overview: N.overview,
    required: <>{N.required} <b className="num">{v.card.reqTotal}</b></>,
    records: <>{N.records} <b className="num">{v.card.total}</b></>,
    ledger: N.ledger,
  };
  return (
    <nav ref={root} className="dv-nav" aria-label={N.label} data-testid="asset-nav">
      {SECTIONS.map((k) => (
        <a key={k} href={`#${k}`} aria-current={now === k ? 'true' : undefined} onClick={() => setNow(k)}>{label[k]}</a>
      ))}
    </nav>
  );
}

/** 한눈에 보기: 달마다 올린 기록(노선 위의 역)과 연락 전에 볼 서류 세 줄 */
function Overview({ v }: { v: AssetDetailView }) {
  const c = v.card;
  const B = COPY.market.browse;
  // 내 자산이면 공개 장부 기록만(모의 이력을 겹치지 않음). 그 밖에는 시연 자산의 모의 이력을 모의 역으로 겹쳐 열두 달(D-LIVE-25)
  const line = useMemo(() => (c.mine ? lineStrip(c, null) : lineStripOf(c)), [c]);
  return (
    <section id="overview" className="mk-sec dv-over" aria-labelledby="dv-over-h" style={lineStyle(c.category)}>
      <h2 id="dv-over-h" className="bw-sec num">{t(B.monthsOf, { months: line.cells.length, on: line.on })}</h2>
      <div className="dv-line">
        <StationLine category={c.category} strip={line} big />
        <StationMonths strip={line} />
      </div>
      <FactLines card={c} />
      {line.mock && (
        <p className="mk-list-note" data-testid="detail-mock-note">
          <span className="mk-mock-mark" data-testid="mock-mark">{COPY.market.interest.mockTag}</span>{B.mockFoot}
        </p>
      )}
      <Story v={v} />
    </section>
  );
}

/** 어떤 자산인가요: 무엇·누가·어디 + 고객사가 쓴 소개(어떻게 돈이 되나요는 머리에 있음)(어떤 회사인지, 무슨 일을 하는지). 사용자 요청으로 되살림(D-LIVE-33) */
function Story({ v }: { v: AssetDetailView }) {
  const c = v.card;
  const m = COPY.market;
  return (
    <div className="dv-story" data-testid="asset-story">
      <h2 className="mk-h2">{m.storyTitle}</h2>
      <div className="mk-panel mk-rows">
        <div className="mk-row-dl"><span>{m.storyWhat}</span><span data-user-text="">{t(m.storyWhatValue, { category: categoryLabel(c.category), name: c.name })}</span></div>
        <div className="mk-row-dl"><span>{m.storyWho}</span><span data-user-text="">{c.holderName ?? m.holderUnknown}</span></div>
        <div className="mk-row-dl"><span>{m.storyWhere}</span><span data-user-text="">{c.region}</span></div>
      </div>
      {v.intro && (
        <figure className="mk-panel mk-intro">
          <figcaption><strong>{m.introTitle}</strong> <span className="mk-sub">{m.introCaveat}</span></figcaption>
          <blockquote data-user-text="" data-testid="asset-intro">{v.intro}</blockquote>
        </figure>
      )}
    </div>
  );
}

function Head({ v }: { v: AssetDetailView }) {
  const c = v.card;
  return (
    <section className="mk-head dv-head" aria-labelledby="mk-asset-h">
      <p className="dv-kicker">
        <LineBadge category={c.category} />
        <strong>{categoryLabel(c.category)}</strong>
        <span className="dv-kicker-meta">
          <span data-user-text="">{c.region}</span> · {c.holderName ? <span data-user-text="">{t(COPY.market.holderLine, { name: c.holderName })}</span> : COPY.market.holderUnknown}
        </span>
        <span className="dv-code" title={c.asset}><span className="mk-mono">{t(COPY.market.code, { code: c.short })}</span></span>
        {c.mine && <span className="mk-mine" data-testid="mine-mark">{COPY.market.mine}</span>}
      </p>
      <h1 id="mk-asset-h" data-user-text="">{c.name}</h1>
      <Facts c={c} />
      {c.howItEarns && (
        <div className="mk-how">
          <span className="mk-how-q">{COPY.market.howTitle} <span className="mk-how-by">{COPY.market.howByHolder}</span></span>
          <span className="mk-how-a" data-user-text="">{c.howItEarns}</span>
        </div>
      )}
    </section>
  );
}

function Facts({ c }: { c: MarketCard }) {
  const m = COPY.market;
  const B = m.browse;
  // 와이어플로우 "증권사 3"(D-LIVE-29): 기록한 날 · 올린 문서 · 필수 문서 · 마지막 올림(월-일 시:분:초)
  return (
    <dl className="mk-facts">
      <div className="mk-fact">
        <dt className="visually-hidden">{m.cmpRowDays}</dt>
        <dd><b className="num">{c.days === 0 ? m.factToday : t(m.factDays, { days: c.days.toLocaleString('ko-KR') })}</b><span>{c.days === 0 ? m.factTodaySub : B.statDays}</span></dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.cmpRowTotal}</dt>
        <dd><b className="num">{t(m.factTotal, { count: c.total })}</b><span>{m.cmpRowTotal}</span></dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.factReqSub}</dt>
        <dd><b className="num">{c.reqDone} / {c.reqTotal}</b><span>{B.colDocs}</span></dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.cmpRowLatest}</dt>
        <dd>
          <b className="num">{c.lastAt === null ? m.factLatestNone : agoText(c.lastAt, c.now)}</b>
          <span className="num">{c.lastAt === null ? B.statLast : `${B.statLast} · ${formatKst(c.lastAt).slice(5)}`}</span>
        </dd>
      </div>
    </dl>
  );
}

function Mark({ on }: { on: boolean }) {
  return on
    ? <span className="mk-mark mk-mark-on" aria-hidden="true"><CheckIcon size={11} strokeWidth={3} /></span>
    : <span className="mk-mark mk-mark-off" aria-hidden="true" />;
}

function Required({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  const c = v.card;
  return (
    <section id="required" className="mk-sec" aria-labelledby="mk-req-h">
      <div className="mk-sec-head">
        <h2 id="mk-req-h" className="mk-h2">{m.reqTitle} <span className="num mk-h2-sub">{t(m.reqCount, { total: c.reqTotal, done: c.reqDone })}</span></h2>
        <p>{t(m.reqLead, { category: categoryLabel(c.category) })}</p>
      </div>
      <ul className="mk-panel mk-req-list" data-testid="required-docs">
        {v.required.map((r) => (
          <li key={r.docType} data-doc={r.docType} data-has={r.has ? 'true' : 'false'}>
            <Mark on={r.has} />
            <span className="mk-req-text">
              <span className="mk-req-name">{r.label} <span className="mk-req-state">{r.has ? m.reqOn : m.reqOff}</span></span>
              <span className="num mk-sub">{r.lastAt !== null ? t(m.reqNote, { date: kstDate(r.lastAt) }) : m.reqNoteNone}</span>
            </span>
          </li>
        ))}
      </ul>
      {v.extraDocs.length > 0 && <p className="mk-sub">{t(m.extraDocs, { docs: v.extraDocs.map((d) => d.label).join(m.listJoin) })}</p>}
      {c.mine && <Missing v={v} />}
    </section>
  );
}

/** 빠진 필수 문서 알림(live-demo D-LIVE-10): 내 자산일 때만, 줄마다 바로 올리기 */
function Missing({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  return (
    <div className="mk-panel mk-missing" data-testid="missing-docs" data-count={v.missing.length}>
      <p className="mk-record-title">{m.missingTitle}</p>
      {v.missing.length === 0 ? <p className="mk-sub">{m.missingNone}</p> : (
        <>
          <p className="mk-sub">{m.missingLead}</p>
          <ul className="mk-missing-list">
            {v.missing.map((r) => (
              <li key={r.docType} data-doc={r.docType}>
                <Mark on={false} />
                <span className="mk-req-name">{r.label}</span>
                <Link href={uploadHref(v.card.asset, r.docType)} className="mk-line-btn" aria-label={t(COPY.holder.reqUploadAria, { doc: r.label })}>{COPY.holder.reqUpload}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function DocRows({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  return (
    <section id="records" className="mk-sec" aria-labelledby="mk-docs-h">
      <div className="mk-sec-head">
        <h2 id="mk-docs-h" className="mk-h2">{m.docsTitle}</h2>
        <p>{m.docsLead}</p>
      </div>
      <div className="mk-panel mk-docrows">
        <div className="mk-legend">
          <span><span className="mk-bar mk-bar-on mk-lg" aria-hidden="true" />{m.legendOn}</span>
          <span><span className="mk-bar mk-bar-off mk-lg" aria-hidden="true" />{m.legendOff}</span>
        </div>
        {v.docRows.map((d) => (
          <div key={d.docType} className="mk-docrow">
            <div className="mk-docrow-name">
              <span className="mk-strong">{d.label}</span>
              <span className="num mk-sub">{t(m.docCount, { count: d.count })}</span>
            </div>
            <div className="mk-docrow-strip">
              {d.strip && <MonthBars size="lg" strip={d.strip} label={t(m.docStripLabel, { doc: d.label, months: d.strip.cells.length, on: d.strip.on })} />}
              <span className="num mk-docrow-hint">{d.strip ? stripHint(d.strip) : t(m.docDates, { dates: d.dates.map(kstDate).join(m.listJoin) })}</span>
            </div>
            <div className="mk-docrow-latest">
              <span className="mk-sub">{m.docLatest}</span>
              <span className="num mk-strong">{kstDate(d.lastAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 문서별 올린 기록(live-demo D-LIVE-12 → 17): 한 번 서류는 있음/없음, 달마다 서류는 칸 하나가 한 달. 모의 이력은 점선 + "모의" */
function DocDays({ v }: { v: AssetDetailView }) {
  const G = COPY.market.grass;
  const c = v.card;
  const mock = useMemo(() => mockHistoryFor(c.name, c.now), [c.name, c.now]);
  const once = useMemo(() => docOnceRows(v.records, mock, v.required.map((r) => r.docType)), [v.records, mock, v.required]);
  const monthly = useMemo(() => docMonthRows(v.records, mock, c.now), [v.records, mock, c.now]);
  const anyMock = once.some((r) => r.mock) || monthly.some((r) => r.cells.some((x) => x.mock));
  return (
    <section className="mk-sec" aria-labelledby="mk-dd-h" data-testid="doc-days" data-mock={anyMock ? 'true' : 'false'}>
      <div className="mk-sec-head">
        <h2 id="mk-dd-h" className="mk-h2">{G.title} {anyMock && <span className="mk-mock-mark" data-testid="mock-mark">{COPY.market.interest.mockTag}</span>}</h2>
        <p>{G.lead}</p>
      </div>
      <div className="mk-panel mk-dd">
        <h3 className="mk-dd-h3">{G.onceTitle}</h3>
        <ul className="mk-dd-once" data-testid="doc-once">
          {once.map((r) => (
            <li key={r.docType} data-doc={r.docType} data-has={r.count > 0 ? 'true' : 'false'}>
              <Mark on={r.count > 0} />
              <span className="mk-dd-name">{docLabel(r.docType)}</span>
              <span className="num mk-sub">
                {r.lastAt === null ? G.onceNone : t(r.count > 1 ? G.onceHasMany : G.onceHas, { date: kstDate(r.lastAt), count: r.count })}
                {r.mock && <span className="mk-mock-mark">{COPY.market.interest.mockTag}</span>}
              </span>
            </li>
          ))}
        </ul>
        <h3 className="mk-dd-h3">{G.monthlyTitle} <span className="mk-sub">{t(G.monthlyLead, { months: MONTHLY_MONTHS })}</span></h3>
        {monthly.length === 0 ? <p className="mk-sub">{G.monthlyEmpty}</p> : (
          <div className="mk-dd-scroll" data-testid="doc-monthly">
            {monthly.map((r) => (
              <div key={r.docType} className="mk-dd-row" data-doc={r.docType}>
                <span className="mk-dd-name">{docLabel(r.docType)}</span>
                <ol className="mk-dd-cells" aria-label={docLabel(r.docType)}>
                  {r.cells.map((x) => {
                    const label = t(x.mock ? G.cellMock : G.cell, { year: x.y, month: x.m, doc: docLabel(r.docType), state: G.state[x.state] });
                    return (
                      <li key={`${x.y}-${x.m}`} className="mk-dd-month">
                        <span className="mk-dd-cell" data-state={x.state} data-mock={x.mock ? 'true' : undefined} title={label} aria-hidden="true" />
                        <span className="num mk-dd-m" aria-hidden="true">{x.m}</span>
                        <span className="visually-hidden">{label}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        )}
        <p className="mk-dd-legend">
          <span><i className="mk-dd-cell" data-state="on" aria-hidden="true" />{t(G.legendOn, { days: ON_TIME_DAYS })}</span>
          <span><i className="mk-dd-cell" data-state="uploaded" aria-hidden="true" />{G.legendUploaded}</span>
          <span><i className="mk-dd-cell" data-state="late" aria-hidden="true" />{t(G.legendLate, { days: ON_TIME_DAYS })}</span>
          <span><i className="mk-dd-cell" data-state="none" aria-hidden="true" />{G.legendNone}</span>
          {anyMock && <span><i className="mk-dd-cell" data-state="on" data-mock="true" aria-hidden="true" />{G.legendMock}</span>}
        </p>
        {anyMock && <p className="mk-sub">{G.mockNote}</p>}
      </div>
    </section>
  );
}
function Ledger({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  const [all, setAll] = useState(false);
  const shown = all ? v.records : v.records.slice(0, FIRST_RECORDS);
  return (
    <section id="ledger" className="mk-sec" aria-labelledby="mk-ledger-h">
      <div className="mk-sec-head">
        <h2 id="mk-ledger-h" className="mk-h2">{m.ledgerTitle}</h2>
        <p>
          {m.ledgerLead} <strong>{m.ledgerSolana}</strong>{m.ledgerSolanaNote} {WEB_CONFIG.addresses.cluster === 'devnet' ? m.ledgerDevnet : m.ledgerLocal}
        </p>
        <Link href="/verify" className="mk-panel mk-verify-link" data-testid="verify-link">
          <FileText size={24} aria-hidden="true" />
          <span className="mk-verify-text"><strong>{m.verifyTitle}</strong><span>{m.verifyLead}</span></span>
          <span className="mk-verify-go">{m.verifyOpen}</span>
        </Link>
      </div>
      <div className="mk-panel mk-upgrade" data-testid="asset-upgrade" data-authority={v.upgrade.authority ?? ''} data-check={v.chainCheck}>
        <p className="mk-record-title">{m.upgradeTitle}</p>
        <p className="mk-record-lead">{m.upgradeLead}</p>
        <dl className="mk-record-dl">
          <div><dt>{m.upgradeTitle}</dt><dd className="mk-mono" title={v.upgrade.authority ?? undefined}>{v.upgrade.text}</dd></div>
          <div><dt>{`${m.upgradeTimeLabel} ${COPY.common.kst}`}</dt><dd className="num">{v.upgrade.timeText}</dd></div>
        </dl>
        <a href={v.upgrade.explorer} target="_blank" rel="noopener noreferrer" className="mk-sol">
          {m.upgradeOpen} <span aria-hidden="true">↗</span>
        </a>
      </div>
      <p className="mk-sub mk-src-help" data-testid="doc-source-help">{m.docSource.help}</p>
      <ol className="mk-records">
        {shown.map((r) => (
          <li key={r.address} className="mk-panel mk-record" data-record={r.address}>
            <p className="mk-record-title">{t(m.recordTitle, { doc: r.label })} <span className="mk-sub">{t(m.recordSeq, { seq: r.seq })}</span></p>
            <p className="mk-src" data-src={r.source} data-testid="record-source">
              <i aria-hidden="true" /><span className="visually-hidden">{m.docSource.label}: </span>{m.docSource[r.source]}
            </p>
            {r.notes.length > 0 && (
              <ul className="mk-record-notes">
                {r.notes.map((n) => <li key={n} data-testid="record-note">{n}</li>)}
              </ul>
            )}
            <p className="mk-record-lead">{m.recordLead}</p>
            <dl className="mk-record-dl">
              <div><dt>{m.recordFp}</dt><dd className="mk-mono" title={r.docHash}>{r.shortHash}</dd></div>
              <div><dt>{m.recordNo}</dt><dd className="mk-mono" title={r.address}>{r.short}</dd></div>
              <div><dt>{m.recordTime}</dt><dd className="num">{formatKst(r.createdAt)}</dd></div>
            </dl>
            <a
              href={r.explorer}
              target="_blank"
              rel="noopener noreferrer"
              className="mk-sol"
              data-testid="explorer-link"
              aria-label={t(m.solanaAria, { doc: r.label, seq: r.seq })}
            >
              {m.solana} <span aria-hidden="true">↗</span>
            </a>
          </li>
        ))}
      </ol>
      {!all && v.records.length > FIRST_RECORDS && (
        <button type="button" className="mk-line-btn mk-self-start" onClick={() => setAll(true)}>{m.moreRecords}</button>
      )}
    </section>
  );
}

function Contact({ card, onNote, onFull }: { card: MarketCard; onNote(t: string): void; onFull(): void }) {
  const m = COPY.market;
  const api = useSourcing();
  const { signer } = useAccount();
  const [original, setOriginal] = useState(true);
  const [keyReady, setKeyReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const noKey = original && !signer;
  const send = async () => {
    if (busy || (original && (!signer || !keyReady))) return;
    setBusy(true);
    try {
      let encKey: { encPubkey: Uint8Array; encPubkeySig: Uint8Array } | undefined;
      if (original && signer) {
        // 암호화 공개키를 이 증권사의 브라우저 서명 열쇠로 서명(열쇠는 EncKeyStep이 이미 보관함. 그사이 지워졌으면 사본 없이 새로 만들지 않고 멈춤)
        const { spki, sig } = await ensureEncKey(signer, indexedDbKeyStore(), async () => { throw new Error('key-missing'); });
        encKey = { encPubkey: spki, encPubkeySig: sig };
      }
      await api.requestContact(card.asset, encKey);
      setSent(true);
      onNote(m.contactSent);
    } catch (e) {
      onNote(e instanceof EncKeySignFailedError ? COPY.handoff.signFailed
        : e instanceof SigCheckUnavailableError ? COPY.handoff.signCheckUnavailable
        : e instanceof Error && e.message === 'key-missing' ? COPY.handoff.keyMissingNow : uiErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section id="contact" className="mk-panel mk-contact" aria-labelledby="mk-contact-h">
      <h2 id="mk-contact-h">{m.contactTitle}</h2>
      <p className="mk-sub">{m.contactLead}</p>
      <label className="mk-contact-opt">
        <input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />
        <span><strong>{m.contactOriginal}</strong><span className="mk-sub">{m.contactOriginalSub}</span></span>
      </label>
      {original && signer && <EncKeyStep key={signer.address} wallet={signer.address} onReady={setKeyReady} />}
      {original && signer && (
        <div className="mk-note" data-testid="contact-signer">
          <p>{m.contactKeyLabel} <span className="mk-mono" title={signer.address}>{shortAddr(signer.address)}</span></p>
          <p className="mk-sub">{m.contactKeyNote}</p>
        </div>
      )}
      {noKey && <p className="mk-note" role="status" data-testid="contact-need-key">{m.contactNeedKey}</p>}
      {sent ? (
        <>
          {/* 와이어플로우 "요청 보낸 뒤"(D-LIVE-30): 먹색 안내 칸 + "내 소싱 열기". 연락 요청은 서버로 보내는 일이라 체인 거래의 세 단계는 보이지 않음 */}
          <p className="dv-sent" role="status" data-testid="contact-request-sent">
            <strong>{m.contactSentTitle}</strong>
            <span>{m.contactSent}</span>
          </p>
          <Link href="/sourcing" className="mk-main-btn mk-block">{m.contactSeeMine}</Link>
        </>
      ) : (
        <button type="button" className="mk-main-btn mk-block" data-testid="contact-request-button" disabled={busy || noKey || (original && !keyReady)} onClick={send}>{m.contactCta}</button>
      )}
      <div className="dv-act-row" data-testid="asset-actions">
        <SaveButton asset={card.asset} name={card.name} onNote={onNote} big />
        <CompareButton asset={card.asset} name={card.name} onFull={onFull} big />
      </div>
    </section>
  );
}

function Checklist({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  return (
    <section className="mk-panel mk-look" aria-labelledby="mk-look-h">
      <div>
        <h2 id="mk-look-h">{m.lookTitle}</h2>
        <p className="mk-sub">{m.lookLead}</p>
      </div>
      <ul>
        {v.checklist.map((x) => (
          <li key={x.q}>
            <label>
              <input type="checkbox" />
              <span><strong>{x.q}</strong><span className="num mk-sub">{x.fact}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
