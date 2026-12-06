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
// - 이름표: explorer-link, contact-request-button, mine-mark, asset-upgrade(data-authority, data-check: same·differs·unchecked)
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { isAddress } from '@solana/kit';
import ImageIcon from '@neaticons/react/sharp-stroke/image';
import CheckIcon from '@neaticons/react/sharp-stroke/check';
import FileText from '@neaticons/react/sharp-stroke/file-text';
import { COPY, t } from '../../../lib/copy';
import { fetchMarketAsset, judgeOnChain, type MarketEntry } from '../../../lib/assets';
import type { JudgeResultV2 } from '@ppr/judge';
import { agoText, categoryLabel, docLabel, stripHint, type MarketCard } from '../../../lib/market-view';
import { calendarDayText, calendarWeeks, dowText, reconcileWithChain, toAssetDetail, type AssetDetailView } from '../../../lib/asset-view';
import { formatKst, shortAddr } from '../../../lib/format';
import { WEB_CONFIG } from '../../../lib/config';
import { indexedDbKeyStore } from '@ppr/crypto';
import { ensureEncKey, EncKeySignFailedError, SigCheckUnavailableError } from '../../../lib/handoff';
import { uiErrorText } from '../../../lib/errors';
import { EncKeyStep } from '../../../components/EncKeyStep';
import { useSourcing } from '../../../components/useSourcing';
import { MonthBars } from '../../../components/market/MonthBars';
import { CompareButton, SaveButton } from '../../../components/market/CardActions';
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

      <Head v={v} firm={firm} holder={holder} onNote={setNote} onFull={() => setNote(COPY.market.trayFull)} />
      {note && <p className="mk-note" role="status">{note}</p>}

      <div className="mk-detail-cols">
        <div className="mk-detail-main">
          <Story v={v} />
          <Required v={v} />
          <DocRows v={v} />
          <Calendar v={v} />
          <Ledger v={v} />
        </div>
        <aside className="mk-detail-side" aria-label={COPY.market.lookTitle}>
          {firm && <Contact card={c} onNote={setNote} />}
          <Checklist v={v} />
        </aside>
      </div>
    </div>
  );
}

function Head({ v, firm, holder, onNote, onFull }: { v: AssetDetailView; firm: boolean; holder: boolean; onNote(t: string): void; onFull(): void }) {
  const c = v.card;
  return (
    <section className="mk-panel mk-head" aria-labelledby="mk-asset-h">
      <figure className="mk-photo">
        <ImageIcon size={40} aria-hidden="true" />
        <figcaption>{COPY.market.photoNone}</figcaption>
      </figure>
      <div className="mk-head-text">
        <div className="mk-head-tags">
          <span className="mk-tagx">{categoryLabel(c.category)}</span>
          <span className="mk-tagx" data-user-text="">{c.region}</span>
          <span className="mk-pill mk-pill-lg" title={c.asset}><i aria-hidden="true" /><span className="mk-mono">{t(COPY.market.code, { code: c.short })}</span></span>
          {c.mine && <span className="mk-mine" data-testid="mine-mark">{COPY.market.mine}</span>}
        </div>
        <div className="mk-head-title">
          <h1 id="mk-asset-h" data-user-text="">{c.name}</h1>
          <p className="mk-sub">{c.holderName ? <span data-user-text="">{t(COPY.market.holderLine, { name: c.holderName })}</span> : COPY.market.holderUnknown}</p>
        </div>
        {c.howItEarns && (
          <div className="mk-how">
            <span className="mk-how-q">{COPY.market.howTitle}</span>
            <span className="mk-how-a"><span data-user-text="">{c.howItEarns}</span> <span className="mk-how-by">{COPY.market.howByHolder}</span></span>
          </div>
        )}
        <Facts c={c} />
        <div className="mk-head-acts">
          {firm && <a href="#contact" className="mk-main-btn mk-grow">{COPY.market.contactCta}</a>}
          {firm && <CompareButton asset={c.asset} name={c.name} onFull={onFull} big />}
          {firm && <SaveButton asset={c.asset} name={c.name} onNote={onNote} big />}
          {c.mine && <Link href="/holder/upload" className="mk-main-btn">{COPY.market.goUpload}</Link>}
          {c.mine && <p className="mk-sub">{COPY.market.mineNote}</p>}
          {!firm && !holder && <p className="mk-sub mk-anon-inline">{COPY.market.anonNote}</p>}
        </div>
      </div>
    </section>
  );
}

function Facts({ c }: { c: MarketCard }) {
  const m = COPY.market;
  return (
    <dl className="mk-facts">
      <div className="mk-fact">
        <dt className="visually-hidden">{m.factDaysSub}</dt>
        <dd><b className="num">{c.days === 0 ? m.factToday : t(m.factDays, { days: c.days.toLocaleString('ko-KR') })}</b><span>{c.days === 0 ? m.factTodaySub : m.factDaysSub}</span></dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.cmpRowTotal}</dt>
        <dd><b className="num">{t(m.factTotal, { count: c.total })}</b><span>{t(m.factTotalSub, { month: c.thisMonth })}</span></dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.cmpRowLatest}</dt>
        <dd>
          <b className="num">{c.lastAt === null ? m.factLatestNone : agoText(c.lastAt, c.now)}</b>
          {c.lastAt !== null && <span className="num">{t(m.factLatestSub, { time: formatKst(c.lastAt).slice(5) })}</span>}
        </dd>
      </div>
      <div className="mk-fact">
        <dt className="visually-hidden">{m.factReqSub}</dt>
        <dd><b className="num">{t(m.factReq, { total: c.reqTotal, done: c.reqDone })}</b><span>{m.factReqSub}</span></dd>
      </div>
    </dl>
  );
}

function Story({ v }: { v: AssetDetailView }) {
  const c = v.card;
  const m = COPY.market;
  return (
    <section className="mk-sec" aria-labelledby="mk-story-h">
      <h2 id="mk-story-h" className="mk-h2">{m.storyTitle}</h2>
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
    </section>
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
    </section>
  );
}

function DocRows({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  return (
    <section className="mk-sec" aria-labelledby="mk-docs-h">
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

function Calendar({ v }: { v: AssetDetailView }) {
  const m = COPY.market;
  const c = v.card;
  const [doc, setDoc] = useState<number | null>(null);
  const weeks = useMemo(() => calendarWeeks(v.records, c.now, doc), [v.records, c.now, doc]);
  const [sel, setSel] = useState<string | null>(c.lastAt !== null ? kstDate(c.lastAt) : null);
  const selDay = weeks.flatMap((w) => w.days).find((d) => d.date === sel) ?? null;
  const DOW_ROW = [0, 2, 4, 6];
  return (
    <section className="mk-sec" aria-labelledby="mk-cal-h">
      <div className="mk-sec-head">
        <h2 id="mk-cal-h" className="mk-h2">{m.calTitle}</h2>
        <p>{m.calLead}</p>
      </div>
      <div className="mk-panel mk-cal">
        <div className="mk-fchips" role="group" aria-label={m.calFilterLabel}>
          <button type="button" className="mk-fchip" aria-pressed={doc === null} onClick={() => setDoc(null)}>{m.calAll}</button>
          {v.calendarDocTypes.map((d) => (
            <button key={d} type="button" className="mk-fchip" aria-pressed={doc === d} onClick={() => setDoc(d)}>{docLabel(d)}</button>
          ))}
        </div>
        <div className="mk-cal-scroll">
          <div className="mk-cal-grid">
            <div className="mk-cal-dows" aria-hidden="true">
              <span className="mk-cal-month" />
              {[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i}>{DOW_ROW.includes(i) ? dowText(i) : ''}</span>)}
            </div>
            {weeks.map((w) => (
              <div key={w.days[0]!.date} className="mk-cal-week">
                <span className="mk-cal-month" aria-hidden="true">{w.month ? t(m.calMonth, { month: w.month }) : ''}</span>
                {w.days.map((d) => {
                  const lv = d.count === 0 ? 'none' : d.count === 1 ? 'l1' : 'l2';
                  return d.future
                    ? <span key={d.date} className="mk-gc mk-gc-future" aria-hidden="true" />
                    : (
                      <button
                        key={d.date}
                        type="button"
                        className={`mk-gc mk-gc-${lv}`}
                        aria-pressed={sel === d.date}
                        aria-label={calendarDayText(d).label}
                        onClick={() => setSel(d.date)}
                      />
                    );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="mk-cal-legend">
          <span><span className="mk-gc mk-gc-none" aria-hidden="true" />{m.calLegend0}</span>
          <span><span className="mk-gc mk-gc-l1" aria-hidden="true" />{m.calLegend1}</span>
          <span><span className="mk-gc mk-gc-l2" aria-hidden="true" />{m.calLegend2}</span>
        </div>
        <div role="status" className="num mk-cal-sel">{selDay ? calendarDayText(selDay).selected : m.calPick}</div>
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
      <ol className="mk-records">
        {shown.map((r) => (
          <li key={r.address} className="mk-panel mk-record" data-record={r.address}>
            <p className="mk-record-title">{t(m.recordTitle, { doc: r.label })} <span className="mk-sub">{t(m.recordSeq, { seq: r.seq })}</span></p>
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

function Contact({ card, onNote }: { card: MarketCard; onNote(t: string): void }) {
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
        <p className="mk-note" role="status" data-testid="contact-request-sent">
          {m.contactSent} <Link href="/sourcing">{m.contactSeeMine}</Link>
        </p>
      ) : (
        <button type="button" className="mk-main-btn mk-block" data-testid="contact-request-button" disabled={busy || noKey || (original && !keyReady)} onClick={send}>{m.contactCta}</button>
      )}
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
