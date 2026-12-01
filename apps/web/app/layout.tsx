// 모든 화면의 틀 (7-2번 탭 V-01): 위쪽에 서비스 이름과 메뉴, 아래쪽에 모의 띠
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/Header";
import { MockBanner } from "@/components/MockBanner";

export const metadata: Metadata = {
  title: "실적증명 플랫폼 (모의)",
  description: "누가 언제 무엇을 기록했는지 체인에서 확인합니다. 개발망에서 모의 자료로 동작 중입니다.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <Providers>
          <Header />
          <main className="page">{children}</main>
          <MockBanner />
        </Providers>
      </body>
    </html>
  );
}
