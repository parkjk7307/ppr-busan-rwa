// 상태 표시 (4번 탭 3.2절): 색만으로 구분하지 않고 글자와 칸의 모양을 함께 씀
import { FLAG_TEXT } from "@/lib/messages";

export type Shape = "filled" | "outline" | "dashed" | "diamond";

export function StatusBadge({ text, shape, testId, value }: { text: string; shape: Shape; testId?: string; value?: string }) {
  const mark = shape === "filled" ? "■" : shape === "outline" ? "□" : shape === "dashed" ? "▢" : "◆";
  return (
    <span className={`badge badge-${shape}`} data-testid={testId} data-status={value ?? text}>
      <span className="badge-mark" aria-hidden>{mark}</span>
      {text}
    </span>
  );
}

/** 기록에 덧붙는 표시 (해지된 보유자, 유출 분쟁, 닫힌 기록) */
export function FlagBadges({ flags }: { flags: string[] }) {
  return (
    <>
      {flags.map((f) => (
        <StatusBadge key={f} text={FLAG_TEXT[f] ?? f} shape="diamond" value={f} />
      ))}
    </>
  );
}
