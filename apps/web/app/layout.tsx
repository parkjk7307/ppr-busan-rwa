// 모든 화면의 바탕(P3-04: 서버 기능을 쓰지 않음). 틀은 components/AppShell, 지갑·역할은 components/WalletProvider
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { COPY } from '../lib/copy';
import { AppShell } from '../components/AppShell';
import { WalletProvider } from '../components/WalletProvider';
import { AccountProvider } from '../components/AccountProvider';
// 한글 본문 글꼴: npm 꾸러미 pretendard 1.3.9(OFL-1.1, 라이선스는 app/fonts/LICENSE-Pretendard.txt). 글자 범위별로 나뉜 가변 글꼴을 빌드가 묶음
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
// 스타일 들여오는 차례(D 단계 Task 1, DR-25. 옛 legacy.css는 D Task 9에서 지움): 토큰 → 바탕 → 틀 → 공용 → 화면별(styles/screens/, 화면 작업이 더함)
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/shell.css';
import '../styles/ui.css';
import '../styles/screens/search.css';
import '../styles/screens/asset.css';
import '../styles/screens/record.css';
import '../styles/screens/verify.css';
import '../styles/screens/upload.css';
import '../styles/screens/holder.css';
import '../styles/screens/admin.css';
import '../styles/screens/requests.css';
import '../styles/screens/account.css';
import '../styles/screens/market.css';
import '../styles/screens/browse.css';
import '../styles/screens/sourcing.css';
import '../styles/screens/holder-v2.css';
import '../styles/screens/check.css';
import '../styles/screens/demo.css';
import '../styles/screens/line-theme.css';

export const metadata: Metadata = {
  title: COPY.market.brand,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <AccountProvider>
          <WalletProvider>
            <AppShell>{children}</AppShell>
          </WalletProvider>
        </AccountProvider>
      </body>
    </html>
  );
}
