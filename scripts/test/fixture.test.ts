import { describe, it, expect } from 'vitest';
import { sha256, toHex, recordNonce, encodeRecordData, EMPTY_HASH } from '@ppr/core';
import { w0Asset, buildRecord, classifyRecreateFailure } from '../w0/fixture';

describe('w0Asset', () => {
  it('sha256("ppr:w0:"+tag+":"+runId)와 같다', () => {
    expect(toHex(w0Asset(5, 'a'))).toBe(toHex(sha256(new TextEncoder().encode('ppr:w0:a:5'))));
  });
  it('runId·tag마다 다르고 같은 입력은 같다', () => {
    expect(w0Asset(5, 'a')).toEqual(w0Asset(5, 'a'));
    expect(toHex(w0Asset(5, 'a'))).not.toBe(toHex(w0Asset(6, 'a')));
    expect(toHex(w0Asset(5, 'a'))).not.toBe(toHex(w0Asset(5, 'b')));
    expect(w0Asset(5, 'a').length).toBe(32);
  });
});

describe('buildRecord', () => {
  const asset = w0Asset(1, 't');
  const holder = new Uint8Array(32).fill(7);
  const base = { asset, item: 1, version: 0, period: 0, correction: 0, holder };
  it('기본 nonce는 recordNonce, 자료는 71바이트', () => {
    const r = buildRecord(base);
    expect(toHex(r.nonce)).toBe(toHex(recordNonce(asset, 1, 0, 0, 0, holder)));
    expect(r.data.length).toBe(71);
    expect(toHex(r.data)).toBe(toHex(encodeRecordData({ asset, version: 0, period: 0, correction: 0, docHash: EMPTY_HASH, reason: 0 })));
  });
  it('nonce를 직접 넘기면 그것을 쓰고 자료는 그대로', () => {
    const n = new Uint8Array(32).fill(9);
    const r = buildRecord({ ...base, nonce: n });
    expect(r.nonce).toBe(n);
    expect(toHex(r.data)).toBe(toHex(buildRecord(base).data));
  });
  it('nonce 길이가 틀리면 오류', () => {
    expect(() => buildRecord({ ...base, nonce: new Uint8Array(31) })).toThrow();
  });
});

import { isDuplicateAccountError } from '../w0/fixture';
describe('isDuplicateAccountError', () => {
  it('already in use 시뮬레이션 오류는 true', () => {
    const e = Object.assign(new Error('Transaction simulation failed'), {
      context: { logs: ['Allocate: account Address { address: X, base: None } already in use', 'Program 1111 failed: custom program error: 0x0'] },
    });
    expect(isDuplicateAccountError(e)).toBe(true);
    expect(isDuplicateAccountError(new Error('x', { cause: e }))).toBe(true);
  });
  it('등록부 → SAS → System으로 겹친 호출처럼 Allocate 줄이 끝 4줄 밖에 있어도 true', () => {
    const e = Object.assign(new Error('Transaction simulation failed'), {
      context: { logs: ['Program REG invoke [1]', 'Program SAS invoke [2]', 'Allocate: account Address { address: X, base: None } already in use', 'Program 1111 failed: custom program error: 0x0', 'Program SAS consumed 1 of 2', 'Program SAS failed: custom program error: 0x0', 'Program REG consumed 1 of 2', 'Program REG failed: custom program error: 0x0'] },
    });
    expect(isDuplicateAccountError(e)).toBe(true);
  });
  it('연결 오류, 잔액 부족, 사전 오류는 false', () => {
    expect(isDuplicateAccountError(new Error('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:8899') }))).toBe(false);
    expect(isDuplicateAccountError(Object.assign(new Error('Transaction simulation failed'), { context: { logs: ['Transfer: insufficient lamports 0, need 1'] } }))).toBe(false);
    expect(isDuplicateAccountError(new Error('ctx.credential/schema 없음(2번이 먼저 돌아야 함)'))).toBe(false);
    expect(isDuplicateAccountError('already in use')).toBe(false);
  });
});

import { isProgramRejection } from '../w0/fixture';
describe('isProgramRejection (프로그램이 검사하고 거부한 오류만 true)', () => {
  const sim = (logs: string[]) => Object.assign(new Error('Transaction simulation failed'), { context: { logs } });
  it('프로그램 실패 로그는 true', () => {
    expect(isProgramRejection(sim(['Program 22zo invoke [1]', 'Program 22zo failed: custom program error: 0x7']))).toBe(true);
    expect(isProgramRejection(new Error('x', { cause: sim(['Program log: Error: Invalid authority', 'Program 22zo failed: invalid account data for instruction']) }))).toBe(true);
    expect(isProgramRejection(sim(['Allocate: account X already in use']))).toBe(true);
  });
  it('연결 오류, 잔액 부족, 시간 초과, 지역 버그는 false', () => {
    expect(isProgramRejection(new Error('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:8899') }))).toBe(false);
    expect(isProgramRejection(sim(['Transfer: insufficient lamports 0, need 1', 'Program 1111 failed: custom program error: 0x1']))).toBe(false);
    expect(isProgramRejection(new Error('confirmed까지 기다리다 시간 초과'))).toBe(false);
    expect(isProgramRejection(new Error('signers에 있는 주소가 명령 안에 서명자로 없음: X'))).toBe(false);
    expect(isProgramRejection(new Error('Blockhash not found'))).toBe(false);
    expect(isProgramRejection('Program failed')).toBe(false);
  });
});

import { findBytes } from '../w0/fixture';
describe('findBytes', () => {
  it('처음 나오는 자리, 없으면 -1, 빈 값은 -1', () => {
    const h = Uint8Array.from([0, 1, 2, 3, 1, 2, 3]);
    expect(findBytes(h, Uint8Array.from([1, 2, 3]))).toBe(1);
    expect(findBytes(h, Uint8Array.from([3, 4]))).toBe(-1);
    expect(findBytes(h, Uint8Array.from([2, 3]))).toBe(2);
    expect(findBytes(h, new Uint8Array(0))).toBe(-1);
    expect(findBytes(h, Uint8Array.from([3]))).toBe(3);
    expect(findBytes(Uint8Array.from([1]), Uint8Array.from([1, 2]))).toBe(-1);
  });
});

import { isAuthorizationRejection } from '../w0/fixture';
describe('isAuthorizationRejection (SAS가 서명자 권한 없음으로 거부한 것만 true)', () => {
  const SAS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG';
  const sim = (logs: string[]) => Object.assign(new Error('Transaction simulation failed'), { context: { logs } });
  it('SAS의 custom program error 0x5(허락되지 않은 서명자 관찰값)는 true', () => {
    expect(isAuthorizationRejection(sim([`Program ${SAS} invoke [1]`, `Program ${SAS} failed: custom program error: 0x5`]))).toBe(true);
    expect(isAuthorizationRejection(new Error('x', { cause: sim([`Program ${SAS} failed: custom program error: 0x5`]) }))).toBe(true);
  });
  it('잘못 만든 명령, 다른 프로그램, 다른 오류 번호, 연결 오류는 false', () => {
    expect(isAuthorizationRejection(sim([`Program ${SAS} invoke [1]`, 'Program log: Invalid Credential Data', `Program ${SAS} failed: invalid account data for instruction`]))).toBe(false);
    expect(isAuthorizationRejection(sim([`Program ${SAS} failed: NotEnoughAccountKeys`]))).toBe(false);
    expect(isAuthorizationRejection(sim([`Program ${SAS} failed: custom program error: 0x0`]))).toBe(false);
    expect(isAuthorizationRejection(sim(['Program 1111 failed: custom program error: 0x5']))).toBe(false);
    expect(isAuthorizationRejection(sim([`Program ${SAS} failed: custom program error: 0x50`]))).toBe(false);
    expect(isAuthorizationRejection(new Error('fetch failed'))).toBe(false);
    expect(isAuthorizationRejection('custom program error: 0x5')).toBe(false);
  });
});

describe('classifyRecreateFailure (7번: 닫은 뒤 다시 만들기가 막힌 이유)', () => {
  const dup = new Error('Allocate: account Address already in use');
  const other = new Error('Program 22zo failed: custom program error: 0x1');
  it('계정 충돌 오류이면서 계정이 실제로 있을 때만 거부', () => {
    expect(classifyRecreateFailure(dup, true)).toBe('rejected');
  });
  it('계정 충돌 오류라도 계정이 없으면 확인 못 함', () => {
    expect(classifyRecreateFailure(dup, false)).toBe('unknown');
  });
  it('다른 프로그램 거부나 연결 오류는 계정이 있어도 확인 못 함', () => {
    expect(classifyRecreateFailure(other, true)).toBe('unknown');
    expect(classifyRecreateFailure(new Error('fetch failed'), true)).toBe('unknown');
  });
});

import { createRecordWithExpiryFallback, getTransactionWithRetry } from '../w0/fixture';
describe('createRecordWithExpiryFallback', () => {
  const progErr = () => Object.assign(new Error('x'), { context: { logs: ['Program 22zo failed: custom program error: 0x1'] } });
  const input: any = { asset: new Uint8Array(32), item: 1, version: 0, period: 0, correction: 0, holder: {} };
  it('0이 되면 그대로', async () => {
    const calls: unknown[] = [];
    const r = await createRecordWithExpiryFallback({} as any, input, (async (_c: any, i: any) => { calls.push(i.expiry); return { attestation: 'A', nonce: new Uint8Array(32), signature: 'S' }; }) as any);
    expect(calls).toEqual([0]); expect(r.expiry).toBe(0); expect(r.rejectedZero).toBeUndefined();
  });
  it('프로그램 거부면 FAR_EXPIRY로 다시', async () => {
    const calls: unknown[] = [];
    const r = await createRecordWithExpiryFallback({} as any, input, (async (_c: any, i: any) => { calls.push(i.expiry); if (i.expiry === 0) throw progErr(); return { attestation: 'A', nonce: new Uint8Array(32), signature: 'S' }; }) as any);
    expect(calls).toEqual([0, 4102444800]); expect(r.expiry).toBe(4102444800); expect(r.rejectedZero).toBeTruthy();
  });
  it('연결 오류 등은 다시 시도하지 않고 던짐', async () => {
    let n = 0;
    await expect(createRecordWithExpiryFallback({} as any, input, (async () => { n++; throw new Error('fetch failed'); }) as any)).rejects.toThrow('fetch failed');
    expect(n).toBe(1);
  });
});
describe('getTransactionWithRetry', () => {
  const rpcOf = (seq: any[]) => { let i = 0; return { rpc: { getTransaction: () => ({ send: async () => { const v = seq[Math.min(i++, seq.length - 1)]; if (v instanceof Error) throw v; return v; } }) } } as any; };
  it('null 두 번 뒤 거래가 오면 돌려줌', async () => {
    const tx = { meta: { fee: 5 } };
    expect(await getTransactionWithRetry(rpcOf([null, null, tx]), 'S' as any, { delayMs: 1 })).toBe(tx);
  });
  it('429 뒤 거래가 와도 돌려줌', async () => {
    const tx = { meta: { fee: 5 } };
    expect(await getTransactionWithRetry(rpcOf([new Error('429 Too Many Requests'), tx]), 'S' as any, { delayMs: 1 })).toBe(tx);
  });
  it('계속 null이면 분명한 오류', async () => {
    await expect(getTransactionWithRetry(rpcOf([null]), 'SIG1' as any, { tries: 3, delayMs: 1 })).rejects.toThrow(/SIG1.*3번/);
  });
});
