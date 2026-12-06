/**
 * 서버 오류 code → 화면 문구(4번 탭 3.5절 "무엇이·왜·이제 무엇을", PF-2, P3-28).
 * - 중계 서버 API-01의 11개 code(RELAY_ERRORS)와 그 밖의 서버 code(API_CODES)는 COPY.errors에서 찾는다.
 * - CHAIN_REJECTED의 detail.code가 등록부 오류 번호(6000~6015)면 그 번호의 글.
 * - NOT_CONFIRMED에 detail.signature가 있으면 줄인 거래 번호를 넣은 글.
 * - 모르는 code는 일반 문구(COPY.errors.unknown).
 * 화면은 서버가 보낸 message를 그대로 보이지 않고 이 글을 보인다(글자는 화면-용어집.md).
 */
import { REGISTRY_ERROR__NOT_ADMIN, REGISTRY_ERROR__NOT_REGISTERED } from '@ppr/registry-client';
import { COPY, t } from './copy';
import { shortAddr } from './format';
// api.ts도 이 파일(relayErrorText)을 가져옴. 아래 uiErrorText는 부를 때만 이 클래스들을 쓰므로 서로 가져와도 됨
import { ApiError, LoginCancelledError, LoginMessageError, ServerUnreachableError } from './api';
import { WalletChangedTxError, WalletRejectedError } from './wallet-errors';

/** 중계 서버 API-01의 code(apps/relay/src/relay.ts RelayCode와 같음) */
export const RELAY_CODES = [
  'BAD_TX', 'PAYER_MISMATCH', 'PROGRAM_NOT_ALLOWED', 'PAYER_MISUSE', 'RATE_LIMITED', 'ALREADY_RECORDED',
  'SERVER_FUNDS_LOW', 'CHAIN_REJECTED', 'NOT_CONFIRMED', 'BLOCKHASH_EXPIRED', 'NOT_REGISTERED',
  'LIMIT_REACHED', 'MONTH_LIMIT_REACHED', 'CORRECTION_LIMIT',
] as const;

/** API-01 밖의 서버 code(로그인, API-02·03·09, 접촉 요청 API-06~08, 소개 API-10) */
export const API_CODES = [
  'UNAUTHORIZED', 'NOT_FOUND', 'CHAIN_UNAVAILABLE', 'BAD_ADDRESS', 'NOT_ADMIN',
  'TOO_LONG', 'INTRO_TOO_LONG', 'BAD_KEY', 'BAD_ROLE', 'NOT_HOLDER', 'DUPLICATE_PENDING', 'ALREADY_DECIDED', 'BAD_REQUEST',
  'BAD_QUERY', 'BAD_NAME', 'NAME_MISMATCH', 'ISSUER_NOT_FOUND', 'INTERNAL',
] as const;

/** 전달함 API-04·05·11(apps/relay handoffs.ts HANDOFF_CODES)에서만 나는 code(P4 Task 8, P4-18). 나머지 code는 API_CODES·RELAY_CODES에 있음 */
export const HANDOFF_API_CODES = ['NOT_APPROVED', 'NO_ENC_KEY', 'TOO_LARGE', 'BAD_BLOB', 'NOT_ALLOWED', 'EMPTY'] as const;

/** 이메일 로그인·가입 검토·열쇠 묶기(2판 S1, apps/relay accounts.ts)에서만 나는 code. BAD_KEY·UNAUTHORIZED·RATE_LIMITED는 다른 목록에 있음 */
export const ACCOUNT_API_CODES = [
  'BAD_EMAIL', 'BAD_CODE', 'CODE_EXPIRED', 'BAD_KYC', 'BAD_KEY_PROOF', 'KEY_LOCKED', 'KEY_MISSING', 'ROLE_FORBIDDEN',
  'IS_OPERATOR', 'ALREADY_APPROVED', 'NOT_SUBMITTED',
] as const;

type ServerCode = (typeof RELAY_CODES)[number] | (typeof API_CODES)[number] | (typeof HANDOFF_API_CODES)[number] | (typeof ACCOUNT_API_CODES)[number];
const SERVER_CODES: ReadonlySet<string> = new Set<string>([...RELAY_CODES, ...API_CODES, ...HANDOFF_API_CODES, ...ACCOUNT_API_CODES]);
const isServerCode = (code: string): code is ServerCode => SERVER_CODES.has(code);

const CHAIN_FIRST = REGISTRY_ERROR__NOT_ADMIN; // 6000
const CHAIN_LAST = REGISTRY_ERROR__NOT_REGISTERED; // 6017(2판 6016 순번 다름, 6017 등록 안 됨. 6018·6019는 관리 명령이라 화면 글 없음)
type ChainCode = keyof typeof COPY.errors.chain;

/** 등록부 오류 번호(6000~6017)의 화면 문구. 그 밖의 번호는 null */
export function chainErrorText(code: number): string | null {
  if (!Number.isInteger(code) || code < CHAIN_FIRST || code > CHAIN_LAST) return null;
  return COPY.errors.chain[code as ChainCode] ?? null;
}

const field = (detail: unknown, key: string): unknown =>
  detail !== null && typeof detail === 'object' && Object.hasOwn(detail, key) ? (detail as Record<string, unknown>)[key] : undefined;

export function relayErrorText(e: { code: string; detail?: unknown }): string {
  if (!isServerCode(e.code)) return COPY.errors.unknown;
  if (e.code === 'CHAIN_REJECTED') {
    const n = field(e.detail, 'code');
    const text = typeof n === 'number' ? chainErrorText(n) : null;
    return text ?? COPY.errors.CHAIN_REJECTED;
  }
  if (e.code === 'NOT_CONFIRMED') {
    const sig = field(e.detail, 'signature');
    if (typeof sig === 'string' && sig.length > 0) return t(COPY.errors.notConfirmedWithSignature, { signature: shortAddr(sig) });
  }
  return COPY.errors[e.code];
}

/**
 * 서버를 부르는 화면(SCR-02 접촉 요청, SCR-06, SCR-08)의 오류 글 한 곳(I-1: 화면마다 따로 둔 errorText 셋을 모음).
 * - ApiError: 서버 code의 글(relayErrorText) / 서버에 닿지 않음: 연결 글
 * - 로그인 글에 서명하지 않음(지갑 창을 닫음): 로그인 취소 글. 서버 탓으로 말하지 않음
 * - 로그인 글의 모양이 다름: 서명하지 않았다는 글
 * - 지갑이 서명을 거절함 / 거래를 바꿔 돌려줌: 지갑 글(서버 탓으로 말하지 않음, P4 Task 3 리뷰)
 * - 그 밖(지갑이 연결돼 있지 않음 등 화면 쪽 오류): 서버를 탓하지 않는 중립 글 clientFailed
 */
export function uiErrorText(e: unknown): string {
  if (e instanceof ApiError) return e.userText;
  if (e instanceof ServerUnreachableError) return COPY.errors.serverUnreachable;
  if (e instanceof LoginCancelledError) return COPY.errors.loginCancelled;
  if (e instanceof LoginMessageError) return COPY.errors.loginMessageMismatch;
  if (e instanceof WalletRejectedError) return COPY.errors.walletRejected;
  if (e instanceof WalletChangedTxError) return COPY.errors.walletChangedTx;
  return COPY.errors.clientFailed;
}
