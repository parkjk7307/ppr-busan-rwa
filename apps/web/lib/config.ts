// 화면의 설정값을 한곳에 모음 (CLAUDE.md 7절 "값을 코드 여러 곳에 흩어 적지 않습니다").
// 정적 파일로 내보내므로(REQ-N-05) 값은 빌드할 때의 NEXT_PUBLIC_* 환경 변수로 정해진다.
import type { Address } from "@solana/kit";
import { DEPLOYED_REGISTRY_PROGRAM_ID } from "@ppr/core";

/** 개발망에 올린 등록부 프로그램 주소 (DECISIONS.md "개발망에 올린 것"). 시험용 체인도 같은 열쇠로 올려 주소가 같다. 값은 core 한곳에 둠 */
const DEFAULT_PROGRAM_ID = DEPLOYED_REGISTRY_PROGRAM_ID;
/** 스크립트와 같은 기본값: 개발망 (DECISIONS.md D-28) */
const DEFAULT_RPC_URL = "https://api.devnet.solana.com";

export const RPC_URL: string = process.env.NEXT_PUBLIC_RPC_URL || DEFAULT_RPC_URL;
export const PROGRAM_ID = (process.env.NEXT_PUBLIC_REGISTRY_PROGRAM_ID || DEFAULT_PROGRAM_ID) as Address;
/** 중계 서버 주소. 비어 있으면 화면과 같은 출처의 /api (next dev는 next.config.mjs의 넘기기로 중계 서버에 닿음) */
export const RELAY_URL: string = (process.env.NEXT_PUBLIC_RELAY_URL || "").replace(/\/$/, "");

export const isLocalRpc = (url: string) => /\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/.test(url);
export const LOCAL = isLocalRpc(RPC_URL);

/** 지갑에 알리는 체인 이름 (wallet-standard). 시험용 체인은 localnet */
export const WALLET_CHAIN: `solana:${string}` = LOCAL ? "solana:localnet" : "solana:devnet";

/** 체인 탐색기 주소 (4번 탭 3.4절 "옆의 단추로 체인 탐색기를 엶") */
function explorerQuery(): string {
  if (LOCAL) return `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  if (/devnet/.test(RPC_URL)) return "?cluster=devnet";
  return `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
}
export const explorerTx = (signature: string) => `https://explorer.solana.com/tx/${signature}${explorerQuery()}`;
export const explorerAddress = (address: string) => `https://explorer.solana.com/address/${address}${explorerQuery()}`;
