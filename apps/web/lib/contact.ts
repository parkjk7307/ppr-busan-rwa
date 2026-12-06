/**
 * 접촉 요청 화면의 순수 함수(7-1번 14.4절, P3 Task 10).
 * - 글자 수는 코드 포인트로 셈(서버 requests.ts와 같음: 메모 0~500, 연락 방법 1~1,000).
 * - 메모와 연락 방법은 개인정보: 글자 그대로 다루고 HTML로 바꾸지 않으며 기록(log)이나 주소에 넣지 않는다.
 */
import { CONTACT_MAX, MEMO_MAX, codePointLength } from '@ppr/core';
import { COPY } from './copy';
import { shortAddr } from './format';
import type { ContactRequestRow } from './api';

// 글자 수 한도와 셈은 @ppr/core(P4-11). 이 파일을 가져오는 곳을 위해 다시 내보냄
export { CONTACT_MAX, MEMO_MAX };
const codePoints = codePointLength;
export const memoTooLong = (s: string) => codePoints(s) > MEMO_MAX;
export const contactTooLong = (s: string) => codePoints(s) > CONTACT_MAX;

/** 그 자산에 답을 기다리는(pending) 내 요청. 없으면 null */
export function pendingFor(rows: ContactRequestRow[], asset: string): ContactRequestRow | null {
  return rows.find((r) => r.asset === asset && r.status === 'pending') ?? null;
}

/** 상태의 글자(화면에서는 칸 모양과 함께 보임). 두 쪽 모두 같은 말 */
export function statusText(row: ContactRequestRow, _role: 'holder' | 'viewer'): string {
  return COPY.status[row.status];
}

/** SCR-08의 연락 방법 칸. 승인됐는데 값이 없으면 7일이 지나 지워진 것. 승인 전·거절은 빈 글 */
export function contactText(row: ContactRequestRow): string {
  if (row.status !== 'approved') return '';
  return row.contact ?? COPY.scr08.contactDeleted;
}

/**
 * 요청의 암호화 공개키 서명을 검사할 열쇠 주소(2판 S3). 요청자가 증권사 계정이면 서버가 알려 준 그 계정의 브라우저 서명 열쇠(requesterSigner),
 * 옛 지갑 요청이면 requester 자체. 서버가 공개키만 바꾸면 이 열쇠로 한 서명과 맞지 않아 보유자 브라우저가 거부함.
 * 한계(최종 검토 I-6, D-S3-4): 열쇠 주소·공개키·서명을 모두 서버가 주므로, 서버가 셋을 함께 바꾸면 이 검사로는 막지 못함.
 * 그래서 두 쪽 화면에 열쇠의 앞 4자…뒤 4자를 보이고(requesterKeyText) 전화·메일로 맞춰 보게 함
 */
export function requesterSigner(row: Pick<ContactRequestRow, 'requester' | 'requesterSigner'>): string {
  return row.requesterSigner ?? row.requester;
}

/**
 * 보유자 화면의 "요청한 곳의 서명 열쇠"(최종 검토 I-6): 원본을 요청했고(암호화 공개키 있음) 서버가 증권사 서명 열쇠를 알려 줬을 때만
 * 앞 4자…뒤 4자. 증권사 화면에도 같은 글이 보여 바깥 길(전화·메일)로 맞춰 볼 수 있음
 */
export function requesterKeyText(row: Pick<ContactRequestRow, 'hasEncKey' | 'requesterSigner'>): string | null {
  return row.hasEncKey && row.requesterSigner ? shortAddr(row.requesterSigner) : null;
}
