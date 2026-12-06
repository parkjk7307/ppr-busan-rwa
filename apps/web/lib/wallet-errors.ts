/**
 * 지갑 오류(잎 모듈). 다른 lib 파일을 가져오지 않는다: tx.ts·errors.ts가 wallet.ts(화면 설정 WEB_CONFIG를 읽음)를 끌어오지 않게
 * 여기 두고 wallet.ts가 다시 내보낸다(P4 Task 3 리뷰). 그래서 Node 시험(e2e 도우미)도 tx.ts를 가져올 수 있다.
 */

/** 지갑이 서명을 거절했거나 서명하지 못함(아무것도 보내지 않음) */
export class WalletRejectedError extends Error {
  constructor(cause?: unknown) {
    super('지갑이 서명하지 않음', { cause });
    this.name = 'WalletRejectedError';
  }
}

/** 지갑이 돌려준 거래가 보낸 것과 다름(메시지가 바뀜, 서명 자리가 바뀜, 다른 서명이 채워짐, 보유자 서명이 없음). Review Focus 1 */
export class WalletChangedTxError extends Error {
  constructor(why: string) {
    super(`지갑이 거래를 바꿔 돌려줌: ${why}`);
    this.name = 'WalletChangedTxError';
  }
}

/** 쓸 수 있는 지갑(wallet-standard, solana:signTransaction)이 없음 */
export class WalletNotFoundError extends Error {
  constructor() {
    super('solana:signTransaction을 가진 지갑이 없음');
    this.name = 'WalletNotFoundError';
  }
}
