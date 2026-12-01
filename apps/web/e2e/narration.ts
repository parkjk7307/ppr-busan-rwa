// 발표자가 시연 영상에 맞춰 말할 줄 (시연 대본 시간표 산출물/시연-대본-시간표.md의 "할 말" 칸).
// - 원문(from이 "B.3 …")은 산출물/발표-자료-초안.md B.3의 글자를 그대로 옮긴 것이다(굵은 글씨 표시 **와 `만 뺌).
//   make-video.mjs(cue-sheet.mjs)가 시간표를 만들 때 이 글자가 발표 자료 초안에 실제로 있는지 다시 확인하고, 없으면 표에 〔원문에서 찾지 못함〕으로 적는다.
// - B.3에 꼭 맞는 줄이 없는 단계는 짧은 중립 문장을 Claude가 적었고 from을 "제안"으로 둔다(시간표에 〔제안〕으로 보임). 팀이 고치면 이 파일만 고친다.
// - D-11에 맞춰 "체인이 막는다"고 쓰지 않는다. 4번 탭 3.3절의 쓰지 않는 말(FORBIDDEN_WORDS)은 넣지 않는다(demo.spec.ts가 시작할 때 확인).
// 사람 속도 모드(E2E_HUMAN=1)에서는 이 줄을 말할 만큼 화면을 멈춘다: holdMs.

export type Line = { text: string; from: string };

/** 4번 탭 3.3절의 쓰지 않는 말 (helpers.ts의 화면 검사와 같은 목록) */
export const FORBIDDEN_WORDS = ["총점", "별점", "우량", "안전", "적합", "인증", "보증", "점수", "등급", "신뢰도"];

/** 말하는 빠르기: 1초에 6.5글자(공백·문장 부호 빼고 셈). 말을 꺼내기까지 1초를 더하고 2.5~8초로 묶음 */
export const CHARS_PER_SEC = 6.5;
export function holdMs(line?: Line): number {
  if (!line) return 0;
  const n = line.text.replace(/[\s"'`“”‘’.,·:;!?()\[\]〔〕→…-]/g, "").length;
  return Math.round(Math.min(8000, Math.max(2500, 1000 + (n / CHARS_PER_SEC) * 1000)));
}

const b3 = (scene: string, col: string) => `B.3 ${scene} ${col}`;
const proposal = "제안";

export const SAY = {
  // 장면 1. 쌓인다
  s1Title: { text: "실적이 상품화 전부터 시각과 함께 쌓인다", from: b3("장면 1", "주장") },
  s1Search: { text: "식별값으로 찾아도 식별값은 서버로 가지 않습니다. 중계 서버 로그에는 해시(idHash)만 찍힙니다.", from: proposal },
  s1List: { text: "자산 종류만 골라 목록을 보고, 모의 선사 A의 자산을 엽니다.", from: proposal },
  s1Strip: { text: "요약 카드의 기록 수와 주기 띠의 채운 칸 수가 같습니다.", from: proposal },
  s1Upload: { text: "보유자가 1분마다 가동 기록을 서명해 올림", from: b3("장면 1", "보여 주는 것") },
  s1Wait: { text: "기다리는 동안 다음 장면을 설명합니다.", from: b3("장면 1", "표 아래 문단") },
  s1Uploaded: { text: "자동 올리기(pnpm demo:upload)를 켜 두고 자산 상세의 주기 띠가 한 칸 채워지는 것을 봄", from: b3("장면 1", "하는 일") },
  s1Filled: { text: "주기 띠가 한 칸 채워지는 것을 봄", from: b3("장면 1", "하는 일") },
  s1File: { text: "원본(입금 내역 CSV)을 넣으면 브라우저가 지문을 계산하고, 증빙 묶음을 서명 전에 내려받은 뒤", from: b3("장면 1", "하는 일") },
  s1Confirm: { text: "체인에 올라갈 값 전체를 확인하고 서명", from: b3("장면 1", "하는 일") },
  s1Signed: { text: "\"서명 기다림, 전송함, 확정됨\"", from: b3("장면 1", "하는 일") },
  s1Count: { text: "입금 기록이 한 건 늘었고, 기록 이력에 그 거래로 가는 탐색기 링크가 있습니다.", from: proposal },
  // 장면 2. 한 주기에 한 건
  s2Title: { text: "같은 주기를 다른 값으로 다시 올리면 거부되고, 닫고 다시 올리면 그 흔적이 체인에 남아 드러난다.", from: b3("장면 2", "주장") },
  s2Period: { text: "화면에서는 이미 올린 주기를 고를 수 없음을 보임.", from: b3("장면 2", "하는 일") },
  s2Script: { text: "같은 주기를 다른 값으로 다시 올리기, 등록되지 않은 열쇠, 다른 보유자의 열쇠는 화면에서 고를 수 없으므로 스크립트(pnpm demo:upload --scene2)로 올림.", from: b3("장면 2", "하는 일") },
  s2Output: { text: "앞의 둘은 거부되고", from: b3("장면 2", "하는 일") },
  s2Hash: { text: "기록 상세의 원본 해시가 처음 값 그대로임을", from: b3("장면 2", "하는 일") },
  s2Rule: { text: "남의 자산에 올린 기록은 기록 수에 들지 않고 \"규칙 밖\"으로 드러난다", from: b3("장면 2", "주장") },
  // 장면 5. 찾아서 접촉한다
  s5Holder: { text: "오른쪽은 보유자(모의 선사 A)의 창이고, 왼쪽은 증권사의 창입니다.", from: proposal },
  s5Title: { text: "증권사는 실적이 쌓인 자산을 한곳에서 찾아 보유자에게 접촉한다. 이것이 우리가 쉽게 하려는 일이다", from: b3("장면 5", "주장") },
  s5Memo: { text: "증권사 지갑으로 목록에서 자산을 골라 메모와 함께 접촉을 요청.", from: b3("장면 5", "하는 일") },
  s5Pending: { text: "증권사의 내 접촉 요청에 \"대기\"로 보입니다.", from: proposal },
  s5Inbox: { text: "보유자 창의 요청함에 같은 요청이 같은 메모로 들어와 있습니다.", from: proposal },
  s5Approve: { text: "요청함에서 연락 방법을 적고 승인.", from: b3("장면 5", "하는 일") },
  s5Approved: { text: "증권사 화면에 \"승인됨\"과 연락 방법이 보임.", from: b3("장면 5", "하는 일") },
  s5Other: { text: "다른 지갑으로는 그 연락 방법을 받을 수 없음.", from: b3("장면 5", "하는 일") },
  s5Audit: { text: "서버 저장소에 원본과 묶음이 없음(pnpm audit:server)", from: b3("장면 5", "하는 일") },
  s5Done: { text: "터미널의 요약 줄을 보면 두 서버 저장소 모두 발견 0건입니다.", from: proposal },
  // 장면 3. 고칠 수 없다
  s3Title: { text: "체인에는 해시만 있지만 원본의 변조는 잡힌다", from: b3("장면 3", "주장") },
  s3Match: { text: "이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다", from: b3("장면 3", "하는 일") },
  s3Edited: { text: "입금액 숫자 한 자리를 고쳐 다시 대조해 \"불일치\".", from: b3("장면 3", "하는 일") },
  s3Salt: { text: "소금을 한 자리 바꿔도 \"불일치\"", from: b3("장면 3", "하는 일") },
  // 장면 4. 저희를 믿지 않아도 된다
  s4Title: { text: "운영자는 기록을 고치거나 숫자를 꾸밀 수 없다.", from: b3("장면 4", "주장") },
  s4Off: { text: "자산 상세를 연 채로 중계 서버를 끔.", from: b3("장면 4", "하는 일") },
  s4Same: { text: "\"체인에서 다시 계산\"을 눌러 \"같음\"이 나오고 숫자가 그대로인 것을 봄.", from: b3("장면 4", "하는 일") },
  s4Match: { text: "서버가 꺼진 채 기록 주소로 바로 들어가 대조해 \"일치\". 탐색기 링크에 그 기록의 거래 번호가 들어 있음", from: b3("장면 4", "하는 일") },
  s4Audit: { text: "서버를 다시 켜고 pnpm audit:chain으로 체인에 회사 이름·식별값·금액이 0건임을 보임", from: b3("장면 4", "하는 일") },
  s4End: { text: "이것이 체인을 쓰는 이유다", from: b3("장면 4", "주장") },
} satisfies Record<string, Line>;
