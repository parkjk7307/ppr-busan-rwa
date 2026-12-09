'use client';
// 판단 재료 세 줄(live-demo 브랜치에만, DECISIONS D-LIVE-7, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖). 자산 카드와 자산 상세 위쪽에서 같이 씀.
// - 돈이 나오는 곳 / 이미 걸린 권리 / 소유. 서류 유무와 날짜만, 없는 줄도 "없음"으로 보임. 글자 + 칸 모양(있음 = 채운 네모, 없음 = 테두리 네모)
// - 시연 자산은 모의 이력(lib/mock-history.ts)을 더해 채움. 그때는 "모의" 표시와 안내 한 줄
// - 이름표: fact-lines(data-mock), fact-line(data-kind, data-has)
import { COPY } from '../../lib/copy';
import { factLines } from '../../lib/fact-lines';
import { mockHistoryFor } from '../../lib/mock-history';
import type { MarketCard } from '../../lib/market-view';

const F = COPY.market.facts;

export function FactLines({ card, wide = false }: { card: MarketCard; wide?: boolean }) {
  const f = factLines(card.category, card.docTimes, mockHistoryFor(card.name, card.now));
  const rows = [['earns', F.earnsLabel, f.earns], ['rights', F.rightsLabel, f.rights], ['owner', F.ownerLabel, f.owner]] as const;
  return (
    <div className={`mk-factlines${wide ? ' mk-factlines-wide' : ''}`} data-testid="fact-lines" data-mock={f.mock ? 'true' : 'false'}>
      <p className="mk-factlines-title">
        {F.title}
        {f.mock && <span className="mk-mock-mark" data-testid="mock-mark">{COPY.market.interest.mockTag}</span>}
      </p>
      <dl>
        {rows.map(([kind, label, line]) => (
          <div key={kind} className="mk-factline" data-testid="fact-line" data-kind={kind} data-has={line.has ? 'true' : 'false'}>
            <dt><i aria-hidden="true" />{label}</dt>
            <dd className="num">{line.text}</dd>
          </div>
        ))}
      </dl>
      {f.mock && <p className="mk-factlines-note">{F.mockNote}</p>}
      {wide && <p className="mk-factlines-note">{F.note}</p>}
    </div>
  );
}
