// 서버에 닿지 않을 때 위쪽에 보이는 문구 (4번 탭 3.5절, 7-2번 탭 3절)
import { ERR } from "@/lib/messages";

export function ServerDown() {
  return (
    <div className="alert alert-warn" role="alert" data-testid="server-down">
      <span aria-hidden>⚠ </span>{ERR.serverDown}
    </div>
  );
}

/** 오류 문구 한 줄 */
export function ErrorText({ text, testId }: { text: string | null; testId?: string }) {
  if (!text) return null;
  return (
    <p className="alert alert-error" role="alert" data-testid={testId}>
      <span aria-hidden>✕ </span>{text}
    </p>
  );
}
