// 7-1번 탭 3.1절. 글자 상수, 크기, 제한
export const REC_PREFIX = "ppr:rec:v1"; // 10바이트 (5번 탭 3.1절)
export const ASSET_PREFIX = "ppr:asset:v1"; // 12바이트 (5번 탭 3.2절)
export const RECORD_DATA_SIZE = 71; // 5번 탭 1.2절 자료
export const MAX_ITEMS = 4; // 5번 탭 1.2절 자산
export const MAX_VERSIONS = 4; // 5번 탭 1.2절 자산
/** 원본이 없을 때의 원본 해시: 0으로 채운 32바이트 (5번 탭 1.2절 자료 5번 칸 "원본 해시") */
export const EMPTY_HASH: Uint8Array = new Uint8Array(32);
/** 암호문 파일의 머리 글자 4바이트 (5번 탭 3.5절) */
export const CIPHER_MAGIC = "PPR1";
/** 이 저장소가 개발망에 올린 등록부 프로그램 주소 (addresses.devnet.json, programs/registry declare_id) */
export const DEPLOYED_REGISTRY_PROGRAM_ID = "6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku";

/**
 * W0에서 정해지는 값 (CLAUDE.md 7절). 값을 한곳에 모아 두고, W0 결과가 나오면 여기만 고친다.
 * 아래는 7-1번 탭 5.5절의 예상값이고, W0 5번에서 시험용 체인과 개발망 둘 다 이 값으로 확인했다 (W0-결과.md, 2026-12-01).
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

/** 기록에 쓰는 만료 값 (S-02, CLAUDE.md 7절). W0 6번에서 0(만료 없음)이 받아들여져 0을 쓴다. 바뀌면 여기만 고친다 */
export const RECORD_EXPIRY = 0;

/** 만료 값 (S-02). W0 6번에서 0이 받아들여져 기록에는 0을 쓴다. 0이 거부될 때를 위한 값으로만 남겨 둔다. 2100-01-01 00:00:00 UTC */
export const FAR_EXPIRY = 4102444800;
