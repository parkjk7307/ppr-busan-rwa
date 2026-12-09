/**
 * Solana 공개 장부와 맞춰 본 과정을 보여 주는 계산(live-demo 브랜치에만, DECISIONS D-LIVE-39, 사용자 요청 2026-12-09:
 * "솔라나에서 대조를 어떻게 하고 있는지 보여 주기", 멘토 피드백 "솔라나 기술을 쓰는 부분은 최대한 보여 달라").
 * - 대조 자체는 lib/bundle-verify.ts 그대로. 여기는 그 결과를 눈으로 따라갈 수 있게 하는 것뿐(판정 규칙 없음)
 * - 기록 계정을 Solana에서 다시 읽어(readProofAccount) 적힌 자료 그대로를 16진수 줄로 보이고, 지문이 적힌 자리를 찾아 표시함.
 *   Solana Explorer에서 같은 계정을 열면 똑같은 글자가 보임
 * - 받은 꾸러미 화면의 "모의 꾸러미로 해 보기"(데모 모드): 시연 자산의 모의 꾸러미(public/samples/bundles/<자산 주소>.zip)를 가져옴.
 *   모두 "[모의 자료]"로 시작하는 지어낸 파일이고 저장소에 공개돼 있음(deploy/live/bundles). 실제 원본은 서버에 두지 않음
 */
import { getBase64Encoder, type Address } from '@solana/kit';

/** hay 안에서 needle이 처음 나오는 자리. 없거나 needle이 비었으면 -1 */
export function findBytes(hay: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0 || needle.length > hay.length) return -1;
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export type HexCell = { hex: string; mark: boolean };
export type HexRow = { offset: number; cells: HexCell[] };

/** 자료를 perRow바이트씩 줄로. mark = [start, end) 자리(지문) */
export function hexRows(bytes: Uint8Array, mark: { start: number; end: number } | null, perRow = 16): HexRow[] {
  const rows: HexRow[] = [];
  for (let offset = 0; offset < bytes.length; offset += perRow) {
    rows.push({
      offset,
      cells: Array.from(bytes.subarray(offset, offset + perRow), (b, i) => ({
        hex: b.toString(16).padStart(2, '0'), mark: !!mark && offset + i >= mark.start && offset + i < mark.end,
      })),
    });
  }
  return rows;
}

/** 지문(16진수 64글자)을 size글자씩 묶음으로(읽기 쉽게, 글자는 그대로) */
export function hexGroups(hex: string, size = 8): string[] {
  const out: string[] = [];
  for (let i = 0; i < hex.length; i += size) out.push(hex.slice(i, i + size));
  return out;
}

/** 읽은 곳의 이름(주소의 host만: 길·물음에 든 열쇠는 보이지 않음). 주소가 아니면 빈 글 */
export function rpcHost(url: string): string {
  try { return new URL(url).host; } catch { return ''; }
}

export const sampleBundleUrl = (asset: string): string => `/samples/bundles/${asset}.zip`;

/** 그 자산의 모의 꾸러미. 없거나 가져오지 못하면 null */
export async function fetchSampleBundle(asset: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array | null> {
  try {
    const res = await fetchImpl(sampleBundleUrl(asset));
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

export type ProofRpc = {
  getAccountInfo(address: Address, cfg: { commitment: 'confirmed'; encoding: 'base64' }): {
    send(): Promise<{ context: { slot: bigint | number }; value: { owner: string; data: readonly [string, string] } | null }>;
  };
};
export type ProofAccount = { owner: string; bytes: Uint8Array; slot: number };

/** 기록 계정 하나를 Solana에서 다시 읽음(맡은 프로그램, 적힌 자료, 읽은 장부 위치). 없으면 null */
export async function readProofAccount(rpc: ProofRpc, address: Address): Promise<ProofAccount | null> {
  const { context, value } = await rpc.getAccountInfo(address, { commitment: 'confirmed', encoding: 'base64' }).send();
  if (!value) return null;
  return { owner: value.owner, bytes: new Uint8Array(getBase64Encoder().encode(value.data[0])), slot: Number(context.slot) };
}
