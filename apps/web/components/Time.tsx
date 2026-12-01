// 시각 표시 (4번 탭 3.4절): 한국 시각으로 초까지. 체인의 시계라는 것을 도움말(title)에 밝힘
import { formatKst } from "@/lib/format";

export function Time({ sec, testId }: { sec: number | null | undefined; testId?: string }) {
  if (sec === null || sec === undefined) return <span className="muted">-</span>;
  return (
    <time className="time" dateTime={new Date(sec * 1000).toISOString()} title="한국 시각. 체인의 시계(블록 시각) 기준입니다" data-testid={testId}>
      {formatKst(sec)}
    </time>
  );
}
