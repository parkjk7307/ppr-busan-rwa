'use client';
// 둘러보기 위에 바로 보이는 "비슷한 곳" 줄(live-demo 브랜치, DECISIONS D-LIVE-37, 사용자 결정 2026-12-09: 탭을 누르지 않아도 보이게).
// - 승인된 증권사에게만, "전체" 탭에서. 저장한 자산이 있으면 그것을 기준으로, 없으면 지금 고른 자산을 기준으로(lib/similar.ts similarStrip)
// - 자산을 평가하지 않음: 겹치는 사실(같은 자산 종류 · 같은 지역 · 둘 다 필수 문서를 모두 올림)만 세고, 줄마다 겹치는 사실과 무엇과 견줬는지를 글로 보임. 점수·순위 표시 없음
// - 줄에는 자산 종류·지역이 겹치는 것만 적음(이 줄에 드는 곳은 모두 필수 문서를 모두 올린 곳이라 그 말은 되풀이하지 않음. 전체 까닭은 title에)
// - 줄을 누르면 표의 줄과 같게: 넓은 화면은 가운데 칸에서 살펴보고, 좁은 화면은 자산 상세로 감
// - 이름표: similar-strip(data-basis), similar-item(data-asset), similar-more
import { useId } from 'react';
import Link from 'next/link';
import { COPY, t } from '../../lib/copy';
import { similarBasisText, similarFactsText, similarReasonText, type SimilarStrip as Strip } from '../../lib/similar';
import { PANE_QUERY } from './BrowseTable';
import { LineBadge } from './LineMark';

const S = COPY.market.similar;

export function SimilarStrip({ strip, total, onSelect, onMore }: {
  strip: Strip;
  /** "저장한 곳과 비슷" 탭에 든 수(저장한 자산 기준일 때 "모두 보기"에 씀) */
  total: number;
  onSelect(asset: string): void;
  onMore(): void;
}) {
  const headId = useId();
  const pick = (e: React.MouseEvent, asset: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (typeof window.matchMedia !== 'function' || !window.matchMedia(PANE_QUERY).matches) return;
    e.preventDefault();
    onSelect(asset);
  };
  return (
    <section className="bw-sim" data-testid="similar-strip" data-basis={strip.basis} aria-labelledby={headId}>
      <div className="bw-sim-head">
        <h2 id={headId}>{strip.basis === 'saved' ? S.stripSaved : S.stripPicked}</h2>
        {strip.basis === 'saved' && total > strip.items.length && (
          <button type="button" className="bw-sim-more" data-testid="similar-more" onClick={onMore}>{t(S.stripMore, { count: total })}</button>
        )}
      </div>
      <ul className="bw-sim-list">
        {strip.items.map((i) => {
          const why = similarReasonText(i, strip.basis);
          return (
            <li key={i.card.asset} data-testid="similar-item" data-asset={i.card.asset}>
              <LineBadge category={i.card.category} />
              <span className="bw-sim-text">
                <Link href={`/asset/${i.card.asset}`} className="bw-sim-name" data-user-text="" title={i.card.name} onClick={(e) => pick(e, i.card.asset)}>{i.card.name}</Link>
                <span className="bw-sim-why">{similarFactsText({ ...i, reasons: i.reasons.filter((r) => r.kind !== 'full') })}</span>
                <span className="bw-sim-from" data-user-text="" title={why}>{similarBasisText(i, strip.basis)}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="bw-sim-lead">{S.stripLead}</p>
    </section>
  );
}
