'use client';
// "이게 뭐예요?"(D 단계 Task 2, 설계서 4절 도움말, 계획 DR-13). 화면마다 하나: 머리 요약 아래 조용한 단추(what-open)가 시트 what을 엶.
// 그 화면에 쓰는 COPY.help 글을 차례로 보임. 원래 용어(JARGON_WORDS)는 이 시트 안에서만(copy-rules)
import HelpCircle from '@neaticons/react/sharp-stroke/help-circle';
import { COPY } from '../../lib/copy';
import { Sheet, useSheet } from './Sheet';

export function WhatIsThis({ entries }: { entries: { title: string; text: string }[] }) {
  const sheet = useSheet('what');
  return (
    <>
      <button type="button" className="what-open" data-testid="what-open" {...sheet.openerProps}>
        <HelpCircle size={16} aria-hidden="true" />
        {COPY.ui.whatIsThis}
      </button>
      <Sheet name="what" open={sheet.open} onClose={sheet.hide} title={COPY.ui.whatIsThis}>
        <div className="what-list">
          {entries.map((e) => (
            <section key={e.title} className="what-entry">
              <h3>{e.title}</h3>
              <p>{e.text}</p>
            </section>
          ))}
        </div>
      </Sheet>
    </>
  );
}
