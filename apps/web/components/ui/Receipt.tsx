// 영수증(D 단계 Task 2, 시안 3, 계획 DR-19). 한 장(바탕 --paper, 아래 톱니). 위 → 안내 줄 → 지문 두 개 견줌 → 줄들. 사이는 점선.
// - 카드 안에 카드를 넣지 않음: 안내 줄도 상자 없이 아이콘 + 글(지휘 규칙 1)
// - printed가 참이면 나타날 때 240ms 위에서 아래로 펼침(data-printed, styles/ui.css), 줄이기 설정이면 흐리기만.
//   부르는 쪽은 사람이 맞춰 보기를 누른 뒤 나온 결과에만 printed를 켬(처음 그린 화면·다시 불러온 결과는 움직임 없음, D-180)
// - className은 바깥(예: e2e가 보는 .verify-outcome-box)
import type { ReactNode } from 'react';
import InfoCircle from '@neaticons/react/sharp-stroke/info-circle';
import { EqGlyph } from './EqMark';

export type ReceiptLine = { label: string; value: ReactNode; note?: string };

export function Receipt({ className, printed = false, top, caveat, compare, lines, children }: {
  className?: string;
  /** 사람이 누른 뒤 방금 나온 결과면 참(펼침 움직임). 기본은 거짓 */
  printed?: boolean;
  top: ReactNode;
  caveat?: ReactNode;
  compare?: { left: { label: string; value: ReactNode }; right: { label: string; value: ReactNode }; same: boolean };
  lines: ReceiptLine[];
  children?: ReactNode;
}) {
  return (
    <section className={className ? `receipt ${className}` : 'receipt'} data-printed={printed ? 'true' : undefined}>
      <div className="receipt-top">{top}</div>
      {caveat && (
        <div className="receipt-caveat">
          <InfoCircle size={18} aria-hidden="true" />
          <div>{caveat}</div>
        </div>
      )}
      {compare && (
        <div className="receipt-compare">
          <div className="receipt-fp">
            <span className="receipt-fp-label">{compare.left.label}</span>
            <span className="receipt-fp-value">{compare.left.value}</span>
          </div>
          <span className="receipt-op" aria-hidden="true">
            <EqGlyph same={compare.same} />
          </span>
          <div className="receipt-fp">
            <span className="receipt-fp-label">{compare.right.label}</span>
            <span className="receipt-fp-value">{compare.right.value}</span>
          </div>
        </div>
      )}
      {lines.length > 0 && (
        <dl className="receipt-lines">
          {lines.map((l) => (
            <div key={l.label}>
              <dt>{l.label}</dt>
              <dd>
                {l.value}
                {l.note && <small>{l.note}</small>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}
