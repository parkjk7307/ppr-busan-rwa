'use client';
// 둘러보기의 가운데 칸("세 칸 작업대", live-demo 브랜치, DECISIONS D-LIVE-23, 사용자 결정 2026-12-08). 표에서 고른 자산을 자리를 옮기지 않고 살펴봄.
// - 사실만: 종류·지역·회사, 이름, 며칠째 기록·필수 문서 올라온 수·마지막 올림, 달마다 올린 기록(노선), 연락 전에 볼 서류(FactLines), 필수 문서별 있음/없음, 서류 출처 한 줄
// - 고른 탭에 든 까닭이 있으면 이름 아래 한 줄(남은 문서, 겹치는 조건). 모의 이력 때문이면 "모의" 표시
// - 승인된 증권사: 연락 요청하기(자산 상세의 연락 칸으로 감. 서명·보내기·확정 세 단계는 그 화면에서) · 저장하기 · 비교 · 자세히 보기. 그 밖: 자세히 보기만. 내 자산이면 "올리러 가기"
// - 고른 자산이 바뀌면 칸이 옆에서 들어오고 노선의 역이 차례로 채워짐. 첫 화면에서는 움직이지 않음, 줄이기 설정이면 바로 바뀜
// - 와이어플로우 "증권사 2 둘러보기"의 가운데 칸에 맞춤(D-LIVE-26): 머리 한 줄, 수 셋, "최근 12달 가운데 N달 올림" + 노선, 연락 전에 볼 서류, 필수 문서(올린 달), 단추. 모의 이력이 섞이면 아래에 한 줄
// - 이름표: asset-preview(data-asset), preview-detail, preview-contact, preview-note, preview-mock-note, mine-mark, mock-mark
import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { requiredDocs } from '@ppr/core';
import { COPY, t } from '../../lib/copy';
import { agoText, categoryLabel, docLabel, kstMonth, type MarketCard } from '../../lib/market-view';
import { lineStyle } from '../../lib/category-line';
import type { TabNote } from '../../lib/browse-tabs';
import { EASE, MOTION, play } from '../../lib/motion';
import { CompareButton, SaveButton } from './CardActions';
import { FactLines } from './FactLines';
import { LineBadge, StationLine, StationMonths } from './LineMark';
import { lineStripOf } from '../../lib/line-strip';

const M = COPY.market;
const B = COPY.market.browse;

export function AssetPreview({ card, note, onNote, onFull }: { card: MarketCard | null; note: TabNote | undefined; onNote(text: string): void; onFull(): void }) {
  const body = useRef<HTMLDivElement | null>(null);
  const pane = useRef<HTMLElement | null>(null);
  const shownFor = useRef<string | null>(null);
  const asset = card?.asset ?? null;
  useLayoutEffect(() => {
    const before = shownFor.current;
    shownFor.current = asset;
    // 첫 화면(앞서 고른 것이 없음)에서는 걸지 않음
    if (before === null || asset === null || before === asset) return;
    if (pane.current) pane.current.scrollTop = 0;
    play(body.current, [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.paneIn, easing: EASE });
  }, [asset]);

  if (!card) {
    return (
      <aside ref={pane} className="bw-pane" aria-label={B.paneLabel} data-testid="asset-preview">
        <p className="bw-pane-empty">{B.paneEmpty}</p>
      </aside>
    );
  }
  const can = (a: 'contact' | 'save' | 'compare') => card.actions.includes(a);
  const href = `/asset/${card.asset}`;
  const has = new Set(card.uploadedRequired);
  const line = lineStripOf(card);
  // 필수 문서마다 마지막으로 올린 달(연.월)
  const lastOf = new Map<number, number>();
  for (const d of card.docTimes) lastOf.set(d.docType, Math.max(lastOf.get(d.docType) ?? 0, d.at));
  const when = (docType: number) => {
    const at = lastOf.get(docType);
    if (at === undefined) return null;
    const { y, m } = kstMonth(at);
    return t(B.docWhen, { yy: String(y).slice(2), mm: String(m).padStart(2, '0') });
  };
  return (
    <aside ref={pane} className="bw-pane" aria-label={B.paneLabel} data-testid="asset-preview" data-asset={card.asset} style={lineStyle(card.category)}>
      <div ref={body} className="bw-pane-in">
        <p className="bw-pane-head">
          <LineBadge category={card.category} />
          <strong>{categoryLabel(card.category)}</strong>
          <span className="bw-pane-meta">
            · <span data-user-text="">{card.region}</span> · <span data-user-text="">{card.holderName ?? M.holderUnknown}</span>
          </span>
          {card.mine && <span className="mk-mine" data-testid="mine-mark">{M.mine}</span>}
        </p>
        <h2 className="bw-pane-name" data-user-text="" title={card.asset}>{card.name}</h2>
        {note?.line && <p className="bw-pane-note num" data-testid="preview-note">{note.line}</p>}

        <dl className="bw-stats num">
          <div>
            <dd>{card.days === 0 ? M.factToday : t(M.factDays, { days: card.days.toLocaleString('ko-KR') })}</dd>
            <dt>{B.statDays}</dt>
          </div>
          <div>
            <dd>{card.reqDone} / {card.reqTotal}</dd>
            <dt>{B.colDocs}</dt>
          </div>
          <div>
            <dd>{card.lastAt === null ? M.factLatestNone : agoText(card.lastAt, card.now)}</dd>
            <dt>{B.statLast}</dt>
          </div>
        </dl>

        <h3 className="bw-sec">{t(B.monthsOf, { months: line.cells.length, on: line.on })}</h3>
        <div className="bw-pane-line">
          <StationLine category={card.category} strip={line} big playKey={card.asset} />
          <StationMonths strip={line} />
        </div>

        <FactLines card={card} />

        <h3 className="bw-sec">{t(M.reqLine, { total: card.reqTotal, done: card.reqDone })}</h3>
        <ul className="bw-docs num">
          {requiredDocs(card.category).map((d) => (
            <li key={d} data-has={has.has(d) ? 'true' : 'false'}>
              <i className="bw-st" data-on={has.has(d) ? 'true' : 'false'} aria-hidden="true" />
              <span aria-hidden="true">{docLabel(d)}</span>
              <span className="bw-doc-when" aria-hidden="true">{has.has(d) ? when(d) : M.reqOff}</span>
              <span className="visually-hidden">{t(has.has(d) ? B.docsOn : B.docsOff, { doc: docLabel(d) })}</span>
            </li>
          ))}
        </ul>
        {line.mock && <p className="bw-pane-foot" data-testid="preview-mock-note"><span className="mk-mock-mark" data-testid="mock-mark">{M.interest.mockTag}</span>{B.mockFoot}</p>}

        <div className="bw-acts">
          {can('contact') && <Link href={`${href}#contact`} className="mk-main-btn bw-act-main" data-testid="preview-contact">{M.contactCta}</Link>}
          {card.mine && <Link href="/holder/upload" className="mk-main-btn bw-act-main">{M.goUpload}</Link>}
          <div className="bw-act-row">
            {can('save') && <SaveButton asset={card.asset} name={card.name} onNote={onNote} big category={card.category} />}
            {can('compare') && <CompareButton asset={card.asset} name={card.name} onFull={onFull} big />}
            <Link href={href} className={can('contact') || card.mine ? 'mk-line-btn' : 'mk-main-btn bw-act-main'} data-testid="preview-detail">{B.detail}</Link>
          </div>
        </div>
      </div>
    </aside>
  );
}
