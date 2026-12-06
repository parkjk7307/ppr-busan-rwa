/**
 * 시험용 지갑(P3-02, PF-12, 7-3번 T-02). Playwright가 `window.__PPR_TEST_WALLET__`(64바이트 배열, solana-keygen 꼴)로 넣은 열쇠로 서명한다.
 * - NEXT_PUBLIC_TEST_WALLET=1이고 주소표의 cluster가 localnet일 때만 window의 열쇠를 읽는다. 그 밖에는 그 값을 보지도 않는다.
 * - 열쇠는 화면 묶음(빌드 결과)에 들어가지 않고, 기록(console)·저장(storage)하지 않는다. 읽은 바이트는 서명 열쇠(내보낼 수 없는 CryptoKey)를 만든 뒤 0으로 지운다.
 * - Phantom처럼 받은 거래에 제 서명만 채워 돌려준다(메시지는 그대로).
 */
import {
  createKeyPairFromBytes,
  getAddressDecoder,
  partiallySignTransaction,
  signBytes,
  type Address,
} from '@solana/kit';
import { testWalletEnabled, WEB_CONFIG } from './config';
import { connectPhantom, type WalletPort } from './wallet';
import { WalletRejectedError } from './wallet-errors';

const KEY_LENGTH = 64;

/** 64바이트 열쇠(비밀 32 ‖ 공개 32)로 만든 시험용 지갑. 받은 배열은 복사해 쓰고, 복사본은 열쇠를 만든 뒤 지움 */
export function testWalletFromBytes(secretKey: Uint8Array): WalletPort {
  if (secretKey.length !== KEY_LENGTH) throw new Error('시험용 지갑 열쇠는 64바이트여야 함');
  const copy = new Uint8Array(secretKey);
  const address = getAddressDecoder().decode(copy.subarray(32)) as Address;
  // 공개 32바이트가 비밀 32바이트와 짝이 아니면 createKeyPairFromBytes가 거부함 → 서명이 실패함
  const keyPair = createKeyPairFromBytes(copy).finally(() => copy.fill(0));
  return {
    kind: 'test',
    address,
    async signTransaction(tx) {
      return partiallySignTransaction([await keyPair], tx);
    },
    async signMessage(bytes) {
      return new Uint8Array(await signBytes((await keyPair).privateKey, bytes));
    },
  };
}

let cached: { bytesSeen: unknown; port: WalletPort } | null = null;

/**
 * 시험용 지갑 조건(P3-02)이 켜져 있고 window에 64바이트 열쇠가 있으면 그 지갑, 아니면 null.
 * 조건을 먼저 보고, 꺼져 있으면 window의 값을 읽지 않는다. 같은 배열이면 같은 지갑을 돌려준다(화면이 두 번 불러도 열쇠를 다시 만들지 않음).
 */
export function testWalletFromWindow(): WalletPort | null {
  // process.env.NEXT_PUBLIC_…는 빌드 때 글자 그대로 바뀜(lib/config.ts와 같음). 부를 때마다 읽어 시험에서 바꿀 수 있게 함
  if (!testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: process.env.NEXT_PUBLIC_TEST_WALLET }, WEB_CONFIG.addresses.cluster)) return null;
  const w = (globalThis as { window?: { __PPR_TEST_WALLET__?: unknown } }).window;
  const raw = w?.__PPR_TEST_WALLET__;
  if (!Array.isArray(raw) || raw.length !== KEY_LENGTH || !raw.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) return null;
  if (cached && cached.bytesSeen === raw) return cached.port;
  const bytes = Uint8Array.from(raw as number[]);
  const port = testWalletFromBytes(bytes);
  bytes.fill(0);
  cached = { bytesSeen: raw, port };
  return port;
}

/**
 * 시험용 서명 거절(2판 M1, e2e "M1 서명 취소"). 이메일 로그인의 브라우저 열쇠는 따로 뜨는 창이 없어 사람이 "취소"를 누를 수 없으므로,
 * 시험용 지갑 조건(NEXT_PUBLIC_TEST_WALLET=1 + localnet)일 때만 window.__PPR_TEST_SIGN_REJECT__(남은 횟수, 양의 정수)만큼
 * 거래 서명을 거절(WalletRejectedError)함. 조건이 꺼져 있으면 받은 열쇠를 그대로 돌려줌(window 값을 보지도 않음)
 */
export function withTestSignHook(port: WalletPort): WalletPort {
  if (!testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: process.env.NEXT_PUBLIC_TEST_WALLET }, WEB_CONFIG.addresses.cluster)) return port;
  return {
    kind: port.kind,
    address: port.address,
    signMessage: (bytes) => port.signMessage(bytes),
    async signTransaction(tx) {
      const w = (globalThis as { window?: { __PPR_TEST_SIGN_REJECT__?: unknown; __PPR_TEST_SIGN_DELAY_MS__?: unknown } }).window;
      const n = w?.__PPR_TEST_SIGN_REJECT__;
      if (w && typeof n === 'number' && Number.isInteger(n) && n > 0) {
        w.__PPR_TEST_SIGN_REJECT__ = n - 1;
        throw new WalletRejectedError();
      }
      // 서명 늦춤(2판 M3): 브라우저 열쇠·시험용 지갑은 바로 서명해 "서명을 기다려요"가 화면에 그려지기도 전에 지나감.
      // 사람이 지갑 창에서 허락하는 시간을 흉내 내 세 단계 표시를 e2e가 볼 수 있게 함(시험용 지갑 조건에서만)
      const delay = (w as { __PPR_TEST_SIGN_DELAY_MS__?: unknown } | undefined)?.__PPR_TEST_SIGN_DELAY_MS__;
      if (typeof delay === 'number' && Number.isInteger(delay) && delay > 0 && delay <= 10_000) await new Promise((r) => setTimeout(r, delay));
      return port.signTransaction(tx);
    },
  };
}

/**
 * "이미 지갑이 있어요"(2판 M3): 시험용 지갑 조건(NEXT_PUBLIC_TEST_WALLET=1 + localnet)이고 window에 열쇠가 있으면 그 시험용 지갑,
 * 아니면 Phantom 연결(connect, 기본 lib/wallet.ts connectPhantom). 위쪽 틀의 지갑 연결(WalletProvider)과 같은 고르기.
 * e2e가 seed 고객사(열쇠 파일로 등록한 계정)와 지갑으로 가입한 계정을 화면으로 다룰 수 있게 함. 운영 빌드에서는 늘 Phantom
 */
export async function connectOwnWallet(connect?: () => Promise<WalletPort>): Promise<WalletPort> {
  const test = testWalletFromWindow();
  if (test) return test;
  return (connect ?? connectPhantom)();
}
