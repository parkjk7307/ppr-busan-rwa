import { describe, it, expect } from 'vitest';
import { normalizeId, idHash, nameHash, docHash, newSalt, sha256, toHex, fromHex, REC_PREFIX, ASSET_PREFIX, SCHEMA_LAYOUT, EMPTY_HASH, recordNonce, encodeRecordData, decodeRecordData, periodEnd, endedPeriods, MEMO_MAX, CONTACT_MAX, INTRO_MAX, INTRO_LINE_MAX, HANDOFF_MAX_BYTES, codePointLength } from '../src';

const enc = (s: string) => new TextEncoder().encode(s);
const fill = (v: number) => new Uint8Array(32).fill(v);

describe('7-1번 3.3절 맞춰 볼 값', () => {
  it('normalizeId', () => {
    expect(normalizeId('scr 2024-0417')).toBe('SCR20240417');
    expect(normalizeId('SCR-2024-0417')).toBe('SCR20240417');
  });
  it('idHash', () => {
    expect(toHex(idHash(1, 'SCR-2024-0417'))).toBe('0a01a58d9f9522f5c72d395c695bab817fcebb2580a0c3673b3419f29e6da0de');
  });
  it('nameHash', () => {
    expect(toHex(nameHash('모의 선사 A'))).toBe('8d36391eb506def2d97af5929be47f2608f93c662e8f0d16338f27d50404648f');
  });
  it('docHash', () => {
    expect(toHex(docHash(fill(0x33), enc('hello')))).toBe('e6153a1b5f1c45ea57e34aab4569b8a87fb01b0e3fb10bcc4529112a1bab126c');
  });
  it('접두어 길이와 양식 layout의 합', () => {
    expect(REC_PREFIX.length).toBe(10);
    expect(ASSET_PREFIX.length).toBe(12);
    const size: Record<number, number> = { 0: 1, 2: 4, 4: 16 };
    expect(SCHEMA_LAYOUT.reduce((a, t) => a + size[t], 0)).toBe(71);
  });
});

describe('TC-REC-05 같은 파일도 지문이 매번 다름', () => {
  it('소금 두 번, 소금 없이 한 번: 셋 다 다르고 같은 소금이면 같음', () => {
    const file = enc('같은 파일');
    const s1 = newSalt(), s2 = newSalt();
    const a = toHex(docHash(s1, file)), b = toHex(docHash(s2, file)), c = toHex(sha256(file));
    expect(new Set([a, b, c]).size).toBe(3);
    expect(toHex(docHash(s1, file))).toBe(a);
  });
});

describe('TC-AST-02의 표기 정리 부분', () => {
  it('scr 2024 0417 도 같은 해시', () => {
    expect(toHex(idHash(1, 'scr 2024 0417'))).toBe(toHex(idHash(1, 'SCR-2024-0417')));
  });
});

describe('Review Focus 1: 식별값의 여러 공백', () => {
  it('탭, 겹친 공백, 전각 공백을 지우고 한글은 그대로', () => {
    expect(normalizeId('\tscr  2024　0417 ')).toBe('SCR20240417');
    expect(normalizeId(' 선박-a 1 ')).toBe('선박A1');
  });
});

describe('고유 번호와 자료 (7-1번 3.3절, 5번 탭 1.2·3.1절)', () => {
  const asset = fill(0x11), signer = fill(0x22);
  it('recordNonce', () => {
    expect(toHex(recordNonce(asset, 1, 0, 5, 0, signer))).toBe('4dc3ff9a895bb724960d7543526b3755d085b1342e3cd8500118135d07daec14');
    expect(toHex(recordNonce(asset, 1, 0, 5, 1, signer))).toBe('972a1a8bfbb9d74272903357770ca3991bc2d7ad04d05c0cc7b5eb7c20ff0207');
  });
  it('encodeRecordData는 71바이트, 칸 순서가 5번 탭 1.2절과 같음', () => {
    const h = docHash(fill(0x33), enc('hello'));
    const d = encodeRecordData({ asset, version: 0, period: 5, correction: 0, docHash: h, reason: 0 });
    expect(d.length).toBe(71);
    expect(toHex(d)).toBe('11'.repeat(32) + '00' + '05000000' + '00' + toHex(h) + '00');
    expect(decodeRecordData(d)).toEqual({ asset, version: 0, period: 5, correction: 0, docHash: h, reason: 0 });
  });
  it('길이가 71이 아니면 오류', () => {
    expect(() => decodeRecordData(new Uint8Array(70))).toThrow();
    expect(() => decodeRecordData(new Uint8Array(72))).toThrow();
  });
  it('주기 계산', () => {
    expect(periodEnd(1000, 60, 0)).toBe(1060);
    expect(periodEnd(1000, 60, 2)).toBe(1180);
    expect(endedPeriods(1000, 60, 999)).toBe(0);
    expect(endedPeriods(1000, 60, 1059)).toBe(0);
    expect(endedPeriods(1000, 60, 1060)).toBe(1);
    expect(endedPeriods(1000, 60, 1179)).toBe(2);
  });
});

describe('Review Focus 2: 범위를 넘는 숫자', () => {
  const base = { asset: fill(0x11), version: 0, period: 0, correction: 0, docHash: EMPTY_HASH, reason: 0 };
  it('주기 번호가 u32를 벗어나면 오류', () => {
    expect(() => encodeRecordData({ ...base, period: 2 ** 32 })).toThrow(RangeError);
    expect(() => encodeRecordData({ ...base, period: -1 })).toThrow(/period/);
    expect(() => recordNonce(fill(1), 1, 0, 2 ** 32, 0, fill(2))).toThrow(RangeError);
  });
  it('8비트 칸이 255를 넘으면 오류', () => {
    expect(() => encodeRecordData({ ...base, version: 256 })).toThrow(/version/);
    expect(() => encodeRecordData({ ...base, reason: 256 })).toThrow(/reason/);
    expect(() => recordNonce(fill(1), 256, 0, 0, 0, fill(2))).toThrow(/item/);
  });
  it('32바이트 칸의 길이가 틀리면 오류', () => {
    expect(() => encodeRecordData({ ...base, asset: new Uint8Array(31) })).toThrow();
    expect(() => recordNonce(fill(1), 1, 0, 0, 0, new Uint8Array(33))).toThrow();
  });
});

describe('Task 1 검토 보강', () => {
  it('idHash: assetType이 0..255 정수가 아니면 RangeError', () => {
    for (const t of [-1, 256, 1.5, NaN]) expect(() => idHash(t, 'A')).toThrow(RangeError);
  });
  it('normalizeId는 ASCII 영문만 대문자로', () => {
    expect(normalizeId('ß-a')).toBe('ßA');
  });
});

describe('주기 계산 입력 검사', () => {
  it('periodSec가 0 이하이거나 정수가 아니면 거부', () => {
    for (const p of [0, -60, 1.5, NaN, Infinity]) {
      expect(() => periodEnd(1000, p, 0)).toThrow(/periodSec/);
      expect(() => endedPeriods(1000, p, 2000)).toThrow(/periodSec/);
    }
  });
  it('startsAt, until, k가 음수이거나 정수가 아니면 거부', () => {
    expect(() => periodEnd(1000, 60, -1)).toThrow(/k/);
    expect(() => periodEnd(1000, 60, 0.5)).toThrow(/k/);
    expect(() => periodEnd(-1, 60, 0)).toThrow(/startsAt/);
    expect(() => endedPeriods(-1, 60, 5)).toThrow(/startsAt/);
    expect(() => endedPeriods(1000, 60, -5)).toThrow(/until/);
    expect(() => endedPeriods(1000, 60, 1.5)).toThrow(/until/);
  });
  it('경계값은 받아들임', () => {
    expect(periodEnd(0, 1, 0)).toBe(1);
    expect(endedPeriods(1000, 1, 1000)).toBe(0);
  });
});

describe('경계 값: u8 255, u32 4294967295', () => {
  const asset = new Uint8Array(32).fill(1);
  const signer = new Uint8Array(32).fill(2);
  it('recordNonce가 받아들임', () => {
    expect(recordNonce(asset, 255, 255, 4294967295, 255, signer)).toHaveLength(32);
    expect(toHex(recordNonce(asset, 255, 255, 4294967295, 255, signer))).not.toBe(toHex(recordNonce(asset, 255, 255, 4294967294, 255, signer)));
  });
  it('encodeRecordData와 decodeRecordData가 왕복', () => {
    const d = { asset, version: 255, period: 4294967295, correction: 255, docHash: new Uint8Array(32).fill(3), reason: 255 };
    expect(decodeRecordData(encodeRecordData(d))).toEqual(d);
  });
});

describe('fromHex: toHex의 거꾸로(P4-11 M-4, P4 Task 3)', () => {
  it('fromHex(toHex(x))는 x. 대문자도 받는다', () => {
    const x = Uint8Array.from({ length: 40 }, (_, i) => (i * 37) & 0xff);
    expect(fromHex(toHex(x))).toEqual(x);
    expect(fromHex('ABcd00ff')).toEqual(Uint8Array.of(0xab, 0xcd, 0x00, 0xff));
    expect(fromHex('')).toEqual(new Uint8Array(0));
  });
  it('16진수가 아닌 글자나 홀수 길이는 RangeError', () => {
    expect(() => fromHex('0g')).toThrow(RangeError);
    expect(() => fromHex('abc')).toThrow(RangeError);
    expect(() => fromHex('0x00')).toThrow(RangeError);
    expect(() => fromHex(' 00')).toThrow(RangeError);
  });
});

describe('글자 수 상수와 코드 포인트 셈(P4-11)', () => {
  it('상수 다섯', () => {
    expect([MEMO_MAX, CONTACT_MAX, INTRO_MAX, INTRO_LINE_MAX, HANDOFF_MAX_BYTES]).toEqual([500, 1000, 500, 60, 20_971_520]);
  });
  it('codePointLength는 코드 포인트로 셈(이모지 하나는 1)', () => {
    expect(codePointLength('가😀')).toBe(2);
    expect(codePointLength('')).toBe(0);
    expect('가😀'.length).toBe(3);
  });
});
