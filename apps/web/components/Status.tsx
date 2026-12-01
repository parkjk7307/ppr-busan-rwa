// 상태 표시 (4번 탭 3.2절): 색만으로 구분하지 않고 글자와 칸의 모양을 함께 씀.
// 모양은 칸의 테두리(채움·테두리만·점선·마름모 꼴 표시)이고, 아이콘(components/Icon.tsx의 STATUS_ICON)이 그 옆에 붙는다.
// 색 갈래(tone)는 보조다. 글자를 지우거나 색만 바꿔 상태를 나타내지 않는다(apps/web/DESIGN.md 3절).
import { FLAG_TEXT } from "@/lib/messages";
import { Ico, statusIcon } from "./Icon";

export type Shape = "filled" | "outline" | "dashed" | "diamond";

export function StatusBadge({ text, shape, testId, value }: { text: string; shape: Shape; testId?: string; value?: string }) {
  const { icon, tone } = statusIcon(value ?? text);
  return (
    <span className={`badge badge-${shape} tone-${tone}`} data-testid={testId} data-status={value ?? text}>
      <Ico icon={icon} className="badge-mark" />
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
