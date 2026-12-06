// 고르는 칸(D Task 9 다듬기). 진짜 <select>는 그대로(e2e가 selectOption을 거는 칸, 계획 Global Constraints "시험")이고
// 브라우저 기본 화살표만 감추고 Neat Icons의 아래 꺾쇠를 겹쳐 그림(DR-28 한 벌의 아이콘). 꺾쇠는 누름을 가로채지 않음(pointer-events: none)
import type { ComponentPropsWithRef } from 'react';
import ChevronDown from '@neaticons/react/sharp-stroke/chevron-down';

export function Select({ wrapClassName, ...props }: ComponentPropsWithRef<'select'> & { wrapClassName?: string }) {
  return (
    <span className={wrapClassName ? `select ${wrapClassName}` : 'select'}>
      <select {...props} />
      <ChevronDown size={16} aria-hidden="true" className="select-chev" />
    </span>
  );
}
