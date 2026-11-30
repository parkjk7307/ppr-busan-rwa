// 7-1번 탭 3.2절, 5번 탭 3.1절
import { REC_PREFIX } from "./constants";
import { concat, sha256 } from "./hash";

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

/** SHA-256( REC_PREFIX ‖ asset 32 ‖ item 1 ‖ version 1 ‖ period 4 ‖ correction 1 ‖ signer 32 ), 입력 81바이트 */
export function recordNonce(
  asset: Uint8Array, item: number, version: number, period: number, correction: number, signer: Uint8Array,
): Uint8Array {
  if (asset.length !== 32 || signer.length !== 32) throw new Error("주소는 32바이트여야 함");
  const input = concat(
    new TextEncoder().encode(REC_PREFIX), asset, Uint8Array.of(item), Uint8Array.of(version),
    u32le(period), Uint8Array.of(correction), signer,
  );
  if (input.length !== 81) throw new Error("고유 번호 입력은 81바이트여야 함");
  return sha256(input);
}
