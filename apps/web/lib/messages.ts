// 화면에 쓰는 고정 문구를 한곳에 모음.
// - 4번 탭 3.5절 표의 오류 문구는 글자 그대로 쓴다 (CLAUDE.md 6절, 점검 보고서 B-14).
// - 표에 없는 오류는 "무엇이 거부됐는가, 왜인가, 이제 무엇을 하면 되는가"의 순서로 쓴다.
// - 4번 탭 3.3절의 쓰지 않는 말(점검 보고서 B-13의 합친 목록)은 FORBIDDEN_WORDS에 두고 단위 시험이 이 파일을 검사한다.

/** 점검 보고서 B-13: 4번 탭의 두 목록을 합친 것 */
export const FORBIDDEN_WORDS = ["총점", "별점", "우량", "안전", "적합", "인증", "보증", "점수", "등급", "신뢰도"] as const;

/** 4번 탭 3.6절 */
export const MOCK_BANNER = "개발망에서 모의 자료로 동작 중";

/** CLAUDE.md 6절 그대로 (점검 보고서 B-16) */
export const MATCH_DISCLAIMER = "이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다";

/** 4번 탭 SCR-01 */
export const LIST_NOTICE = "이 목록은 자산의 좋고 나쁨을 평가하지 않습니다. 누가 언제 무엇을 기록했는지만 보여 줍니다.";
export const NO_ASSETS = "등록된 자산이 없습니다";
export const NO_ASSETS_ID_HINT = "종류와 식별값의 표기가 등록 때와 같아야 합니다";

/** 5번 탭 3.7절 (점검 보고서 B-17) */
export const BUNDLE_NOTICE = "이 파일은 원본과 같습니다. 원본처럼 보관하세요";

/** 4번 탭 3.5절 표 */
export const ERR = {
  alreadyRecorded: "이 주기에는 이미 기록이 있습니다. 값을 바로잡으려면 정정 기록을 올리세요.",
  notRegistered: "이 지갑은 등록돼 있지 않아 기록을 올릴 수 없습니다. 운영자에게 등록을 요청하세요.",
  signCancelled: "서명이 취소됐습니다. 체인에는 아무것도 올라가지 않았습니다.",
  notConfirmed: (sig: string) => `거래가 아직 확정되지 않았습니다. 거래 번호 ${sig}로 확인한 뒤 다시 시도하세요.`,
  serverDown: "서버에 연결할 수 없습니다. 조회와 원본 대조는 체인에서 직접 읽어 계속할 수 있습니다.",
} as const;

/** 7-1번 탭 4.2절의 오류 번호와 화면 문구 (등록부 프로그램, Anchor 6000부터) */
export const REGISTRY_ERRORS: Record<number, string> = {
  6000: "관리 열쇠로만 할 수 있습니다.",
  6001: "이미 등록이 취소된 보유자입니다.",
  6002: "사유를 고르세요.",
  6003: "기록할 항목을 하나 이상 고르세요.",
  6004: "항목은 4개까지입니다.",
  6005: "주기 길이는 1초 이상이어야 합니다.",
  6006: "같은 항목을 두 번 넣을 수 없습니다.",
  6007: "이 자산의 보유자만 약속을 바꿀 수 있습니다.",
  6008: "약속은 세 번까지 바꿀 수 있습니다.",
};

/** 1번 탭 5.1절 규칙의 뜻 (4번 탭 SCR-02 "어긴 규칙 번호와 뜻") */
export const RULE_TEXT: Record<string, string> = {
  "RULE-03": "자산이 약속한 항목이 아니거나, 약속한 기간 밖의 기록입니다",
  "RULE-04": "서명자가 이 자산의 보유자가 아닙니다",
};

/** 4번 탭 3.2절 기록에 덧붙는 표시 (점검 보고서 B-5: "알 수 없는 값"은 없음, B-20: "해지된 보유자") */
export const FLAG_TEXT: Record<string, string> = {
  revokedSigner: "해지된 보유자",
  leakDispute: "유출 분쟁",
  closed: "닫힌 기록",
};

/** 표에 없는 오류: 무엇이, 왜, 이제 무엇을 */
export const say = (what: string, why: string, next: string) => `${what} ${why} ${next}`;
