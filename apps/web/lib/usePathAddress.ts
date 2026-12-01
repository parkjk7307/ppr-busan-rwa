"use client";
// /asset/<주소>, /record/<주소>의 주소를 읽음.
// 정적 내보내기(REQ-N-05)에서는 주소마다 파일을 미리 만들 수 없어 "_" 한 장만 만들고, 배포하는 쪽이 /asset/* 를 그 파일로 돌려준다
// (apps/web/scripts/serve-out.mjs). 그래서 경로의 매개변수 대신 브라우저의 실제 주소 줄에서 읽는다.
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export function usePathAddress(prefix: "asset" | "record"): string | null {
  const pathname = usePathname();
  const [addr, setAddr] = useState<string | null>(null);
  useEffect(() => {
    const parts = window.location.pathname.split("/").filter(Boolean);
    const i = parts.indexOf(prefix);
    const seg = i >= 0 ? parts[i + 1] : undefined;
    setAddr(seg && seg !== "_" ? decodeURIComponent(seg) : null);
  }, [pathname, prefix]);
  return addr;
}
