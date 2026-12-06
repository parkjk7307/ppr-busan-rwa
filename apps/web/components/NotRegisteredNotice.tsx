// 등록된 보유자가 아닌 지갑에 등록 단추·화면 대신 보이는 안내(ADR-0004, 4번 탭 SCR-05, 계획 "본인 확인과 역할").
// SCR-04·SCR-05가 함께 씀. 먹색 글자 + 테두리 상자 + 아이콘(DR-12, 색만으로 나타내지 않음)
import AlertCircle from '@neaticons/react/sharp-stroke/alert-circle';
import { COPY } from '../lib/copy';

export function NotRegisteredNotice() {
  return (
    <div className="notice-box" data-testid="not-registered-notice" role="status">
      <AlertCircle size={18} aria-hidden="true" />
      <div>
        <p className="notice-title">{COPY.common.notRegistered}</p>
        <p>{COPY.common.notRegisteredHint}</p>
      </div>
    </div>
  );
}
