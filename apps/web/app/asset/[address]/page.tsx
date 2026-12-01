// SCR-02 자산 상세 (/asset/[address], 7-1번 탭 9.1절)
import { AssetDetail } from "@/components/screens/AssetDetail";

/** 정적 내보내기용 자리 한 장. 실제 주소는 브라우저의 주소 줄에서 읽음 (lib/usePathAddress.ts) */
export function generateStaticParams() {
  return [{ address: "_" }];
}

export default function Page() {
  return <AssetDetail />;
}
