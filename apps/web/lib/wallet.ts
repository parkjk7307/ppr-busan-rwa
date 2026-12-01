// 7-1번 탭 9.2절 lib/wallet.ts: 지갑 연결과 역할 정하기.
// 역할: 지갑이 config.admin이면 운영자, 발급 권한의 서명자 목록에 있으면 보유자 (4번 탭 3.1절). 한 지갑이 여러 역할일 수 있다.
// 지갑은 두 가지다: wallet-standard 지갑(@wallet-standard/react, @solana/react)과 시험에서만 쓰는 시험용 지갑(lib/testWallet.ts).
// 어느 쪽이든 아래 WalletApi 하나로 다룬다. 거래는 "보낼 바이트 그대로" 지갑에 서명을 받는다(서버가 내용을 바꿀 수 없게, 5번 탭 2.3절).
import type { Address } from "@solana/kit";
import { getAuthorizedSigners, getConfig } from "./chain";

export interface WalletApi {
  address: Address;
  kind: "standard" | "test";
  /** 지갑 이름 (화면 표시용) */
  name: string;
  /** 거래 바이트(wire)에 이 지갑의 서명만 더해 돌려줌. 다른 서명 자리는 비워 둔 채로 둔다 (7-1번 탭 5.3절 8번) */
  signTransaction(wire: Uint8Array): Promise<Uint8Array>;
  /** 글에 서명 (서버 본인 확인, 7-1번 탭 8.2절) */
  signMessage(message: Uint8Array): Promise<Uint8Array>;
}

export interface Roles {
  admin: boolean;
  holder: boolean;
}

/** 체인에서 역할을 읽음 (4번 탭 3.1절) */
export async function detectRoles(address: string): Promise<Roles> {
  const [config, signers] = await Promise.all([getConfig(), getAuthorizedSigners()]);
  return { admin: config.admin === address, holder: signers.includes(address) };
}
