'use client';
// 서버에 닿지 않을 때 위쪽에 보이는 안내(4번 탭 3.5절, P3-24). 찾아보기와 원본 맞춰 보기는 공개 장부에서 직접 읽어 계속된다는 뜻.
// 먹색 글자 + 테두리 상자 + 아이콘(DR-12, 경고색 없음)
import AlertCircle from '@neaticons/react/sharp-stroke/alert-circle';
import { COPY } from '../lib/copy';

export function ServerBanner({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return (
    <div className="server-banner" role="status" data-testid="server-banner">
      <AlertCircle size={18} aria-hidden="true" />
      <span>{COPY.common.serverUnreachable}</span>
    </div>
  );
}
