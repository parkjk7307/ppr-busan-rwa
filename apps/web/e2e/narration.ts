// 발표자가 시연 영상에 맞춰 말할 줄 (시연 대본 시간표 산출물/시연-대본-시간표.md의 "할 말" 칸).
// - 원문(from이 "B.3 …")은 산출물/발표-자료-초안.md B.3의 글자를 그대로 옮긴 것이다(굵은 글씨 표시 **와 `만 뺌).
//   make-video.mjs(cue-sheet.mjs)가 시간표를 만들 때 이 글자가 발표 자료 초안에 실제로 있는지 다시 확인하고, 없으면 표에 〔원문에서 찾지 못함〕으로 적는다.
// - B.3에 꼭 맞는 줄이 없는 단계는 짧은 중립 문장을 Claude가 적었고 from을 "제안"으로 둔다(시간표에 〔제안〕으로 보임). 팀이 고치면 이 파일만 고친다.
// - D-11에 맞춰 "체인이 막는다"고 쓰지 않는다. 4번 탭 3.3절의 쓰지 않는 말과 발표에서 하지 않는 말(FORBIDDEN_WORDS)은 넣지 않는다(demo.spec.ts가 시작할 때 확인).
// - 하이라이트(B.3-1 표의 번호 1~6)의 줄은 발표 자료 초안의 "B.3-1 하이라이트" 표(주장은 정의서 문장)에서 옮겼다.
// - BIG은 결정적 순간에 영상을 확대하며 크게 띄우는 자막이다. B.3·B.3-1의 주장 문장만 쓴다.
// 사람 속도 모드(E2E_HUMAN=1)에서는 이 줄을 말할 만큼 화면을 멈춘다: holdMs.

import { FORBIDDEN_WORDS } from "../lib/messages";

export type Line = { text: string; from: string };

/** 4번 탭 3.3절의 쓰지 않는 말: 화면 코드와 같은 목록 한곳(apps/web/lib/messages.ts의 FORBIDDEN_WORDS) */
export { FORBIDDEN_WORDS };
/** 발표 문구에만 더하는 하지 않는 말 (D-11 "체인이 막는다", 발표 자료 초안 B.3 "비용을 줄인다") */
export const AVOID_PHRASES = ["막는다", "막습니다", "비용을 줄인다", "비용을 줄입니다"];
/** 쓰지 않는 말과 하지 않는 말이 든 것을 돌려줌 (없으면 빈 배열) */
export const badWords = (text: string) => [...FORBIDDEN_WORDS, ...AVOID_PHRASES].filter((w: string) => text.includes(w));

/** 말하는 빠르기: 1초에 6.5글자(공백·문장 부호 빼고 셈). 말을 꺼내기까지 1초를 더하고 2.5~8초로 묶음 */
export const CHARS_PER_SEC = 6.5;
export function holdMs(line?: Line): number {
  if (!line) return 0;
  const n = line.text.replace(/[\s"'`“”‘’.,·:;!?()\[\]〔〕→…-]/g, "").length;
  return Math.round(Math.min(8000, Math.max(2500, 1000 + (n / CHARS_PER_SEC) * 1000)));
}

const b3 = (scene: string, col: string) => `B.3 ${scene} ${col}`;
const proposal = "제안";
const h = (n: number, col: string) => `B.3-1 하이라이트 ${n} ${col}`;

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
  // 하이라이트 1 닫고 다시 올리면 드러남 (장면 2 뒤)
  h1Title: { text: "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다", from: h(1, "주장") },
  h1Run: { text: "holder-1이 가동 주기 1의 기록을 닫고 \"원본 없음\"으로 바꿔 다시 올림", from: h(1, "하는 일") },
  h1Shown: { text: "체인은 받아들이고, 자산 상세의 기록 이력에 \"닫힌 기록\"이 붙음", from: h(1, "하는 일") },
  h1Record: { text: "기록 상세를 열면 같은 주소에 방금 다시 올린 시각이 보입니다.", from: proposal },
  // 하이라이트 2 빠진 주기
  h2Title: { text: "약속한 주기에 기록이 빠지면 빈 칸으로 그대로 보입니다.", from: proposal },
  h2Click: { text: "테두리만 있는 칸을 누르면 \"이 주기에는 기록이 없습니다\"", from: h(2, "하는 일") },
  // 하이라이트 3 바로잡기와 4 중복 등록 (한 꼭지)
  h3Fix: { text: "holder-1이 가동 기록 하나(장면 1에서 올린 것)를 다른 원본으로 정정", from: h(3, "하는 일") },
  h3Kept: { text: "잘못 올린 기록은 지울 수 없다. 대신 바로잡는 기록을 덧붙일 수 있어야 하고, 원래 기록도 그대로 보여야 한다", from: h(3, "주장") },
  h3Dup: { text: "holder-1과 holder-2가 같은 일련번호로 자산을 등록", from: h(4, "하는 일") },
  h3DupShown: { text: "같은 자산이 두 번 등록돼 있으면 양쪽 모두에 그 사실을 표시해야 한다. 어느 쪽이 진짜인지는 정하지 않는다", from: h(4, "주장") },
  // 하이라이트 5 전달함 (장면 5 뒤)
  h4Title: { text: "원본 파일은 보유자의 컴퓨터에서 먼저 잠근(암호화한) 다음에만 우리 서버로 보내야 한다", from: h(5, "주장") },
  h4Request: { text: "증권사가 \"원본을 전달함으로 받기\"로 요청(열쇠 사본을 내려받음)", from: h(5, "하는 일") },
  h4Upload: { text: "보유자가 승인하고 장면 1의 증빙 묶음을 전달함에 올림(브라우저에서 잠금)", from: h(5, "하는 일") },
  h4Audit: { text: "서버 저장소 검사(pnpm audit:server) 발견 0건", from: h(5, "하는 일") },
  h4Match: { text: "증권사가 받아 풀면 바로 대조되어 \"일치\"", from: h(5, "하는 일") },
  // 하이라이트 6 묶음 대조와 확인서 (장면 3 뒤)
  h5Title: { text: "받은 묶음 파일 하나를 넣어 자산의 기록 전체와 대조: 일치, 원본 못 받음, 원본 없음", from: h(6, "하는 일") },
  h5Cert: { text: "증권사는 대조 결과(어느 파일이 어느 기록과 언제 일치했는지)를 한 장의 확인서로 뽑을 수 있어야 한다", from: h(6, "주장") },
} satisfies Record<string, Line>;

/** 결정적 순간의 큰 자막 (영상 확대와 함께. make-video.mjs가 그림). 발표 자료 초안 B.3·B.3-1의 주장 문장 그대로 */
export const BIG = {
  s2Reject: { text: "같은 주기를 다른 값으로 다시 올리면 거부되고, 닫고 다시 올리면 그 흔적이 체인에 남아 드러난다.", from: b3("장면 2", "주장") },
  h1Closed: { text: "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다", from: h(1, "주장") },
  h4Match: { text: "우리 서버에 맡긴 원본은 우리도 열어 볼 수 없어야 한다", from: h(5, "주장") },
  s3Mismatch: { text: "체인에는 해시만 있지만 원본의 변조는 잡힌다", from: b3("장면 3", "주장") },
  h5Bundle: { text: "증권사는 받은 묶음 파일 하나를 넣어 그 자산의 기록 전체와 한 번에 대조하고, 원본을 받지 못한 주기가 어디인지 볼 수 있어야 한다", from: h(6, "주장") },
  s4Same: { text: "운영자는 기록을 고치거나 숫자를 꾸밀 수 없다.", from: b3("장면 4", "주장") },
} satisfies Record<string, Line>;
