// 모의 띠(4번 탭 3.6절, 7-3번 4절 mock-banner, D 단계 DR-12·DR-14). 모든 화면 아래에 늘 보이고 움직이지 않으며 모든 층 위.
// 라이브 데모(live-demo 브랜치): 띠 끝에 데모 안내(/demo)로 가는 글(D-LIVE-4)
// 먹색 바탕 빗금 + 점선 "모의" 도장. 도장 글자는 data-label로 그려 띠의 글(COPY.common.mockBanner)과 섞이지 않음
import Link from 'next/link';
import { COPY } from '../lib/copy';

export function MockBanner() {
  return (
    <div className="mock-banner" role="note" data-testid="mock-banner">
      <span className="mock-stamp" data-label={COPY.common.mockPrefix} aria-hidden="true" />
      {COPY.common.mockBanner}
      <Link href="/demo" className="mock-link" data-testid="mock-demo-link">{COPY.demo.bannerLink}</Link>
    </div>
  );
}
