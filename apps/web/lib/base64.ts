/**
 * base64(표준, 채움 있음) ↔ 바이트. 중계 서버가 쓰는 꼴(Node Buffer의 'base64')과 같다.
 * 다른 lib를 가져오지 않는 잎 모듈(api.ts와 handoff.ts가 같이 씀).
 */

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

/** 꼴이 틀리면 null(던지지 않음) */
export function fromBase64(s: string): Uint8Array | null {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s)) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
