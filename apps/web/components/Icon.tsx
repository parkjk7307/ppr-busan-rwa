// 아이콘 한곳 (apps/web/DESIGN.md 4절).
// - Neat Icons의 무료 아이콘만 npm 꾸러미 @neaticons/react(2.1.0, 무료판 201개, meta.json의 edition "free")에서 가져온다.
//   아이콘 SVG 파일을 저장소에 복사해 두지 않는다(무료 아이콘의 허락: "아이콘 묶음으로 다시 팔거나 다시 나눠 주지 말 것").
// - 아이콘은 늘 글자 옆에 붙는 꾸밈이다. aria-hidden으로 읽기 프로그램에서 빼고, 글자를 대신하지 않는다(4번 탭 3.2절: 상태는 글자 + 모양).
// - 상태와 아이콘의 짝은 STATUS_ICON 한곳에만 적는다. 화면마다 다르게 고르지 않는다.
// - 판단을 뜻하는 아이콘(Verified, Shield, Award, Star, ThumbsUp 등)은 쓰지 않는다(DEC-05, CLAUDE.md 5절: 평가·판단으로 읽히는 말과 표시를 쓰지 않음).
import type { ReactNode } from "react";
import {
  AlertCircle, AlertTriangle, Ban, Check, CheckCircle, Clock, Close, CloseCircle, Copy, Database, Download, Edit, ExternalLink,
  Files, Hourglass, Inbox, InfoCircle, Link as LinkIcon, Lock, Logout, Minus, Package, Printer, Refresh, Search, Send, Sync,
  Upload, User, UserGroup, Wallet, type NeatIcon,
} from "@neaticons/react";
// 채운 모양(rounded-solid): 거래 단계의 "끝남"과 대조 결과 "일치"처럼 채운 칸과 짝을 이루는 곳에만 씀
import { CheckCircle as CheckCircleSolid, CloseCircle as CloseCircleSolid } from "@neaticons/react/rounded-solid";

export {
  AlertCircle, AlertTriangle, Ban, Check, CheckCircle, Clock, Close, CloseCircle, Copy, Database, Download, Edit, ExternalLink,
  Files, Hourglass, Inbox, InfoCircle, LinkIcon, Lock, Logout, Minus, Package, Printer, Refresh, Search, Send, Sync,
  Upload, User, UserGroup, Wallet, CheckCircleSolid, CloseCircleSolid,
};

/** 글자 옆에 붙는 꾸밈 아이콘. 크기는 글자 크기를 따른다(1.1em) */
export function Ico({ icon: I, className }: { icon: NeatIcon; className?: string }) {
  return <I size="1.1em" strokeWidth={2} className={`icon${className ? ` ${className}` : ""}`} aria-hidden focusable="false" />;
}

/** 상태의 색 갈래 (globals.css의 --success, --warning, --danger, --info, --neutral). 색은 보조이고 글자와 모양이 먼저다 */
export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

/**
 * 상태 값(data-status에 들어가는 값) → 아이콘과 색 갈래.
 * 값은 화면이 이미 쓰는 것(4번 탭 3.2절, D-53, D-64, 7-1번 탭 14.4절)이고, 여기서 새 상태를 만들지 않는다.
 */
export const STATUS_ICON: Record<string, { icon: NeatIcon; tone: Tone }> = {
  // 주기와 기록의 상태 (4번 탭 3.2절, D-53)
  기록됨: { icon: Check, tone: "success" },
  none: { icon: Minus, tone: "neutral" }, // 기록 없음
  valid: { icon: Check, tone: "success" }, // 유효
  corrected: { icon: Edit, tone: "info" }, // 정정됨
  "RULE-03": { icon: Ban, tone: "danger" }, // 규칙 밖 (RULE-03)
  "RULE-04": { icon: Ban, tone: "danger" }, // 규칙 밖 (RULE-04)
  // 기록에 덧붙는 표시 (4번 탭 3.2절)
  revokedSigner: { icon: AlertCircle, tone: "warning" }, // 해지된 보유자
  leakDispute: { icon: AlertTriangle, tone: "danger" }, // 유출 분쟁
  closed: { icon: Lock, tone: "neutral" }, // 닫힌 기록
  // 원본 대조 결과 (4번 탭 SCR-03, SCR-09, D-64). "일치"는 안내 문장과 늘 함께 보인다
  일치: { icon: CheckCircleSolid, tone: "success" },
  불일치: { icon: CloseCircle, tone: "danger" },
  "원본 못 받음": { icon: Inbox, tone: "warning" },
  "원본 없음": { icon: Minus, tone: "neutral" },
  // 다시 계산 (7-1번 탭 9.3절)
  same: { icon: Check, tone: "success" }, // 같음
  different: { icon: AlertTriangle, tone: "danger" }, // 다름
  // 접촉 요청 (7-1번 탭 14.4절)
  pending: { icon: Hourglass, tone: "neutral" }, // 대기
  approved: { icon: Check, tone: "success" }, // 승인됨
  rejected: { icon: Close, tone: "neutral" }, // 거절됨
  // 전달함 (7-1번 탭 14.4절)
  uploaded: { icon: Upload, tone: "info" }, // 올림
  received: { icon: Download, tone: "info" }, // 받음
  expired: { icon: Clock, tone: "neutral" }, // 기한 지남
  // 보유자 등록 (SCR-07)
  registered: { icon: Check, tone: "success" }, // 등록됨
  revoked: { icon: Ban, tone: "warning" }, // 해지됨
};

/** 규칙 번호가 표에 없으면 규칙 밖의 모양을 그대로 씀 */
export function statusIcon(value: string): { icon: NeatIcon; tone: Tone } {
  return STATUS_ICON[value] ?? (value.startsWith("RULE-") ? { icon: Ban, tone: "danger" } : { icon: InfoCircle, tone: "neutral" });
}

/** "탐색기" 글자 + 바깥 링크 아이콘 (예전의 ↗ 기호 자리) */
export function ExplorerLabel(): ReactNode {
  return <>탐색기<Ico icon={ExternalLink} className="icon-after" /></>;
}
