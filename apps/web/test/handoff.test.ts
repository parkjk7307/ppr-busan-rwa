/**
 * 전달함 화면의 계산(7-1번 14.3·14.4절, P4 Task 9, TC-ENC-05~07의 단위 부분, Review Focus 1).
 * 열쇠 보관은 메모리(memoryKeyStore). 지갑은 Node가 만든 ed25519 열쇠로 서명하는 시험용 지갑.
 */
import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from '@solana/kit';
import { BundleError, HANDOFF_MAX_BYTES, buildBundle, buildBundleV2, type BundleEntryMetaV2 } from '@ppr/core';
import * as cryptoPkg from '@ppr/crypto';
import {
  BLOB_OVERHEAD, DecryptError, createEncKeyPair, decryptBundle, encKeyMessage, exportPublicSpki, memoryKeyStore, storeEncKeyPair, unwrapKey,
  type KeyStore,
} from '@ppr/crypto';
import { COPY } from '../lib/copy';
import type { ContactRequestRow, HandoffInfo } from '../lib/api';
import { testWalletFromBytes } from '../lib/test-wallet';
import type { WalletPort } from '../lib/wallet';
import {
  EncKeySigError, EncKeySignFailedError, HandoffTooLargeError, NoEncKeyError, SigCheckUnavailableError, ensureEncKey, handoffFileName, handoffStateText, handoffTooLarge,
  handoffView, otherAssetCount, receiveHandoff, sealForRequest, verifyEncKeySig,
} from '../lib/handoff';
import { toBase64 } from '../lib/base64';

// 서명 검사를 할 수 없는 브라우저(Ed25519가 없는 crypto.subtle)를 흉내 내기 위해 감쌈(기본은 그대로)
const kit = vi.hoisted(() => ({ broken: false }));
vi.mock('@solana/kit', async (orig) => {
  const real = await orig<typeof import('@solana/kit')>();
  return {
    ...real,
    getPublicKeyFromAddress: (a: Parameters<typeof real.getPublicKeyFromAddress>[0]) =>
      (kit.broken ? Promise.reject(new Error('Ed25519 없음')) : real.getPublicKeyFromAddress(a)),
  };
});

// 잠그기(encryptBundle)를 불렀는지 세기 위해 패키지를 감쌈(동작은 그대로)
vi.mock('@ppr/crypto', async (orig) => {
  const real = await orig<typeof import('@ppr/crypto')>();
  return { ...real, encryptBundle: vi.fn(real.encryptBundle) };
});
const encryptSpy = vi.mocked(cryptoPkg.encryptBundle);
beforeEach(() => { encryptSpy.mockClear(); });

/** 새 ed25519 지갑(64바이트: 비밀 32 ‖ 공개 32) */
function newWallet(): WalletPort {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string };
  const key = new Uint8Array(64);
  key.set(Buffer.from(jwk.d, 'base64url'), 0);
  key.set(Buffer.from(jwk.x, 'base64url'), 32);
  return testWalletFromBytes(key);
}

const ASSET = 'Asset1111111111111111111111111111111111111' as Address;
const OTHER = 'Xther1111111111111111111111111111111111111' as Address;

/** 2판 꾸러미 건(2판 M2: 보유자가 올리기 끝에 저장하는 꾸러미가 판 2) */
function meta(asset: string, n: number): BundleEntryMetaV2 {
  const hex = (b: number) => b.toString(16).padStart(2, '0').repeat(32);
  return {
    asset, docType: 3, seq: n, correction: 0, signer: ASSET, nonce: hex(n), salt: hex(0xaa),
    fileName: `f${n}.pdf`, fileSize: 3, docHash: hex(0), period: '',
  };
}
const bundleOf = (assets: string[]) => buildBundleV2(assets.map((a, i) => ({ meta: meta(a, i + 1), bytes: new Uint8Array([1, 2, i]) })));
/** 1판 꾸러미(2판 화면은 받지 않음) */
const v1Bundle = () => buildBundle([{ meta: { asset: ASSET, item: 1, commitmentVersion: 0, period: 1, amendSeq: 0, signer: ASSET, nonce: '01'.repeat(32), salt: 'aa'.repeat(32), fileName: 'a.csv', fileSize: 3, docHash: '00'.repeat(32) }, bytes: new Uint8Array([1, 2, 3]) }]);

const row = (p: Partial<ContactRequestRow> = {}): ContactRequestRow => ({
  id: 7, asset: ASSET, requester: 'R', memo: null, status: 'approved', createdAt: 1, decidedAt: 2, hasEncKey: true, handoff: null, ...p,
});

/** 열람자 V: 열쇠쌍을 만들어 보관하고, 공개키에 지갑 서명을 붙인 요청 줄 */
async function requestOf(v: WalletPort, store: KeyStore = memoryKeyStore()) {
  const pair = await createEncKeyPair();
  const stored = await storeEncKeyPair(pair, v.address, store);
  const sig = await v.signMessage(encKeyMessage(stored.publicSpki));
  return { store, spki: stored.publicSpki, sig, row: row({ requester: v.address, encPubkey: toBase64(stored.publicSpki), encPubkeySig: toBase64(sig) }) };
}

describe('verifyEncKeySig(14.3절 둘째 줄 ①)', () => {
  it('요청 지갑이 encKeyMessage(spki)에 한 서명이면 참, spki를 바꾸거나 다른 지갑의 서명이면 거짓', async () => {
    const v = newWallet();
    const other = newWallet();
    const spki = await exportPublicSpki((await createEncKeyPair()).publicKey);
    const spki2 = await exportPublicSpki((await createEncKeyPair()).publicKey);
    const sig = await v.signMessage(encKeyMessage(spki));
    expect(await verifyEncKeySig(v.address, spki, sig)).toBe(true);
    expect(await verifyEncKeySig(v.address, spki2, sig)).toBe(false);
    expect(await verifyEncKeySig(v.address, spki, await other.signMessage(encKeyMessage(spki)))).toBe(false);
    expect(await verifyEncKeySig(other.address, spki, sig)).toBe(false);
    // 꼴이 틀린 값도 던지지 않고 거짓
    expect(await verifyEncKeySig(v.address, spki, sig.slice(0, 63))).toBe(false);
    expect(await verifyEncKeySig('not-an-address' as Address, spki, sig)).toBe(false);
  });

  it('이 브라우저가 서명을 검사할 수 없으면 거짓이 아니라 SigCheckUnavailableError(서명 불일치와 다른 글). 올리기·요청 보내기도 멈춤', async () => {
    const v = newWallet();
    const { row: r, store } = await requestOf(v);
    kit.broken = true;
    try {
      await expect(verifyEncKeySig(v.address, new Uint8Array(294), new Uint8Array(64))).rejects.toBeInstanceOf(SigCheckUnavailableError);
      await expect(sealForRequest(r, bundleOf([ASSET]))).rejects.toBeInstanceOf(SigCheckUnavailableError);
      await expect(ensureEncKey(v, store, async () => {})).rejects.toBeInstanceOf(SigCheckUnavailableError);
      expect(encryptSpy).not.toHaveBeenCalled();
    } finally {
      kit.broken = false;
    }
  });
});

describe('sealForRequest(서명 검사 → 크기 검사 → 잠그기 → 감싸기)', () => {
  it('바꿔치기한 공개키(서명은 원래 열쇠의 것)면 EncKeySigError이고 잠그지 않음', async () => {
    const v = newWallet();
    const { row: r } = await requestOf(v);
    const swapped = await exportPublicSpki((await createEncKeyPair()).publicKey);
    await expect(sealForRequest({ ...r, encPubkey: toBase64(swapped) }, bundleOf([ASSET]))).rejects.toBeInstanceOf(EncKeySigError);
    // 열쇠나 서명이 없는 줄도 같음
    await expect(sealForRequest({ ...r, encPubkey: null }, bundleOf([ASSET]))).rejects.toBeInstanceOf(EncKeySigError);
    await expect(sealForRequest({ ...r, encPubkeySig: undefined }, bundleOf([ASSET]))).rejects.toBeInstanceOf(EncKeySigError);
    expect(encryptSpy).not.toHaveBeenCalled();
  });

  it('잠근 크기가 한도를 넘는 묶음은 잠그기 전에 HandoffTooLargeError(P4-19). 딱 한도면 됨', async () => {
    expect(handoffTooLarge(HANDOFF_MAX_BYTES - BLOB_OVERHEAD)).toBe(false);
    expect(handoffTooLarge(HANDOFF_MAX_BYTES - BLOB_OVERHEAD + 1)).toBe(true);
    const v = newWallet();
    const { row: r } = await requestOf(v);
    await expect(sealForRequest(r, new Uint8Array(HANDOFF_MAX_BYTES - BLOB_OVERHEAD + 1))).rejects.toBeInstanceOf(HandoffTooLargeError);
    expect(encryptSpy).not.toHaveBeenCalled();
  });

  it('맞는 요청이면 PPR1 암호문과 256바이트 감싼 열쇠. 요청자의 개인키로 풀면 같은 묶음', async () => {
    const v = newWallet();
    const { row: r, store } = await requestOf(v);
    const bundle = bundleOf([ASSET]);
    const { blob, wrappedKey } = await sealForRequest(r, bundle);
    expect(encryptSpy).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(blob.slice(0, 4))).toBe('PPR1');
    expect(wrappedKey.length).toBe(256);
    const key = await unwrapKey(wrappedKey, (await store.get(v.address))!.privateKey);
    expect(await decryptBundle(blob, key)).toEqual(bundle);
  });
});

describe('otherAssetCount(P4-23)', () => {
  it('건 전체 수와 요청의 자산이 아닌 건의 수. 못 읽는 묶음은 BundleError 그대로', () => {
    expect(otherAssetCount(bundleOf([ASSET, OTHER, OTHER]), ASSET)).toEqual({ total: 3, other: 2 });
    expect(otherAssetCount(bundleOf([ASSET]), ASSET)).toEqual({ total: 1, other: 0 });
    expect(() => otherAssetCount(new TextEncoder().encode('zip 아님'), ASSET)).toThrow(BundleError);
    // 2판 M2: 1판 꾸러미는 version 오류(섞어 보내지 않음)
    expect(() => otherAssetCount(v1Bundle(), ASSET)).toThrow(expect.objectContaining({ reason: 'version' }));
  });
});

describe('receiveHandoff(14.3절 셋째 줄, Review Focus 1)', () => {
  async function uploaded(blob: Uint8Array, wrappedKey: Uint8Array) {
    const markReceived = vi.fn(async (_id: number) => {});
    const downloadHandoff = vi.fn(async (_id: number) => ({ blob, wrappedKey }));
    return { client: { markReceived, downloadHandoff }, markReceived, downloadHandoff };
  }

  it('정상: 풀린 묶음 바이트가 올린 것과 같고 받았음을 한 번 알림', async () => {
    const v = newWallet();
    const { row: r, store } = await requestOf(v);
    const bundle = bundleOf([ASSET, OTHER]);
    const sealed = await sealForRequest(r, bundle);
    const f = await uploaded(sealed.blob, sealed.wrappedKey);
    const out = await receiveHandoff({ client: f.client, store, wallet: v.address, row: r });
    expect(out.bundle).toEqual(bundle);
    expect(f.markReceived).toHaveBeenCalledTimes(1);
    expect(f.markReceived).toHaveBeenCalledWith(r.id);
  });

  it('다른 개인키(다른 사람의 사본을 들여옴): DecryptError이고 받았음을 알리지 않음', async () => {
    const v = newWallet();
    const { row: r } = await requestOf(v);
    const sealed = await sealForRequest(r, bundleOf([ASSET]));
    const wrongStore = memoryKeyStore();
    await storeEncKeyPair(await createEncKeyPair(), v.address, wrongStore);
    const f = await uploaded(sealed.blob, sealed.wrappedKey);
    await expect(receiveHandoff({ client: f.client, store: wrongStore, wallet: v.address, row: r })).rejects.toBeInstanceOf(DecryptError);
    expect(f.markReceived).not.toHaveBeenCalled();
  });

  it('이 브라우저에 열쇠가 없음: NoEncKeyError이고 내려받지도 알리지도 않음', async () => {
    const v = newWallet();
    const { row: r } = await requestOf(v);
    const sealed = await sealForRequest(r, bundleOf([ASSET]));
    const f = await uploaded(sealed.blob, sealed.wrappedKey);
    await expect(receiveHandoff({ client: f.client, store: memoryKeyStore(), wallet: v.address, row: r })).rejects.toBeInstanceOf(NoEncKeyError);
    expect(f.downloadHandoff).not.toHaveBeenCalled();
    expect(f.markReceived).not.toHaveBeenCalled();
  });

  it('풀렸지만 증빙 묶음이 아님: BundleError이고 받았음을 알리지 않음', async () => {
    const v = newWallet();
    const { row: r, store } = await requestOf(v);
    const sealed = await sealForRequest(r, new TextEncoder().encode('묶음이 아닌 글'));
    const f = await uploaded(sealed.blob, sealed.wrappedKey);
    await expect(receiveHandoff({ client: f.client, store, wallet: v.address, row: r })).rejects.toBeInstanceOf(BundleError);
    expect(f.markReceived).not.toHaveBeenCalled();
  });
});

describe('ensureEncKey(P4-16, 14.3절 첫 줄)', () => {
  it('보관된 열쇠가 있으면 새로 만들지 않고 사본도 받게 하지 않음. 그 공개키에 서명', async () => {
    const v = newWallet();
    const store = memoryKeyStore();
    const before = await storeEncKeyPair(await createEncKeyPair(), v.address, store);
    const backup = vi.fn(async () => {});
    const put = vi.spyOn(store, 'put');
    const out = await ensureEncKey(v, store, backup);
    expect(backup).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(out.spki).toEqual(before.publicSpki);
    expect(await verifyEncKeySig(v.address, out.spki, out.sig)).toBe(true);
  });

  it('없으면 만들고, 사본 내려받기가 끝난 뒤에 보관하고, encKeyMessage(spki)에 서명', async () => {
    const v = newWallet();
    const store = memoryKeyStore();
    const order: string[] = [];
    const realPut = store.put.bind(store);
    store.put = async (w, k) => { order.push('put'); await realPut(w, k); };
    const signed: Uint8Array[] = [];
    const wallet: WalletPort = { ...v, signMessage: async (b) => { order.push('sign'); signed.push(b); return v.signMessage(b); } };
    let release!: () => void;
    const backup = vi.fn((b: { bytes: Uint8Array; fileName: string }) => {
      order.push('backup');
      expect(b.fileName).toBe(`ppr-enc-key-${v.address.slice(0, 4)}.key`);
      expect(b.bytes.length).toBeGreaterThan(1000);
      return new Promise<void>((res) => { release = () => { order.push('backup-done'); res(); }; });
    });
    const p = ensureEncKey(wallet, store, backup);
    await vi.waitFor(() => expect(backup).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['backup']); // 사본이 끝나기 전에는 보관하지 않음
    release();
    const out = await p;
    expect(order).toEqual(['backup', 'backup-done', 'put', 'sign']);
    expect((await store.get(v.address))!.publicSpki).toEqual(out.spki);
    expect(signed).toEqual([encKeyMessage(out.spki)]);
    expect(await verifyEncKeySig(v.address, out.spki, out.sig)).toBe(true);
  });

  it('사본 내려받기가 실패하면 보관하지 않음', async () => {
    const v = newWallet();
    const store = memoryKeyStore();
    await expect(ensureEncKey(v, store, async () => { throw new Error('막힘'); })).rejects.toThrow('막힘');
    expect(await store.get(v.address)).toBeNull();
  });

  it('지갑이 서명하지 않거나 다른 글에 서명하면 EncKeySignFailedError(열쇠는 남아 다음에 다시 씀)', async () => {
    const v = newWallet();
    const store = memoryKeyStore();
    const refuse: WalletPort = { ...v, signMessage: async () => { throw new Error('거절'); } };
    await expect(ensureEncKey(refuse, store, async () => {})).rejects.toBeInstanceOf(EncKeySignFailedError);
    expect(await store.get(v.address)).not.toBeNull();
    // 앞에 글자를 붙여 서명하는 지갑(서명이 encKeyMessage와 맞지 않음)
    const prefixed: WalletPort = { ...v, signMessage: async (b) => v.signMessage(new Uint8Array([0, ...b])) };
    const backup = vi.fn(async () => {});
    await expect(ensureEncKey(prefixed, store, backup)).rejects.toBeInstanceOf(EncKeySignFailedError);
    expect(backup).not.toHaveBeenCalled();
  });
});

describe('전달 상태(14.4절 SCR-06 목록, 기한)', () => {
  const h = (state: HandoffInfo['state'], uploadedAt = 1_000): HandoffInfo => ({ state, uploadedAt, expiresAt: uploadedAt + 604_800 });
  it('null은 올리지 않음, 넷의 글자', () => {
    expect(handoffView(null, null)).toBe('none');
    expect(handoffStateText(null)).toBe(COPY.handoff.state.none);
    expect(handoffStateText(h('uploaded'))).toBe(COPY.handoff.state.uploaded);
    expect(handoffStateText(h('received'))).toBe(COPY.handoff.state.received);
    expect(handoffStateText(h('expired'))).toBe(COPY.handoff.state.expired);
    expect([COPY.handoff.state.none, COPY.handoff.state.uploaded, COPY.handoff.state.received, COPY.handoff.state.expired])
      .toEqual(['올리지 않음', '올림', '받음', '기한 지남']);
  });
  it('서버가 uploaded라고 해도 expiresAt <= 지금이면 기한 지남. 지금을 모르면 서버의 상태대로', () => {
    expect(handoffView(h('uploaded'), 1_000 + 604_799)).toBe('uploaded');
    expect(handoffView(h('uploaded'), 1_000 + 604_800)).toBe('expired');
    expect(handoffStateText(h('uploaded'), 1_000 + 604_800)).toBe(COPY.handoff.state.expired);
    expect(handoffView(h('uploaded'), null)).toBe('uploaded');
    expect(handoffView(h('received'), 9_999_999)).toBe('received');
  });
  it('받은 묶음 파일 이름은 올린 시각(서버 값)으로 만든 묶음 이름', () => {
    expect(handoffFileName(row({ asset: ASSET, handoff: h('uploaded', 1_796_187_785) }))).toMatch(/^ppr-bundle-Asset111-\d{8}-\d{6}\.zip$/);
  });
});
