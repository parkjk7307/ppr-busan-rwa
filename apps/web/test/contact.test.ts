import { generateKeyPairSync } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createEncKeyPair, encKeyMessage, exportPublicSpki, memoryKeyStore } from '@ppr/crypto';
import { testWalletFromBytes } from '../lib/test-wallet';
import { toBase64 } from '../lib/base64';
import { EncKeySigError, ensureEncKey, sealForRequest } from '../lib/handoff';
import { requesterKeyText, requesterSigner } from '../lib/contact';
import { COPY } from '../lib/copy';
import type { ContactRequestRow } from '../lib/api';
import { CONTACT_MAX, MEMO_MAX, contactText, memoTooLong, contactTooLong, pendingFor, statusText } from '../lib/contact';

const row = (p: Partial<ContactRequestRow> = {}): ContactRequestRow => ({
  id: 1, asset: 'A1', requester: 'R1', memo: '메모', status: 'pending',
  createdAt: 1, decidedAt: null, hasEncKey: false, handoff: null, ...p,
});

describe('pendingFor(SCR-02: 이 자산에 답을 기다리는 내 요청)', () => {
  it('그 자산의 pending만 고른다', () => {
    const rows = [
      row({ id: 1, asset: 'A1', status: 'approved' }),
      row({ id: 2, asset: 'A2', status: 'pending' }),
      row({ id: 3, asset: 'A1', status: 'pending' }),
      row({ id: 4, asset: 'A1', status: 'rejected' }),
    ];
    expect(pendingFor(rows, 'A1')?.id).toBe(3);
    expect(pendingFor(rows, 'A2')?.id).toBe(2);
    expect(pendingFor(rows, 'A3')).toBeNull();
    expect(pendingFor([], 'A1')).toBeNull();
  });
});

describe('statusText(세 상태를 글자로)', () => {
  it('대기 / 승인됨 / 거절됨, 보유자와 열람자 모두', () => {
    for (const role of ['holder', 'viewer'] as const) {
      expect(statusText(row({ status: 'pending' }), role)).toBe(COPY.status.pending);
      expect(statusText(row({ status: 'approved' }), role)).toBe(COPY.status.approved);
      expect(statusText(row({ status: 'rejected' }), role)).toBe(COPY.status.rejected);
    }
  });
});

describe('contactText', () => {
  it('승인됨이고 연락 방법이 있으면 글자 그대로(HTML로 바꾸지 않음)', () => {
    expect(contactText(row({ status: 'approved', contact: '<b>담당 부서</b> 02-000' }))).toBe('<b>담당 부서</b> 02-000');
  });
  it('승인됨인데 null이면 7일이 지나 지워졌다는 안내', () => {
    expect(contactText(row({ status: 'approved', contact: null }))).toBe(COPY.scr08.contactDeleted);
    expect(contactText(row({ status: 'approved' }))).toBe(COPY.scr08.contactDeleted);
  });
  it('승인되지 않은 요청에는 연락 방법 글이 없다', () => {
    expect(contactText(row({ status: 'pending', contact: null }))).toBe('');
    expect(contactText(row({ status: 'rejected', contact: null }))).toBe('');
  });
});

describe('글자 수(코드 포인트)', () => {
  it('메모 500자는 통과, 501자는 막힘', () => {
    expect(MEMO_MAX).toBe(500);
    expect(memoTooLong('가'.repeat(500))).toBe(false);
    expect(memoTooLong('가'.repeat(501))).toBe(true);
  });
  it('이모지 같은 두 칸 글자도 한 글자로 센다', () => {
    expect(memoTooLong('😀'.repeat(500))).toBe(false);
    expect(memoTooLong('😀'.repeat(501))).toBe(true);
  });
  it('연락 방법은 1,000자까지', () => {
    expect(CONTACT_MAX).toBe(1000);
    expect(contactTooLong('나'.repeat(1000))).toBe(false);
    expect(contactTooLong('나'.repeat(1001))).toBe(true);
  });
});


// ── 2판 S3: 요청자는 증권사 계정(번호), 암호화 공개키는 그 증권사의 브라우저 서명 열쇠가 `ppr:enckey:v1‖spki`에 서명 ──
function firmKey() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string };
  const key = new Uint8Array(64);
  key.set(Buffer.from(jwk.d, 'base64url'), 0);
  key.set(Buffer.from(jwk.x, 'base64url'), 32);
  return testWalletFromBytes(key);
}

describe('서버가 바꿔치기한 공개키는 보유자 확인에서 거부(계정 기준 전달함)', () => {
  const bundle = new Uint8Array([1, 2, 3]);
  it('requesterSigner: 계정 요청이면 서버가 준 증권사 서명 열쇠, 옛 지갑 요청이면 requester 그대로', () => {
    expect(requesterSigner(row({ requester: 'acct-uuid', requesterSigner: 'SIGNERKEY' }))).toBe('SIGNERKEY');
    expect(requesterSigner(row({ requester: 'WALLET' }))).toBe('WALLET');
    expect(requesterSigner(row({ requester: 'WALLET', requesterSigner: null }))).toBe('WALLET');
  });

  it('증권사 브라우저 열쇠가 서명한 공개키는 통과, 서버가 공개키를 다른 것으로 바꾸면 EncKeySigError(잠그지 않음)', async () => {
    const firm = firmKey();
    const { spki, sig } = await ensureEncKey(firm, memoryKeyStore(), async () => {});
    // ensureEncKey의 서명은 encKeyMessage(spki)에 대한 것
    const honest = row({ requester: 'acct-uuid', requesterSigner: firm.address, encPubkey: toBase64(spki), encPubkeySig: toBase64(sig), hasEncKey: true });
    const sealed = await sealForRequest(honest, bundle);
    expect(sealed.wrappedKey.length).toBeGreaterThan(0);
    // 서버가 자기 공개키로 바꿔치기(서명은 원래 열쇠의 것)
    const swapped = await exportPublicSpki((await createEncKeyPair()).publicKey);
    await expect(sealForRequest({ ...honest, encPubkey: toBase64(swapped) }, bundle)).rejects.toBeInstanceOf(EncKeySigError);
    expect(encKeyMessage(swapped)).not.toEqual(encKeyMessage(spki));
  });

  it('서버가 증권사 서명 열쇠 주소까지 다른 것으로 바꾸면(서명은 증권사 것) 서명이 맞지 않아 거부', async () => {
    const firm = firmKey();
    const { spki, sig } = await ensureEncKey(firm, memoryKeyStore(), async () => {});
    const evil = firmKey();
    const r = row({ requester: 'acct-uuid', requesterSigner: evil.address, encPubkey: toBase64(spki), encPubkeySig: toBase64(sig), hasEncKey: true });
    await expect(sealForRequest(r, bundle)).rejects.toBeInstanceOf(EncKeySigError);
  });
});

describe('최종 검토 I-6: 증권사 서명 열쇠의 앞 4자…뒤 4자(두 쪽 화면에 보이고 전화·메일로 맞춰 봄)', () => {
  it('requesterKeyText: 원본 요청(암호화 공개키 있음)이고 서버가 준 서명 열쇠가 있을 때만 줄인 글, 아니면 null', () => {
    const key = 'C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF';
    expect(requesterKeyText(row({ requester: 'acct', requesterSigner: key, hasEncKey: true }))).toBe('C69J…UjaF');
    expect(requesterKeyText(row({ requester: 'acct', requesterSigner: key, hasEncKey: false }))).toBeNull();
    expect(requesterKeyText(row({ requester: 'acct', requesterSigner: null, hasEncKey: true }))).toBeNull();
  });
});
