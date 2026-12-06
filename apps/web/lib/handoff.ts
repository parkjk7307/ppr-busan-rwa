/**
 * 전달함 화면의 계산(7-1번 14.3·14.4절, 4번 SCR-02·06·08, P4 Task 9, P4-16·P4-19·P4-22·P4-23).
 * - 암호 계산은 @ppr/crypto만 쓴다(crypto.subtle). 잠그지 않은 묶음, 파일 열쇠, 개인키는 이 컴퓨터 밖으로 나가지 않는다.
 *   서버로 가는 것은 API-06의 공개키·서명, API-04의 암호문·감싼 열쇠뿐이다.
 * - 개인키는 KeyStore(기본 IndexedDB)에 꺼낼 수 없는 형태로만 둔다. 이 파일은 개인키를 돌려주거나 기록(console)에 남기지 않는다.
 * - 열쇠를 새로 만드는 것은 이 브라우저에 그 지갑의 열쇠가 없을 때뿐이다(이미 있는 열쇠를 조용히 바꾸지 않음).
 */
import { getPublicKeyFromAddress, isAddress, verifySignature, type Address, type SignatureBytes } from '@solana/kit';
import { HANDOFF_MAX_BYTES, bundleFileName, parseBundleV2 } from '@ppr/core';
import {
  createEncKeyPair, decryptBundle, encKeyMessage, encryptBundle, encryptedSize, exportKeyBackup, storeEncKeyPair, unwrapKey, wrapKey,
  type KeyStore, type StoredEncKey,
} from '@ppr/crypto';
import { COPY } from './copy';
import { requesterSigner } from './contact';
import { fromBase64 } from './base64';
import type { ContactRequestRow, HandoffInfo, RelayClient } from './api';
import type { WalletPort } from './wallet';

/** 요청의 암호화 공개키가 요청 지갑의 서명과 맞지 않음(14.4절 SCR-06 ①). 잠그지도 올리지도 않음 */
export class EncKeySigError extends Error {
  constructor() {
    super('요청의 암호화 공개키 서명이 요청 지갑의 것이 아님');
    this.name = 'EncKeySigError';
  }
}

/** 잠근 크기가 전달함 한도(HANDOFF_MAX_BYTES)를 넘음(P4-19). 잠그기 전에 멈춤 */
export class HandoffTooLargeError extends Error {
  constructor() {
    super('잠근 묶음이 전달함 한도를 넘음');
    this.name = 'HandoffTooLargeError';
  }
}

/** 이 브라우저에 그 지갑의 암호화 열쇠가 없음(14.4절 SCR-08 ①). 내려받지 않음 */
export class NoEncKeyError extends Error {
  constructor() {
    super('이 브라우저에 암호화 열쇠가 없음');
    this.name = 'NoEncKeyError';
  }
}

/** 지갑이 열쇠 확인 글(encKeyMessage)에 서명하지 않았거나, 그 글이 아닌 것에 서명함(사람 확인: Phantom의 이진 글 서명) */
export class EncKeySignFailedError extends Error {
  constructor(cause?: unknown) {
    super('지갑이 열쇠 확인 글에 서명하지 않음', { cause });
    this.name = 'EncKeySignFailedError';
  }
}

/** 이 브라우저가 지갑 서명(ed25519)을 검사할 수 없음(crypto.subtle에 Ed25519가 없음 등). 서명이 틀렸다는 뜻이 아님 */
export class SigCheckUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('이 브라우저에서 지갑 서명을 검사할 수 없음', { cause });
    this.name = 'SigCheckUnavailableError';
  }
}

/**
 * 요청 지갑이 encKeyMessage(spki)에 한 ed25519 서명인가. 꼴이 틀린 값(주소가 아님, 서명 64바이트가 아님)은 거짓.
 * 꼴은 맞는데 이 브라우저가 검사 자체를 못 하면 SigCheckUnavailableError(거짓으로 바꾸지 않음: "서명이 맞지 않음"과 다른 일)
 */
export async function verifyEncKeySig(requester: Address, spki: Uint8Array, sig: Uint8Array): Promise<boolean> {
  if (sig.length !== 64 || !isAddress(requester)) return false;
  try {
    const key = await getPublicKeyFromAddress(requester);
    return await verifySignature(key, sig as SignatureBytes, encKeyMessage(spki));
  } catch (e) {
    throw new SigCheckUnavailableError(e);
  }
}

/** 열쇠 사본을 내려받게 하는 함수(화면은 saveFile). 끝나야(돌아와야) 보관함 */
export type KeyBackup = (b: { bytes: Uint8Array; fileName: string }) => Promise<void>;

/**
 * 이 브라우저에 그 지갑의 열쇠가 없을 때만: ① 만들고 ② 사본을 내려받게 하고(끝날 때까지 기다림) ③ 꺼낼 수 없게 보관(14.3절 첫 줄 ①~③).
 * 이미 있으면 그 열쇠를 그대로 돌려줌(새로 만들지 않고 사본도 받게 하지 않음, P4-16). 사본 바이트는 다 쓴 뒤 0으로 지움
 */
export async function ensureStoredEncKey(wallet: Address, store: KeyStore, backup: KeyBackup): Promise<{ stored: StoredEncKey; created: boolean }> {
  const have = await store.get(wallet);
  if (have) return { stored: have, created: false };
  const pair = await createEncKeyPair();
  const copy = await exportKeyBackup(pair, wallet);
  try {
    await backup(copy);
  } finally {
    copy.bytes.fill(0);
  }
  return { stored: await storeEncKeyPair(pair, wallet, store), created: true };
}

/**
 * "원본을 전달함으로 받기"(14.3절 첫 줄): 열쇠가 없으면 만들고 사본을 받게 한 뒤 보관(ensureStoredEncKey), 공개키(spki)의 encKeyMessage에 지갑 서명(④).
 * 서명이 그 글에 대한 이 지갑의 서명인지 여기서 다시 확인함(지갑이 글을 바꿔 서명하면 보유자가 올릴 수 없게 되므로 보내기 전에 멈춤).
 * 이 브라우저가 검사할 수 없으면 SigCheckUnavailableError(보내지 않음)
 */
export async function ensureEncKey(wallet: WalletPort, store: KeyStore, backup: KeyBackup): Promise<{ spki: Uint8Array; sig: Uint8Array }> {
  const { stored } = await ensureStoredEncKey(wallet.address, store, backup);
  const spki = stored.publicSpki;
  let sig: Uint8Array;
  try {
    sig = await wallet.signMessage(encKeyMessage(spki));
  } catch (e) {
    throw new EncKeySignFailedError(e);
  }
  if (!(await verifyEncKeySig(wallet.address, spki, sig))) throw new EncKeySignFailedError();
  return { spki, sig };
}

/** 이 길이의 묶음을 잠그면 한도를 넘는가(P4-19, 서버는 > HANDOFF_MAX_BYTES를 거절) */
export const handoffTooLarge = (bundleLength: number): boolean => encryptedSize(bundleLength) > HANDOFF_MAX_BYTES;

/** 꾸러미(2판)의 건 전체 수와 요청의 자산이 아닌 건의 수(14.4절 SCR-06 ②, P4-23). 못 읽는 꾸러미(1판 포함)는 BundleError 그대로 */
export function otherAssetCount(bundle: Uint8Array, asset: string): { total: number; other: number } {
  const entries = parseBundleV2(bundle).manifest.entries;
  return { total: entries.length, other: entries.filter((e) => e.asset !== asset).length };
}

/**
 * 보유자가 올리기 전에(14.3절 둘째 줄): ① 서명 검사 → 크기 검사(P4-19) → ② 잠그기 → ③ 요청자 공개키로 파일 열쇠 감싸기.
 * ①이나 크기에서 멈추면 잠그지 않음(검사할 수 없으면 SigCheckUnavailableError). 파일 열쇠는 감싼 뒤 0으로 지움
 */
export async function sealForRequest(row: ContactRequestRow, bundle: Uint8Array): Promise<{ blob: Uint8Array; wrappedKey: Uint8Array }> {
  const spki = row.encPubkey ? fromBase64(row.encPubkey) : null;
  const sig = row.encPubkeySig ? fromBase64(row.encPubkeySig) : null;
  if (!spki || !sig || !(await verifyEncKeySig(requesterSigner(row) as Address, spki, sig))) throw new EncKeySigError();
  if (handoffTooLarge(bundle.length)) throw new HandoffTooLargeError();
  const { blob, fileKey } = await encryptBundle(bundle);
  try {
    return { blob, wrappedKey: await wrapKey(fileKey, spki) };
  } finally {
    fileKey.fill(0);
  }
}

/** receiveHandoff가 부르는 서버 함수(시험에서 가짜로 바꿈) */
export type HandoffClient = Pick<RelayClient, 'downloadHandoff' | 'markReceived'>;

/**
 * 열람자가 받을 때(14.3절 셋째 줄): 열쇠 확인 → ① API-05 → ② unwrapKey → ③ decryptBundle → ④ parseBundleV2(2판 꾸러미)가 되면 그때만 API-11.
 * 열쇠가 없으면 NoEncKeyError(내려받지 않음). 풀리지 않으면 DecryptError·BlobFormatError, 묶음이 아니면 BundleError이고 모두 받았음을 알리지 않음(Review Focus 1)
 */
export async function receiveHandoff(p: { client: HandoffClient; store: KeyStore; wallet: Address; row: ContactRequestRow }): Promise<{ bundle: Uint8Array }> {
  const key = await p.store.get(p.wallet);
  if (!key) throw new NoEncKeyError();
  const { blob, wrappedKey } = await p.client.downloadHandoff(p.row.id);
  const fileKey = await unwrapKey(wrappedKey, key.privateKey);
  let bundle: Uint8Array;
  try {
    bundle = await decryptBundle(blob, fileKey);
  } finally {
    fileKey.fill(0);
  }
  parseBundleV2(bundle);
  await p.client.markReceived(p.row.id);
  return { bundle };
}

/** 화면의 전달 상태 넷과 올리지 않음(data-state 값) */
export type HandoffView = 'none' | 'uploaded' | 'received' | 'expired';

/**
 * 전달 상태(14.4절 SCR-06 목록). 서버가 uploaded라고 해도 서버가 정한 기한(expiresAt) <= now면 기한 지남(지우기는 한 시간마다라 늦을 수 있음).
 * now는 기기 시계가 아니라 기록 저장소 시계(P3 화면 규칙). 모르면(null) 서버의 상태대로
 */
export function handoffView(h: HandoffInfo | null, now: number | null): HandoffView {
  if (!h) return 'none';
  if (h.state === 'uploaded' && now !== null && h.expiresAt <= now) return 'expired';
  return h.state;
}

export function handoffStateText(h: HandoffInfo | null, now: number | null = null): string {
  return COPY.handoff.state[handoffView(h, now)];
}

/** 받은 묶음을 내려받을 이름: 묶음 이름 꼴(5번 3.7절)에 올린 시각(서버 값). 기기 시계를 쓰지 않음 */
export function handoffFileName(row: ContactRequestRow): string {
  return bundleFileName(row.asset, row.handoff?.uploadedAt ?? row.decidedAt ?? row.createdAt);
}
