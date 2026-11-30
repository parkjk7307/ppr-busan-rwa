// 7-1번 탭 3.2절. 칸 구성은 5번 탭 1.2절 자료(6칸, 71바이트)를 따름.
// 7-1번 탭 3.2절의 "32‖1‖4‖1‖1‖32‖1"(72바이트)은 뺀 요약값 칸의 흔적이라 5번 탭을 따름 (DECISIONS.md D-06)
import { RECORD_DATA_SIZE } from "./constants";

export interface RecordData {
  asset: Uint8Array; // 32
  version: number; // u8
  period: number; // u32 LE
  correction: number; // u8
  docHash: Uint8Array; // 32
  reason: number; // u8
}

export function encodeRecordData(d: RecordData): Uint8Array {
  if (d.asset.length !== 32 || d.docHash.length !== 32) throw new Error("자산 주소와 원본 해시는 32바이트여야 함");
  const b = new Uint8Array(RECORD_DATA_SIZE);
  const v = new DataView(b.buffer);
  b.set(d.asset, 0);
  v.setUint8(32, d.version);
  v.setUint32(33, d.period, true);
  v.setUint8(37, d.correction);
  b.set(d.docHash, 38);
  v.setUint8(70, d.reason);
  return b;
}

export function decodeRecordData(bytes: Uint8Array): RecordData {
  if (bytes.length !== RECORD_DATA_SIZE) throw new Error(`자료 길이가 ${RECORD_DATA_SIZE}가 아님: ${bytes.length}`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    asset: bytes.slice(0, 32),
    version: v.getUint8(32),
    period: v.getUint32(33, true),
    correction: v.getUint8(37),
    docHash: bytes.slice(38, 70),
    reason: v.getUint8(70),
  };
}
