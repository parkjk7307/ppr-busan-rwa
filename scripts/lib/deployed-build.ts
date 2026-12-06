/**
 * 배포 빌드 확인: 개발망의 등록부 프로그램 코드가 지금 target/deploy/registry.so와 같은지 본다.
 * 다르면(재배포 전의 옛 빌드) 기록을 쓰지 않도록 멈춘다. loader-v3: 프로그램 계정(4바이트 구분 + 32바이트 programdata 주소)
 * → programdata 계정(45바이트 머리 뒤가 코드, 뒤에 0이 남을 수 있음).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddressDecoder, getBase64Encoder, type Address } from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS } from '@ppr/registry-client';
import { COMMITMENT } from './env';

export const PROGRAM_DATA_HEADER = 45;
export const BUILD_MISMATCH_MESSAGE = '개발망의 등록부 프로그램이 지금 빌드와 다름 — 다시 배포 전에는 기록을 쓰지 않음';
export const LOCAL_SO = fileURLToPath(new URL('../../target/deploy/registry.so', import.meta.url));

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** 순수 비교: programdata 계정 자료(머리 45바이트 포함)의 코드가 로컬 .so와 같고 그 뒤는 모두 0인가 */
export function deployedMatches(programData: Uint8Array, localSo: Uint8Array): { ok: boolean; reason?: string } {
  const code = programData.subarray(PROGRAM_DATA_HEADER);
  if (code.length < localSo.length) return { ok: false, reason: `배포된 코드(${code.length}바이트)가 로컬 빌드(${localSo.length}바이트)보다 짧음` };
  if (code.subarray(localSo.length).some((x) => x !== 0)) return { ok: false, reason: '배포된 코드 뒤에 0이 아닌 바이트가 남아 있음(더 큰 옛 빌드의 찌꺼기일 수 있음)' };
  const a = sha256(code.subarray(0, localSo.length));
  const b = sha256(localSo);
  return a === b ? { ok: true } : { ok: false, reason: `배포된 코드 sha256 ${a} ≠ 로컬 빌드 ${b}` };
}

type AcctRpc = { getAccountInfo: (a: Address, c: unknown) => { send: () => Promise<{ value: { data: unknown } | null }> } };
const bytesOf = (data: unknown): Uint8Array => new Uint8Array(getBase64Encoder().encode((data as [string, string])[0]));

/** 개발망 등을 읽어 로컬 .so와 견줌. 다르면 오류. 로컬 .so가 없어도 오류(빌드부터 할 것) */
export async function assertDeployedBuildMatches(ctx: { rpc: unknown }, program: Address = REGISTRY_PROGRAM_ADDRESS, soPath: string = LOCAL_SO): Promise<void> {
  const rpc = ctx.rpc as AcctRpc;
  let local: Uint8Array;
  try { local = new Uint8Array(readFileSync(soPath)); } catch { throw new Error(`${soPath}가 없음. 먼저 pnpm build:program을 돌릴 것`); }
  const prog = (await rpc.getAccountInfo(program, { commitment: COMMITMENT, encoding: 'base64' }).send()).value;
  if (!prog) throw new Error(`등록부 프로그램 계정이 없음(${program}). ${BUILD_MISMATCH_MESSAGE}`);
  const pd = getAddressDecoder().decode(bytesOf(prog.data).slice(4, 36));
  const pdAcct = (await rpc.getAccountInfo(pd, { commitment: COMMITMENT, encoding: 'base64' }).send()).value;
  if (!pdAcct) throw new Error(`프로그램 데이터 계정이 없음(${pd}). ${BUILD_MISMATCH_MESSAGE}`);
  const r = deployedMatches(bytesOf(pdAcct.data), local);
  if (!r.ok) throw new Error(`${BUILD_MISMATCH_MESSAGE}. ${r.reason}`);
}
