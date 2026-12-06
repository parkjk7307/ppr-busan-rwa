'use client';
// 끌어다 놓는 칸(D 단계 Task 5·6, 시안 2·3의 .drop). <label> 안의 진짜 파일 칸(e2e가 setInputFiles를 거는 칸, 계획 Global Constraints "시험").
// - 파일 칸은 칸 전체를 덮고 opacity 0(display: none·1px 잘라내기 금지): 누르면 고르기 창, 끌어다 놓으면 브라우저가 그 칸에 넣음(JS 끌기 처리 없음),
//   Tab으로 닿고 초점이 칸 테두리로 보임(:has(:focus-visible))
// - 점선 22px 모서리. 끌어 올리는 동안만 data-over(--accent-soft). 꺼지면 data-disabled
// - 파일 이름·사용자 글은 부르는 쪽이 data-user-text로 감쌈
// - size="sm"(D Task 9): 한 줄 높이의 작은 칸(아이콘 왼쪽, 글 오른쪽). 브라우저 기본 파일 칸("Choose File") 대신 쓰는 곳(꾸러미 합치기, 원본 따로 넣기). multiple은 여러 파일
import { forwardRef, useState, type ChangeEvent, type ReactNode } from 'react';
import Upload from '@neaticons/react/sharp-stroke/upload';

export const DropZone = forwardRef<HTMLInputElement, {
  testId: string;
  title: ReactNode;
  sub?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  accept?: string;
  multiple?: boolean;
  size?: 'sm';
  onChange(e: ChangeEvent<HTMLInputElement>): void;
}>(function DropZone({ testId, title, sub, disabled, busy, accept, multiple, size, onChange }, ref) {
  const [over, setOver] = useState(false);
  return (
    <label
      className="drop"
      data-size={size}
      data-over={over ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-busy={busy ? 'true' : undefined}
      onDragEnter={() => setOver(true)}
      onDragLeave={() => setOver(false)}
      onDrop={() => setOver(false)}
    >
      <input ref={ref} className="drop-input" type="file" data-testid={testId} disabled={disabled} accept={accept} multiple={multiple} onChange={onChange} />
      <span className="drop-ic" aria-hidden="true"><Upload size={size === 'sm' ? 20 : 24} /></span>
      <span className="drop-title">{title}</span>
      {sub && <span className="drop-sub">{sub}</span>}
    </label>
  );
});
