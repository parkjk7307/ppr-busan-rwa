/**
 * 화면 설정(계획의 공통 규칙 "환경").
 * - 주소표: 빌드 때 next.config.ts가 ADDRESSES_FILE(기본 addresses.localnet.json)을 읽어 NEXT_PUBLIC_ADDRESSES_JSON으로 넣음.
 * - NEXT_PUBLIC_RPC_URL(기본 http://127.0.0.1:8899, 개발망 주소표면 꼭 있어야 함: resolveRpcUrl, CR-5), NEXT_PUBLIC_RELAY_URL(기본 http://127.0.0.1:8787).
 * - 시험용 지갑은 NEXT_PUBLIC_TEST_WALLET=1이고 주소표의 cluster가 localnet일 때만 켜짐(P3-02).
 * Next는 `process.env.NEXT_PUBLIC_…`를 글자 그대로 적은 곳만 빌드 때 값으로 바꾸므로, 아래 WEB_CONFIG에서 하나씩 적는다.
 */
import { DEFAULT_RPC_URL, parseAddresses, resolveRpcUrl, type WebAddresses } from './addresses';

export { DEFAULT_RPC_URL, parseAddresses, resolveRpcUrl, type WebAddresses };

/** 시험용 지갑은 NEXT_PUBLIC_TEST_WALLET=1이고 주소표의 cluster가 localnet일 때만 켜짐(P3-02). 개발망 빌드에서는 켜지지 않음 */
export function testWalletEnabled(env: { NEXT_PUBLIC_TEST_WALLET?: string }, cluster: WebAddresses['cluster']): boolean {
  return env.NEXT_PUBLIC_TEST_WALLET === '1' && cluster === 'localnet';
}

/** demoLogin: 로그인 화면의 데모용 간단 로그인 단추(live-demo 브랜치에만, D-LIVE-8). NEXT_PUBLIC_DEMO_LOGIN=1일 때만 */
export type WebConfig = { addresses: WebAddresses; rpcUrl: string; relayUrl: string; testWallet: boolean; demoLogin: boolean };

export const DEFAULT_RELAY_URL = 'http://127.0.0.1:8787';

export function loadWebConfig(env: { addressesJson?: string; rpcUrl?: string; relayUrl?: string; testWallet?: string; demoLogin?: string }): WebConfig {
  if (!env.addressesJson) throw new Error('NEXT_PUBLIC_ADDRESSES_JSON이 없음(next.config.ts가 빌드 때 주소표를 넣어야 함)');
  const addresses = parseAddresses(JSON.parse(env.addressesJson));
  return {
    addresses,
    rpcUrl: resolveRpcUrl(addresses.cluster, env.rpcUrl),
    relayUrl: env.relayUrl || DEFAULT_RELAY_URL,
    testWallet: testWalletEnabled({ NEXT_PUBLIC_TEST_WALLET: env.testWallet }, addresses.cluster),
    demoLogin: env.demoLogin === '1',
  };
}

export const WEB_CONFIG: WebConfig = loadWebConfig({
  addressesJson: process.env.NEXT_PUBLIC_ADDRESSES_JSON,
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  relayUrl: process.env.NEXT_PUBLIC_RELAY_URL,
  testWallet: process.env.NEXT_PUBLIC_TEST_WALLET,
  demoLogin: process.env.NEXT_PUBLIC_DEMO_LOGIN,
});
