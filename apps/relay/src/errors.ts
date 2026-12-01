// 오류 응답 (5번 탭 2.1절): {"code": "...", "message": "..."}. 체인이 거부한 경우 체인의 오류 내용을 그대로 담음.
// 7-1번 탭 2.1절의 파일 목록에 없는 파일이다. 모든 주소가 같은 오류 형식을 쓰게 하려고 둠 (보고서 참고).

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** 응답에 덧붙일 칸 (예: CHAIN_REJECTED의 logs, NOT_CONFIRMED의 signature) */
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** 글자 수: 한글·이모지를 한 글자로 셈 (UTF-16 단위가 아니라 코드 포인트) */
export const charCount = (s: string) => [...s].length;

/** base64 글자인지 (Buffer.from은 틀린 글자를 조용히 건너뛰므로 먼저 확인) */
export function decodeBase64(s: unknown): Uint8Array | null {
  if (typeof s !== "string" || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  return new Uint8Array(Buffer.from(s, "base64"));
}
