// 7-1번 탭 3.1절. 글자 상수, 크기, 제한
export const REC_PREFIX = "ppr:rec:v1"; // 10바이트 (5번 탭 3.1절)
export const ASSET_PREFIX = "ppr:asset:v1"; // 12바이트 (5번 탭 3.2절)
export const RECORD_DATA_SIZE = 71; // 5번 탭 1.2절 자료
export const MAX_ITEMS = 4; // 5번 탭 1.2절 자산
export const MAX_VERSIONS = 4; // 5번 탭 1.2절 자산
/** 원본이 없을 때의 원본 해시: 0으로 채운 32바이트 (5번 탭 1.2절 자료 5번 칸 "원본 해시") */
export const EMPTY_HASH: Uint8Array = new Uint8Array(32);

/**
 * W0에서 정해지는 값 (CLAUDE.md 7절). 값을 한곳에 모아 두고, W0 결과가 나오면 여기만 고친다.
 * 아래는 7-1번 탭 5.5절의 예상값이며 W0 5번 확인 전이다.
 */
export const RECORD_ACCOUNT = {
  size: 244,
  offsets: {
    discriminator: 0,
    nonce: 1,
    credential: 33,
    schema: 65,
    dataLength: 97,
    data: 101,
    signer: 172,
    expiry: 204,
    tokenAccount: 212,
  },
} as const;

/** 만료 값 (S-02). W0 6번에서 0이 받아들여지면 0을 쓴다. 2100-01-01 00:00:00 UTC */
export const FAR_EXPIRY = 4102444800;
