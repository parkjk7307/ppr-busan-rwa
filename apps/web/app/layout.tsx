// 모든 화면의 틀 (7-2번 탭 V-01): 위쪽에 서비스 이름과 메뉴, 아래쪽에 모의 띠
import type { Metadata } from "next";
import type { ReactNode } from "react";
// 글꼴: Pretendard(OFL-1.1)를 npm 꾸러미 pretendard에서 직접 실어 옴. 글자 범위별로 나뉜 파일이라 쓰는 글자의 조각만 받는다.
// next build가 글꼴 파일을 _next/static/media로 복사하므로 정적 내보내기(output: "export")에서도 바깥 주소에 기대지 않는다.
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/Header";
import { MockBanner } from "@/components/MockBanner";

export const metadata: Metadata = {
  title: "자산이력 플랫폼 (모의)",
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
