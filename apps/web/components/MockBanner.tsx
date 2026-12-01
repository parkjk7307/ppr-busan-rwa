// 7-1번 탭 9.2절 components/MockBanner: 모든 화면의 아래쪽 띠 (4번 탭 3.6절, 7-2번 탭 V-01)
import { MOCK_BANNER } from "@/lib/messages";
import { AlertTriangle, Ico } from "./Icon";

export function MockBanner() {
  return (
    <div className="mock-banner" data-testid="mock-banner" role="note">
      <Ico icon={AlertTriangle} className="mock-mark" /> {MOCK_BANNER}
    </div>
  );
}
