// 전달 상태(4번 SCR-06·08, 7-1번 14.4절, D-146): 올리지 않음 = 점선 테두리 칸, 올림 = 채운 칸, 받음 = 가운데 점 칸, 기한 지남 = 엑스 칸(글자와 함께, 색만으로 나타내지 않음).
// 기한(expiresAt)은 서버 값, 지금은 공개 장부 시계(handoffView). 받을 수 있는 동안은 기한을 한국 시각으로 함께 보임(D Task 8: "…까지 받을 수 있어요")
import { COPY, t } from '../lib/copy';
import { formatKst } from '../lib/format';
import { handoffView } from '../lib/handoff';
import type { HandoffInfo } from '../lib/api';

export function HandoffStateMark({ handoff, now }: { handoff: HandoffInfo | null; now: number | null }) {
  const view = handoffView(handoff, now);
  return (
    <>
      <span className="handoff-state" data-testid="handoff-state" data-state={view}>
        <span className="status-cell" aria-hidden="true" />
        {COPY.handoff.state[view]}
      </span>
      {view === 'uploaded' && handoff && (
        <span className="handoff-expires num">{t(COPY.handoff.expires, { time: `${formatKst(handoff.expiresAt)} ${COPY.ui.kstShort}` })}</span>
      )}
    </>
  );
}
