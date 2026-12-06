/** 받은 꾸러미·공개 대조 화면의 글(lib/check-view.ts, 2판 M2) */
import { describe, it, expect } from 'vitest';
import { COPY } from '../lib/copy';
import { checkSummary, periodText, receiveRowState, receiveSummary, rowDocName, shortFp } from '../lib/check-view';

describe('check-view', () => {
  it('기간 표시', () => {
    expect(periodText('2026')).toBe('2026년분');
    expect(periodText('2026-03')).toBe('2026년 3월분');
    expect(periodText('')).toBe(COPY.receive.periodNone);
  });
  it('문서 이름: 직접 입력 문서는 서버 이름, 없으면 플랫폼 이름', () => {
    expect(rowDocName(0x8000, { 0x8000: '모의 보관 계약' })).toBe('모의 보관 계약');
    expect(rowDocName(3)).toBe(COPY.market.docTypes[3]);
  });
  it('요약: 모두 같음 / 일부 다름 / 모두 다름(판단 말 없이 사실만)', () => {
    expect(receiveSummary({ match: 3, mismatch: 0, notOnChain: 0 })).toEqual({ same: true, text: '문서 3건 모두 올렸을 때와 같아요' });
    expect(receiveSummary({ match: 3, mismatch: 1, notOnChain: 0 })).toEqual({ same: false, text: '4건 중 3건은 올렸을 때와 같고, 1건은 달라요' });
    expect(receiveSummary({ match: 0, mismatch: 1, notOnChain: 1 }).same).toBe(false);
    expect(checkSummary({ match: 0, mismatch: 0, notOnChain: 0 })).toBeNull();
    expect(checkSummary({ match: 2, mismatch: 0, notOnChain: 1 })?.text).toBe('3건 중 2건은 올렸을 때와 같고, 1건은 달라요');
  });
  it('줄 상태와 지문 줄이기', () => {
    expect(receiveRowState({ result: 'match', createdAt: 0 })).toBe('지문 같음 · 공개 장부에 남은 때 1970-01-01 09:00:00');
    expect(receiveRowState({ result: 'notOnChain', createdAt: null })).toBe(COPY.receive.missing);
    expect(shortFp('3e9a' + '0'.repeat(56) + 'f02c')).toBe('3e9a…f02c');
  });
});
