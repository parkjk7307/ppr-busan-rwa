'use client';
// 펼쳐 보기(D 단계 Task 2, 계획 DR-02, 판정 PF-D3). <details data-disclosure={name}> + <summary>(58px, 돌아가는 아래 화살표 200ms).
// - 열렸을 때만 children()을 부름: 접힌 곳의 내용은 열 때만 그림(설계서 10.3). e2e는 openDetails(page, name)로 먼저 엶
// - summary는 글자나 요소(예: .out-of-rule-title 이름을 지키는 span, PF-D3). summaryClassName은 <summary>에, className은 <details>에
// - 여러 개를 한 장에 모으려면 감싸는 쪽이 .disclosure-list를 씀(카드 안에 카드를 넣지 않음)
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import ChevronDown from '@neaticons/react/sharp-stroke/chevron-down';

export function Disclosure({ name, summary, count, className, summaryClassName, defaultOpen = false, children }: {
  name: string;
  summary: ReactNode;
  count?: string;
  className?: string;
  summaryClassName?: string;
  defaultOpen?: boolean;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => setOpen(e.currentTarget.open);
  return (
    <details data-disclosure={name} className={className ? `disclosure ${className}` : 'disclosure'} open={open} onToggle={onToggle}>
      <summary className={summaryClassName ? `disclosure-summary ${summaryClassName}` : 'disclosure-summary'}>
        <span className="disclosure-label">
          {summary}
          {count !== undefined && <span className="disclosure-count">{count}</span>}
        </span>
        <ChevronDown className="disclosure-chevron" size={20} aria-hidden="true" />
      </summary>
      {open && <div className="disclosure-body">{children()}</div>}
    </details>
  );
}
