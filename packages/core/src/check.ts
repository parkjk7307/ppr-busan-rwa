export function checkUint(name: string, v: number, max: number): void {
  if (!Number.isInteger(v) || v < 0 || v > max) {
    throw new RangeError(`${name}: 0..${max} 범위의 정수여야 합니다 (받은 값 ${v})`);
  }
}
export const checkU8 = (name: string, v: number) => checkUint(name, v, 255);
export const checkU16 = (name: string, v: number) => checkUint(name, v, 65535);
export const checkU32 = (name: string, v: number) => checkUint(name, v, 4294967295);
export function check32(name: string, b: Uint8Array): void {
  if (b.length !== 32) throw new RangeError(`${name}: 32바이트여야 합니다 (받은 길이 ${b.length})`);
}
export function checkPositiveInt(name: string, v: number): void {
  if (!Number.isSafeInteger(v) || v <= 0) {
    throw new RangeError(`${name}: 1 이상의 정수여야 합니다 (받은 값 ${v})`);
  }
}
/** i64 칸에 넣을 수 있는 정수(JS가 정확히 다루는 범위) */
export function checkSafeInt(name: string, v: number): void {
  if (!Number.isSafeInteger(v)) throw new RangeError(`${name}: 안전한 정수여야 합니다 (받은 값 ${v})`);
}
