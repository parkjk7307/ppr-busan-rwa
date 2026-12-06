import type { ReadonlyUint8Array } from '@solana/kit';
import { SCHEMA_FIELD_NAMES, SCHEMA_LAYOUT } from '@ppr/core';

/** 양식 계정의 fieldNames 칸: (길이 4바이트 LE + 글자)의 반복 */
export function decodeFieldNames(bytes: ReadonlyUint8Array): string[] {
  const out: string[] = [];
  const dv = new DataView(Uint8Array.from(bytes).buffer);
  let i = 0;
  while (i < bytes.length) {
    if (i + 4 > bytes.length) throw new Error('fieldNames 칸이 잘못됨');
    const n = dv.getUint32(i, true);
    i += 4;
    if (i + n > bytes.length) throw new Error('fieldNames 칸이 잘못됨');
    out.push(new TextDecoder().decode(Uint8Array.from(Uint8Array.from(bytes.slice(i, i + n)))));
    i += n;
  }
  return out;
}

/** 다시 쓰는(또는 방금 만든) 발급 권한과 양식이 기대와 같은지. 어긋난 이유 목록(비어 있으면 같음) */
export function verifyExisting(
  cred: { authority: string },
  schema: { layout: ReadonlyUint8Array; fieldNames: ReadonlyUint8Array; isPaused: boolean },
  adminAddress: string,
): string[] {
  const problems: string[] = [];
  if (cred.authority !== adminAddress) problems.push(`발급 권한의 authority가 admin이 아님(${cred.authority})`);
  const layout = Array.from(schema.layout);
  if (layout.join(',') !== SCHEMA_LAYOUT.join(',')) problems.push(`layout 다름 [${layout.join(',')}]`);
  let names: string[] = [];
  try {
    names = decodeFieldNames(schema.fieldNames);
  } catch (e) {
    problems.push((e as Error).message);
  }
  if (names.join(',') !== SCHEMA_FIELD_NAMES.join(',')) problems.push(`fieldNames 다름 [${names.join(',')}]`);
  if (schema.isPaused) problems.push('양식이 멈춤(isPaused=true)');
  return problems;
}
