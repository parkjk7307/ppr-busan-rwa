// 접촉 요청(CON-02·03), 전달함(ENC-04·05), 소개(CON-01)의 화면 글자와 작은 계산.
// 글자는 4번 탭 SCR-02·06·08과 7-1번 탭 14.4절·14.5절에서 옮겼다. 서버 오류 code를 바꾸는 표는 문서에 없어(점검 보고서 A-14)
// "무엇이 거부됐는가, 왜인가, 이제 무엇을 하면 되는가"의 순서로 썼다(4번 탭 3.5절).
import { ApiError, ServerUnreachable } from "./api";
import { ERR, say } from "./messages";
import type { Roles } from "./wallet";

export type RequestStatus = "pending" | "approved" | "rejected";
export type HandoffState = "uploaded" | "received" | "expired";
export interface HandoffInfo { state: HandoffState; uploadedAt: number; expiresAt: number }

/** API-07 한 줄 (7-1번 탭 14.2절, apps/relay/src/requests.ts) */
export interface ContactRequest {
  id: number;
  asset: string;
  requester: string;
  memo: string | null;
  status: RequestStatus;
  createdAt: number;
  decidedAt: number | null;
  hasEncKey: boolean;
  handoff: HandoffInfo | null;
  /** role=holder에게만 (base64) */
  encPubkey?: string | null;
  encPubkeySig?: string | null;
  /** role=viewer에게만. 지워졌으면 null */
  contact?: string | null;
}

/** 메모 500자, 연락 방법 1,000자, 소개 500자 (5번 탭 2.3절, 7-1번 탭 14.2절) */
export const MEMO_MAX = 500;
export const CONTACT_MAX = 1000;
export const INTRO_MAX = 500;
/** 목록의 소개 첫 줄은 60자에서 자름 (7-1번 탭 14.5절) */
export const INTRO_LIST_CHARS = 60;

/** 4번 탭 SCR-02, 7-1번 탭 14.5절 */
export const INTRO_DISCLAIMER = "보유자가 직접 적은 글이며 플랫폼이 확인한 내용이 아닙니다";
/** 7-1번 탭 14.4절 SCR-08 목록 */
export const CONTACT_DELETED = "연락 방법은 승인 뒤 7일이 지나 지워졌습니다";
/** 7-1번 탭 14.2절 EMPTY, 5번 탭 API-05 */
export const EMPTY_HANDOFF = "전달함이 비어 있음";
/** 4번 탭 SCR-06 승인 전 */
export const APPROVE_NOTICE = "승인하면 적은 연락 방법이 이 지갑의 주인에게 보입니다";
/** 4번 탭 SCR-06 전달함에 올리기 전 */
export const HANDOFF_NOTICE = "올리면 이 지갑의 주인은 원본을 내려받아 보관할 수 있고, 되돌릴 수 없습니다";
/** 7-1번 탭 14.4절 SCR-06 전달함에 올리기 ① */
export const SIG_MISMATCH = "요청에 든 열쇠의 서명이 맞지 않아 올릴 수 없습니다";
/** 7-1번 탭 14.4절 SCR-08 전달함에서 받기 ① */
export const NO_KEY_IN_BROWSER = "이 브라우저에 열쇠가 없습니다. 열쇠 사본을 들여오세요";
/** 4번 탭 SCR-05 아래 문단: 사본이 없을 때의 안내 */
export const KEY_BACKUP_NOTICE = "사본이 없으면 브라우저를 바꾸거나 저장 자료를 지웠을 때 전달함의 파일을 열 수 없습니다.";
/** 4번 탭 SCR-02: 같은 자산에 대기 중인 내 요청이 있을 때 */
export const REQUEST_SENT = "요청을 보냈습니다";

const STATUS_TEXT: Record<RequestStatus, string> = { pending: "대기", approved: "승인됨", rejected: "거절됨" };
const HANDOFF_TEXT: Record<HandoffState, string> = { uploaded: "올림", received: "받음", expired: "기한 지남" };

export const requestStatusText = (s: RequestStatus): string => STATUS_TEXT[s] ?? s;
/** 7-1번 탭 14.4절 SCR-06 목록: handoff가 null이면 "올리지 않음" */
export const handoffStateText = (h: HandoffInfo | null): string => (h ? HANDOFF_TEXT[h.state] ?? h.state : "올리지 않음");

/** 목록에 보일 소개의 첫 줄. 비었으면 null (7-1번 탭 14.5절). 글자 수는 코드 포인트로 셈(서버와 같음) */
export function introFirstLine(intro: string | null | undefined): string | null {
  if (!intro) return null;
  const first = intro.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
  if (!first) return null;
  const cps = Array.from(first);
  return cps.length > INTRO_LIST_CHARS ? `${cps.slice(0, INTRO_LIST_CHARS).join("")}…` : first;
}

/** 글자 수 (코드 포인트, apps/relay/src/errors.ts의 charCount와 같은 셈) */
export const charLen = (s: string) => Array.from(s).length;

/**
 * 접촉을 요청할 수 있는 지갑인가 (3번 탭 2.2절 "접촉 요청: 열람자", DECISIONS.md D-50 "그 밖의 지갑은 열람자").
 * 역할을 아직 읽지 못했으면 false.
 */
export function viewerCanRequest(roles: Roles | null): boolean {
  return !!roles && !roles.admin && !roles.holder;
}

export type ContactAction = "request" | "list" | "decide" | "handoff" | "receive" | "intro" | "introLoad";

const WHAT: Record<ContactAction, string> = {
  request: "요청을 보내지 않았습니다.",
  list: "요청 목록을 받지 못했습니다.",
  decide: "승인하거나 거절하지 않았습니다.",
  handoff: "전달함에 올리지 않았습니다.",
  receive: "전달함에서 받지 않았습니다.",
  intro: "소개를 저장하지 않았습니다.",
  introLoad: "지금 소개를 읽지 못했습니다.",
};

/** 접촉·전달함·소개 주소(API-04~08, 10, 11)의 오류를 화면 문구로 */
export function contactErrorText(e: unknown, action: ContactAction): string {
  const what = WHAT[action];
  if (e instanceof ServerUnreachable) return ERR.serverDown;
  if (!(e instanceof ApiError)) return say(what, String((e as Error)?.message ?? e), "잠시 뒤 다시 시도하세요.");
  switch (e.code) {
    case "AUTH_REQUIRED":
    case "AUTH_FAILED":
      return say(what, "지갑 서명으로 본인 확인을 하지 못했습니다.", "다시 누르면 지갑에 서명을 다시 요청합니다.");
    case "DUPLICATE_PENDING":
      return say(what, "이 자산에 보낸 요청이 아직 대기 중입니다.", "내 접촉 요청에서 그 요청의 상태를 확인하세요.");
    case "TOO_LONG":
      return say(what, action === "request" ? `메모가 ${MEMO_MAX}자를 넘습니다.` : action === "decide" ? `연락 방법이 ${CONTACT_MAX}자를 넘습니다.` : `소개가 ${INTRO_MAX}자를 넘습니다.`, "글을 줄인 뒤 다시 시도하세요.");
    case "BAD_KEY":
      return say(what, "암호화 공개키나 그 서명의 형식이 틀립니다.", "화면을 새로 고친 뒤 다시 보내세요.");
    case "NOT_FOUND":
      return say(what, "그 주소의 자산이 체인에 없습니다.", "자산 주소를 확인하세요.");
    case "NOT_HOLDER":
      return say(what, "이 지갑은 그 자산의 보유자가 아닙니다.", "자산을 등록한 지갑으로 연결하세요.");
    case "ALREADY_DECIDED":
      return say(what, "이미 승인하거나 거절한 요청입니다.", "목록을 새로 고쳐 지금 상태를 확인하세요.");
    case "NOT_APPROVED":
      return say(what, "승인한 요청에만 전달함을 쓸 수 있습니다.", "요청을 먼저 승인하세요.");
    case "NO_ENC_KEY":
      return say(what, "이 요청에는 암호화 공개키가 없어 전달함을 쓸 수 없습니다.", "원본은 직접 건네세요.");
    case "TOO_LARGE":
      return say(what, "전달함에는 20MB까지 올릴 수 있습니다.", "원본을 직접 건네세요.");
    case "BAD_BLOB":
      return say(what, "서버가 잠근 파일의 형식을 받지 않았습니다.", "화면을 새로 고친 뒤 다시 올리세요.");
    case "NOT_ALLOWED":
      return say(what, "이 요청을 보낸 지갑만 받을 수 있습니다.", "요청을 보낸 지갑으로 연결하세요.");
    case "EMPTY":
      return say(what, `${EMPTY_HANDOFF}입니다. 올린 적이 없거나, 이미 받았거나, 기한이 지났습니다.`, "다시 받으려면 보유자에게 다시 올려 달라고 하세요.");
    case "BAD_ROLE":
    case "BAD_REQUEST":
      return say(what, `서버가 요청의 형식을 받지 않았습니다(${e.message}).`, "화면을 새로 고친 뒤 다시 시도하세요.");
    default:
      return say(what, `서버의 답: ${e.code} ${e.message}`.trim() + ".", "잠시 뒤 다시 시도하세요.");
  }
}
