'use client';
// 모든 화면의 틀(D 단계 Task 1, 시안 1·3의 .topbar. 7-2번 V-01의 배치를 설계서 2026-12-05가 대신함).
// - 위쪽 틀(header.topbar): 서비스 이름 링크, 역할에 맞는 메뉴(RoleMenu, 4번 탭 1절), 지갑 자리(시험용 지갑 표시 + WalletControls)
//   유리처럼 비치고 붙어 다님. 폰은 이름·지갑 한 줄 + 메뉴 한 줄(옆으로 밀림), 데스크톱은 64px 한 줄(styles/shell.css)
// - 본문 자리 main.shell-main(e2e가 이 이름을 봄), 화면 아래 모의 띠(모든 층 위)
// - 시험용 지갑 빌드(P3-02)면 늘 "시험용 지갑" 표시(test-wallet-badge)
// - WalletProvider 안에서 씀(app/layout.tsx). 셋은 body의 바로 아래 자식(대조 확인서 인쇄 규칙이 나머지를 숨김)
// - 2판 S3: 승인된 증권사에게는 종(BellMenu, 앱 안 알림)이 계정 자리 앞에 있음
// - 2판 S2(캔버스 Main·Phone): 이름 "RWA장터" + 모의 도장(2026-12-06 이름 결정, DECISIONS D-NAME-1), 폰 아래 탭(PhoneTabs, 로그인 안 함·증권사일 때)
import type { ReactNode } from 'react';
import Link from 'next/link';
import { COPY } from '../lib/copy';
import { WEB_CONFIG } from '../lib/config';
import { MockBanner } from './MockBanner';
import { RoleMenu } from './RoleMenu';
import { WalletControls } from './WalletProvider';
import { AccountControls } from './AccountControls';
import { BellMenu } from './BellMenu';
import { PhoneTabs } from './market/PhoneTabs';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="topbar-brand">
            <span>{COPY.market.brand}</span>
            <span className="topbar-brand-mock">{COPY.common.mockPrefix}</span>
          </Link>
          <RoleMenu />
          <div className="topbar-wallet">
            {WEB_CONFIG.testWallet && (
              <span className="test-wallet-badge" data-testid="test-wallet-badge">{COPY.common.testWalletBadge}</span>
            )}
            <BellMenu />
            <AccountControls />
            <WalletControls />
          </div>
        </div>
      </header>
      <main className="shell-main">{children}</main>
      <MockBanner />
      <PhoneTabs />
    </>
  );
}
