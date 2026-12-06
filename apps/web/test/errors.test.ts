import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELAY_ERRORS } from '@ppr/relay/relay';
import { CONTACT_CODES } from '@ppr/relay/requests';
import { INTRO_CODES } from '@ppr/relay/intros';
import { HANDOFF_CODES } from '@ppr/relay/handoffs';
import { COPY } from '../lib/copy';
import { relayErrorText, chainErrorText, uiErrorText, API_CODES, HANDOFF_API_CODES } from '../lib/errors';
import { ApiError, LoginCancelledError, ServerUnreachableError } from '../lib/api';
import { WalletChangedTxError, WalletRejectedError } from '../lib/wallet-errors';
import { shortAddr } from '../lib/format';

const relayCodes = Object.keys(RELAY_ERRORS);

describe('오류 문구(4번 3.5절, PF-2)', () => {
  it('RELAY_ERRORS의 모든 code에 화면 문구가 있고 일반 글로 떨어지지 않는다', () => {
    expect(relayCodes.length).toBe(14); // 2판 M1: LIMIT_REACHED·MONTH_LIMIT_REACHED·CORRECTION_LIMIT(B3)
    for (const code of relayCodes) {
      const text = relayErrorText({ code });
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(COPY.errors.unknown);
    }
  });

  it('중계 서버 글과 화면 글이 같다(쉬운 말로 다시 쓴 글을 그대로 씀)', () => {
    for (const code of relayCodes) {
      expect(relayErrorText({ code }), code).toBe(RELAY_ERRORS[code as keyof typeof RELAY_ERRORS].message);
    }
  });

  it('ALREADY_RECORDED는 4번 3.5절 "같은 주기에 기록이 이미 있음"의 용어집 짝이다(D Task 1에서 해요체·"기간")', () => {
    expect(relayErrorText({ code: 'ALREADY_RECORDED' })).toBe('이 기간에는 이미 기록이 있어요. 값을 바로잡으려면 정정 기록을 남겨 주세요.');
  });

  it('그 밖의 서버 code도 모두 화면 문구가 있다', () => {
    expect([...API_CODES].sort()).toEqual([
      'ALREADY_DECIDED', 'BAD_ADDRESS', 'BAD_KEY', 'BAD_NAME', 'BAD_QUERY', 'BAD_REQUEST', 'BAD_ROLE',
      'CHAIN_UNAVAILABLE', 'DUPLICATE_PENDING', 'INTERNAL', 'INTRO_TOO_LONG', 'ISSUER_NOT_FOUND', 'NAME_MISMATCH', 'NOT_ADMIN',
      'NOT_FOUND', 'NOT_HOLDER', 'TOO_LONG', 'UNAUTHORIZED',
    ]);
    for (const code of API_CODES) {
      const text = relayErrorText({ code });
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(COPY.errors.unknown);
    }
  });

  it('접촉 요청 API-06~08(apps/relay requests.ts)이 내는 code는 모두 화면 문구가 있다(PF-2, Task 9)', () => {
    expect(CONTACT_CODES.length).toBeGreaterThan(0);
    for (const code of CONTACT_CODES) {
      const text = relayErrorText({ code });
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(COPY.errors.unknown);
    }
    // 접촉 요청에서만 나는 code는 모두 API_CODES에 있음
    for (const code of ['TOO_LONG', 'BAD_KEY', 'BAD_ROLE', 'NOT_HOLDER', 'DUPLICATE_PENDING', 'ALREADY_DECIDED', 'BAD_REQUEST']) {
      expect(CONTACT_CODES as readonly string[], code).toContain(code);
      expect(API_CODES as readonly string[], code).toContain(code);
    }
  });

  it('소개 API-10(apps/relay intros.ts)이 내는 code는 모두 화면 문구가 있다(W16-1, PF4-6)', () => {
    expect(INTRO_CODES.length).toBeGreaterThan(0);
    for (const code of INTRO_CODES) {
      const text = relayErrorText({ code });
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(COPY.errors.unknown);
    }
    expect(API_CODES as readonly string[]).toContain('INTRO_TOO_LONG');
    // 소개가 길 때의 글은 메모·연락 방법의 TOO_LONG와 따로 있고, 소개 500자를 말함
    expect(relayErrorText({ code: 'INTRO_TOO_LONG' })).toContain('소개');
    expect(relayErrorText({ code: 'INTRO_TOO_LONG' })).not.toBe(relayErrorText({ code: 'TOO_LONG' }));
    // 기존 TOO_LONG 글은 그대로
    expect(relayErrorText({ code: 'TOO_LONG' })).toBe('글이 너무 길어 보내지 않았어요. 메모는 500자, 연락 방법은 1,000자까지 적을 수 있어요. 글을 줄인 뒤 다시 보내 주세요.');
    // 소개에서만 나는 code 가운데 API_CODES에 없는 것이 없음(NOT_REGISTERED는 RELAY_CODES에 있음)
    for (const code of INTRO_CODES) expect([...API_CODES, ...Object.keys(RELAY_ERRORS)] as string[], code).toContain(code);
  });

  it('전달함 API-04·05·11(apps/relay handoffs.ts)이 내는 code는 모두 화면 문구가 있다(W7-2, P4-18)', () => {
    expect(HANDOFF_CODES.length).toBe(11);
    for (const code of HANDOFF_CODES) {
      const text = relayErrorText({ code });
      expect(text, code).toBeTruthy();
      expect(text, code).not.toBe(COPY.errors.unknown);
    }
    // 전달함에서만 나는 code는 HANDOFF_API_CODES에(P3 API_CODES 목록 시험은 그대로)
    expect([...HANDOFF_API_CODES].sort()).toEqual(['BAD_BLOB', 'EMPTY', 'NOT_ALLOWED', 'NOT_APPROVED', 'NO_ENC_KEY', 'TOO_LARGE']);
    for (const code of HANDOFF_CODES) expect([...API_CODES, ...HANDOFF_API_CODES, ...Object.keys(RELAY_ERRORS)] as string[], code).toContain(code);
    // EMPTY는 7-1번 14.2절 "전달함이 비어 있음"의 용어집 짝
    expect(relayErrorText({ code: 'EMPTY' })).toMatch(/^전달함이 비어 있어요\./);
    // TOO_LARGE는 원본을 직접 건네라는 안내(5번 2.3절)
    expect(relayErrorText({ code: 'TOO_LARGE' })).toMatch(/20MB/);
    expect(relayErrorText({ code: 'TOO_LARGE' })).toMatch(/직접 건네 주세요\.$/);
    // 같은 글이 둘 없음
    const texts = HANDOFF_API_CODES.map((c) => relayErrorText({ code: c }));
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('모르는 code는 일반 문구(무엇·왜·이제 무엇)로 떨어진다', () => {
    expect(relayErrorText({ code: 'SOMETHING_NEW' })).toBe(COPY.errors.unknown);
    expect(relayErrorText({ code: '' })).toBe(COPY.errors.unknown);
    // 객체의 원형 속성 이름도 모르는 code로 다룸
    expect(relayErrorText({ code: 'toString' })).toBe(COPY.errors.unknown);
    expect(relayErrorText({ code: 'chain' })).toBe(COPY.errors.unknown);
    expect(relayErrorText({ code: 'walletRejected' })).toBe(COPY.errors.unknown);
  });

  it('CHAIN_REJECTED + 등록부 오류 번호면 그 번호의 글', () => {
    expect(chainErrorText(6013)).toBeTruthy();
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: 6013 } })).toBe(chainErrorText(6013));
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: 6007 } })).toBe(chainErrorText(6007));
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: 6009 } })).toBe(chainErrorText(6009));
    expect(chainErrorText(6007)).not.toBe(chainErrorText(6009));
    expect(chainErrorText(6007)).not.toBe(chainErrorText(6013));
  });

  it('6000~6017 모두 글이 있고 서로 다르다(2판 M1: 6016 순번 다름·6017 등록 안 됨). 그 밖의 번호는 null', () => {
    const texts = Array.from({ length: 18 }, (_, i) => chainErrorText(6000 + i));
    for (const [i, s] of texts.entries()) expect(s, String(6000 + i)).toBeTruthy();
    expect(new Set(texts).size).toBe(18);
    expect(chainErrorText(5999)).toBeNull();
    expect(chainErrorText(6018)).toBeNull();
    expect(chainErrorText(0)).toBeNull();
  });

  it('CHAIN_REJECTED + 모르는 번호·번호 없음이면 CHAIN_REJECTED의 일반 글', () => {
    const general = RELAY_ERRORS.CHAIN_REJECTED.message;
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: 3012 } })).toBe(general);
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: null } })).toBe(general);
    expect(relayErrorText({ code: 'CHAIN_REJECTED', detail: { code: '6013' } })).toBe(general);
    expect(relayErrorText({ code: 'CHAIN_REJECTED' })).toBe(general);
  });

  it('NOT_CONFIRMED + detail.signature면 글에 줄인 거래 번호가 들어간다', () => {
    const sig = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
    const text = relayErrorText({ code: 'NOT_CONFIRMED', detail: { signature: sig } });
    expect(text).toContain(shortAddr(sig));
    expect(text).not.toContain(sig);
    expect(text).not.toContain('{signature}');
    // 서명이 없으면 중계 서버 글 그대로
    expect(relayErrorText({ code: 'NOT_CONFIRMED' })).toBe(RELAY_ERRORS.NOT_CONFIRMED.message);
  });

  it('지갑·서버 연결 문구가 있다', () => {
    expect(COPY.errors.walletRejected).toContain('서명이 취소됐어요');
    expect(COPY.errors.serverUnreachable).toContain('서버에 연결할 수 없어요');
    expect(COPY.errors.walletChangedTx).toContain('보내지 않았어요');
  });

  it('오류 문구는 "이제 무엇을 하면 되는가"로 끝난다(4번 3.5절). 예외는 4번 3.5절이 글자를 정한 셋(D-103)', () => {
    // 4번 3.5절 표의 글 그대로라 셋째 부분을 더하지 않는 것: 지갑에서 서명을 거절함, 서버에 닿지 않음,
    // 전송 뒤 확정되지 않음(할 일이 글 가운데에 있고 끝에 "두 번 올라가지 않음"을 덧붙임)
    const exempt = new Set(['walletRejected', 'serverUnreachable', 'notConfirmedWithSignature']);
    const missing: string[] = [];
    for (const [k, v] of Object.entries(COPY.errors)) {
      if (typeof v === 'string') {
        if (!exempt.has(k) && !/(세요|주세요)\.$/.test(v)) missing.push(`${k}: ${v}`);
      } else {
        for (const [code, text] of Object.entries(v)) if (!/세요\.$/.test(text)) missing.push(`chain.${code}: ${text}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('6000~6008은 7-1번 4.2절의 글을 뜻 그대로 해요체로 쓴 글로 시작한다(셋째 부분만 덧붙임)', () => {
    const docs: Record<number, string> = {
      // D Task 1: 4.2절의 글을 뜻 그대로 해요체로("주기" → "기간")
      6000: '관리 열쇠로만 할 수 있어요.',
      6001: '이미 등록이 취소된 보유자예요.',
      6002: '사유를 골라 주세요.',
      6003: '기록할 항목을 하나 이상 골라 주세요.',
      6004: '항목은 4개까지예요.',
      6005: '기간 길이는 1초 이상이어야 해요.',
      6006: '같은 항목을 두 번 넣을 수 없어요.',
      6008: '약속은 세 번까지 바꿀 수 있어요.',
    };
    for (const [code, text] of Object.entries(docs)) expect(chainErrorText(Number(code)), code).toMatch(new RegExp('^' + text.replace(/\./g, '\\.')));
    // 6007은 ADR-0001로 create_record도 내므로 "기록을 남길"을 더한 글(D-19, 용어집. D Task 1에서 "올릴" → "남길")
    expect(chainErrorText(6007)).toMatch(/^이 자산의 보유자만 약속을 바꾸거나 기록을 남길 수 있어요\./);
  });

  it('연락 요청 화면(받은 연락 요청·받은 꾸러미, 2판 M2)은 오류 글을 한 곳(lib/errors.ts uiErrorText)에서 가져온다(I-1: 따로 둔 errorText가 지갑 거절을 서버 탓으로 말했음)', () => {
    const web = join(import.meta.dirname, '..');
    for (const f of ['app/holder/requests/page.tsx', 'app/sourcing/receive/page.tsx']) {
      const src = readFileSync(join(web, f), 'utf8');
      expect(src, f).not.toMatch(/function errorText/);
      expect(src, f).toMatch(/uiErrorText/);
    }
  });

  it('로그인 취소·로그인 글 불일치 문구가 있고 무엇·왜·이제 무엇을 말한다', () => {
    expect(COPY.errors.loginCancelled).toMatch(/취소/);
    expect(COPY.errors.loginCancelled).toMatch(/세요\.$/);
    expect(COPY.errors.loginMessageMismatch).toMatch(/서명하지 않았어요/);
    expect(COPY.errors.loginMessageMismatch).toMatch(/세요\.$/);
  });
});

describe('uiErrorText: 서버를 부르는 화면의 오류 글(P4 Task 3 리뷰, W7 화면도 씀)', () => {
  it('지갑이 서명을 거절하면 walletRejected(서버 탓으로 말하지 않음)', () => {
    expect(uiErrorText(new WalletRejectedError(new Error('user rejected')))).toBe(COPY.errors.walletRejected);
  });
  it('지갑이 거래를 바꿔 돌려주면 walletChangedTx', () => {
    expect(uiErrorText(new WalletChangedTxError('x'))).toBe(COPY.errors.walletChangedTx);
  });
  it('서버 code·연결 실패·로그인 취소는 그대로', () => {
    expect(uiErrorText(new ApiError('NOT_HOLDER', 403))).toBe(COPY.errors.NOT_HOLDER);
    expect(uiErrorText(new ServerUnreachableError())).toBe(COPY.errors.serverUnreachable);
    expect(uiErrorText(new LoginCancelledError())).toBe(COPY.errors.loginCancelled);
  });
  it('서버의 답이 아닌 화면 쪽 오류(예: 지갑이 연결돼 있지 않음)는 서버 탓이 아닌 중립 글 clientFailed. 무엇·이제 무엇을 말함', () => {
    for (const e of [new Error('지갑이 연결돼 있지 않음'), new TypeError('x'), 'string']) {
      expect(uiErrorText(e)).toBe(COPY.errors.clientFailed);
    }
    expect(COPY.errors.clientFailed).not.toMatch(/서버/);
    expect(COPY.errors.clientFailed).toMatch(/세요\.$/);
  });
});
