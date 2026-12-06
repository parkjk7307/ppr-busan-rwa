/**
 * 보유자 문서 올리기의 계산과 보내기(2판 M1, 설계서 5.2·6.3·6.4절, ADR-0006 문서 모델).
 * - "기록 있음"(B2) = SAS 소유이고 자료가 비어 있지 않을 때만(@ppr/core recordExists). 남이 돈만 보낸 주소(시스템 소유)는 "없음".
 *   정정 대상 고르기(nextCorrection)도 같은 규칙.
 * - 다음 순번 = 문서 카운터 ["doc", asset, doc_type]의 next_seq(등록부 소유가 아니면 0). 보내기 직전에 읽고, 그사이 같은 문서가 먼저
 *   올라가면 중계 서버가 ALREADY_RECORDED(시뮬레이션 전, 수수료 없음) 또는 체인이 6016 → 화면은 순번을 다시 읽고 새로 서명(순번 경쟁).
 * - 원본 파일과 증빙 꾸러미는 브라우저 밖으로 나가지 않는다. 체인으로 가는 것은 거래 안의 지문(32바이트)과 고유 번호뿐이다.
 *   중계 서버로는 거래와 "어느 기간 문서인가요"(YYYY·YYYY-MM)만 감.
 * - 같은 파일(캔버스 Fail ③): 이 기기에서 올린 파일의 지문(sha256(파일), 소금 없음)만 이 기기의 저장 칸에 둠(UploadedFiles). 서버로 보내지 않음.
 * - 계산식(소금, 지문, 고유 번호, 꾸러미)은 @ppr/core의 함수만 쓴다. 기록 주소는 record-address.ts 한 곳.
 */
import type { Address } from '@solana/kit';
import {
  ATTESTATION_OFFSETS_V2, MAX_CORRECTION, RECORD_DATA_LEN_V2, buildBundleV2, bundleFileName, decodeRecordDataV2, docHash, newSalt,
  recordExists as coreRecordExists, sha256, toHex,
} from '@ppr/core';
import {
  CONFIG_V2_DISCRIMINATOR, DOC_COUNTER_SIZE, REGISTRY_PROGRAM_ADDRESS, docCounterPda, getConfigV2Decoder, getConfigV2Size, getDocCounterDecoder,
  getDocCounterDiscriminatorBytes,
} from '@ppr/registry-client';
import { ApiError, type RelayClient } from './api';
import { COPY } from './copy';
import { failureOf, type FailureKind } from './upload-view';
import { readRaw, type ReadRpc } from './chain';
import type { WebAddresses } from './config';
import { recordAddressV2, recordNonceOfV2 } from './record-address';
import { buildAndSendViaRelay, buildRecordTxV2, type OnStage, type TxCtx } from './tx';
import type { WalletPort } from './wallet';

/** 서버 규칙(B3): 한 기록의 정정은 3건까지(apps/relay limits.ts MAX_CORRECTIONS_PER_RECORD와 같은 값) */
export const MAX_CORRECTIONS = 3;
export { MAX_CORRECTION };

/** "기록 있음"(B2): SAS 소유이고 자료가 비어 있지 않음 */
export function recordExists(a: { owner: string; data: Uint8Array } | null | undefined): boolean {
  return !!a && coreRecordExists({ owner: a.owner, dataLength: a.data.length });
}

/** getMultipleAccounts의 최소 모양 */
export type MultiRpc = {
  getMultipleAccounts(addresses: Address[], cfg: { commitment: 'confirmed'; encoding: 'base64' }): {
    send(): Promise<{ value: readonly ({ owner: string; data: readonly [string, string] } | null)[] }>;
  };
};

const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** 여러 주소의 "기록 있음"(B2)을 한 번에(100개씩) 읽음 */
export async function readExists(rpc: MultiRpc, addrs: Address[]): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const chunk = addrs.slice(i, i + 100);
    const { value } = await rpc.getMultipleAccounts(chunk, { commitment: 'confirmed', encoding: 'base64' }).send();
    out.push(...chunk.map((_, j) => {
      const v = value[j];
      return !!v && recordExists({ owner: v.owner, data: fromB64(v.data[0]) });
    }));
  }
  return out;
}

const DOC_COUNTER_DISC = getDocCounterDiscriminatorBytes();

/** 문서 카운터의 다음 순번. 카운터가 없거나 등록부 소유가 아니면(남이 돈만 보낸 주소 포함) 0 */
export async function nextSeq(rpc: ReadRpc, asset: Address, docType: number, program: Address = REGISTRY_PROGRAM_ADDRESS): Promise<number> {
  const raw = await readRaw(rpc, await docCounterPda(asset, docType, program));
  if (!raw || raw.owner !== program || raw.bytes.length !== DOC_COUNTER_SIZE || !DOC_COUNTER_DISC.every((b, i) => raw.bytes[i] === b)) return 0;
  return getDocCounterDecoder().decode(raw.bytes).nextSeq;
}

/** 정정하려는 순번에 원본(정정 순번 0)이 없음(등록부 6015와 같은 뜻) */
export class NoOriginalError extends Error {
  constructor() {
    super('고칠 원본 기록이 없음');
    this.name = 'NoOriginalError';
  }
}

/** 이 기록은 이미 세 번 고쳐 올렸음(서버 규칙 B3) */
export class CorrectionLimitError extends Error {
  constructor() {
    super(`정정은 한 기록에 ${MAX_CORRECTIONS}건까지`);
    this.name = 'CorrectionLimitError';
  }
}

/**
 * 다음 정정 순번: 원본과 정정 1~3의 기록 주소(원본의 양식)를 읽어 "기록 있음"(B2)이 아닌 첫 순번. previous = 그 앞 순번의 주소.
 * 원본이 없으면 NoOriginalError, 1~3이 모두 있으면 CorrectionLimitError. 누를 때마다 새로 읽음(목록이 낡았을 수 있음)
 */
export async function nextCorrection(
  rpc: MultiRpc, a: Pick<WebAddresses, 'credential'>, p: { asset: Address; holder: Address; docType: number; seq: number; schema: Address },
): Promise<{ correction: number; previous: Address }> {
  const addrs = await Promise.all(Array.from({ length: MAX_CORRECTIONS + 1 }, (_, c) => recordAddressV2(a, { ...p, correction: c })));
  const has = await readExists(rpc, addrs);
  if (!has[0]) throw new NoOriginalError();
  for (let c = 1; c <= MAX_CORRECTIONS; c++) if (!has[c]) return { correction: c, previous: addrs[c - 1]! };
  throw new CorrectionLimitError();
}

export type PreparedUpload = { salt: Uint8Array; docHash: Uint8Array; nonce: Uint8Array; bundle: Uint8Array; fileName: string };

/**
 * 원본 파일로 소금 → 지문(docHash) → 고유 번호(recordNonceV2) → 한 건짜리 2판 증빙 꾸러미. salt를 넘기면 그 소금(파일을 고를 때 한 번 만듦).
 * now는 꾸러미 파일 이름의 시각(한국 시각으로 적힘)
 */
export function prepareUpload(p: {
  asset: Address; holder: Address; docType: number; seq: number; correction?: number; file: { name: string; bytes: Uint8Array }; now: number;
  salt?: Uint8Array; period?: string;
}): PreparedUpload {
  const salt = p.salt ?? newSalt();
  const hash = docHash(salt, p.file.bytes);
  const correction = p.correction ?? 0;
  const nonce = recordNonceOfV2({ ...p, correction });
  const bundle = buildBundleV2([{
    meta: {
      asset: p.asset, docType: p.docType, seq: p.seq, correction, signer: p.holder, nonce: toHex(nonce), salt: toHex(salt),
      fileName: p.file.name, fileSize: p.file.bytes.length, docHash: toHex(hash), period: p.period ?? '',
    },
    bytes: p.file.bytes,
  }]);
  return { salt, docHash: hash, nonce, bundle, fileName: bundleFileName(p.asset, p.now) };
}

/**
 * 서명하고 보내기: create_record 거래를 새로 만들어(새 블록해시) 보유자가 서명해 중계 서버로 보냄. 기간 표시를 함께 보냄(없으면 빼고).
 * 다시 누르면 새 거래(PF-14). 같은 순번이면 같은 기록 주소라 두 번 올라가지 않음
 */
export async function submitUpload(
  ctx: TxCtx, client: Pick<RelayClient, 'relay'>, wallet: WalletPort,
  p: { asset: Address; docType: number; seq: number; docHash: Uint8Array; correction?: number; reason?: 0 | 1 | 2 | 3; schema?: Address; period?: string },
  onStage: OnStage,
): Promise<{ signature: string; attestation: Address }> {
  const relay = { relay: (tx: Parameters<RelayClient['relay']>[0]) => client.relay(tx, p.period ? { period: p.period } : undefined) };
  const { signature, built } = await buildAndSendViaRelay(relay, wallet, () => buildRecordTxV2(ctx, {
    holder: wallet.address, asset: p.asset, docType: p.docType, seq: p.seq, docHash: p.docHash,
    correction: p.correction, reason: p.reason, schema: p.schema,
  }), onStage);
  return { signature, attestation: built.attestation };
}

/**
 * 새 원본이 쓸 양식(최종 검토 Minor 4): 보내기 직전 체인 설정(["config2"]).schema를 읽음. 관리 열쇠가 양식을 바꾼 뒤(set_schema)에도
 * 웹을 다시 빌드하지 않고 새 양식으로 올림(옛 양식이면 등록부가 6010으로 거부). 읽지 못하거나 등록부의 설정 계정이 아니면 주소표의 schema
 */
export async function readCurrentSchema(rpc: ReadRpc, a: Pick<WebAddresses, 'program' | 'config' | 'schema'>): Promise<Address> {
  try {
    const raw = await readRaw(rpc, a.config);
    if (!raw || raw.owner !== a.program || raw.bytes.length !== getConfigV2Size() || !CONFIG_V2_DISCRIMINATOR.every((b, i) => raw.bytes[i] === b)) return a.schema;
    return getConfigV2Decoder().decode(raw.bytes).schema;
  } catch {
    return a.schema;
  }
}

/**
 * 보내기 실패 뒤 정말 안 올라갔는지 확인(최종 검토 I-2). 중계 서버가 이미 보낸 뒤 연결이 끊기거나(ServerUnreachable)
 * 확정을 기다리다 NOT_CONFIRMED를 주면, 거래는 체인에 올라갔을 수 있다. 같은 순번으로 다시 보내면 ALREADY_RECORDED가 오는데
 * 그것을 순번 경쟁으로 보면 화면이 순번 + 1로 같은 파일을 한 번 더 올리게 함(보증금·수수료 두 번).
 * - ALREADY_RECORDED·6016: 그 기록 주소를 한 번 읽어 지문이 내 것이면 올라감(landed), 다르면 순번 경쟁(seqRace).
 * - 연결 끊김·처리 시간 지남·NOT_CONFIRMED: 그 기록 주소를 tries번(사이에 sleep) 다시 읽어 내 지문이면 landed, 남의 지문이면 seqRace,
 *   끝내 없으면 다시 보내기(sendFailed: 같은 순번이라 같은 기록 주소, 두 번 남지 않음).
 * - 그 밖(서명 취소, 한도 등)은 읽지 않고 failureOf 그대로.
 * 기록 주소는 거래를 만들 때와 같은 규칙(원본은 주소표의 양식 addresses.schema, 정정은 원본의 양식 p.schema)
 */
export async function settleSendError(
  e: unknown,
  o: {
    rpc: ReadRpc; addresses: Pick<WebAddresses, 'credential' | 'schema'>;
    p: { asset: Address; holder: Address; docType: number; seq: number; correction?: number; schema?: Address };
    docHash: Uint8Array; tries?: number; sleep?: (ms: number) => Promise<void>; waitMs?: number;
  },
): Promise<{ kind: 'landed'; record: Address; createdAt: number | null } | { kind: FailureKind; text: string }> {
  const f = failureOf(e);
  const notConfirmed = e instanceof ApiError && e.code === 'NOT_CONFIRMED';
  if (f.kind !== 'seqRace' && f.kind !== 'sendFailed' && !notConfirmed) return f;
  const correction = o.p.correction ?? 0;
  const schema = correction > 0 ? o.p.schema ?? o.addresses.schema : o.addresses.schema;
  const record = await recordAddressV2(o.addresses, { ...o.p, correction, schema });
  const want = toHex(o.docHash);
  const look = async (): Promise<'mine' | 'other' | 'none'> => {
    try {
      const raw = await readRaw(o.rpc, record);
      const start = ATTESTATION_OFFSETS_V2.data;
      if (!raw || !recordExists({ owner: raw.owner, data: raw.bytes }) || raw.bytes.length < start + RECORD_DATA_LEN_V2) return 'none';
      return toHex(decodeRecordDataV2(raw.bytes.slice(start, start + RECORD_DATA_LEN_V2)).docHash) === want ? 'mine' : 'other';
    } catch {
      return 'none'; // 읽지 못함: 없는 것과 같이(다시 보내도 같은 주소라 두 번 남지 않음)
    }
  };
  const landed = async () => ({ kind: 'landed' as const, record, createdAt: await readRecordCreatedAt(o.rpc, record) });
  if (f.kind === 'seqRace') return (await look()) === 'mine' ? landed() : f;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const tries = o.tries ?? 4;
  for (let i = 0; i < tries; i++) {
    const s = await look();
    if (s === 'mine') return landed();
    if (s === 'other') return { kind: 'seqRace', text: COPY.holder.failRaceText };
    if (i < tries - 1) await sleep(o.waitMs ?? 2000);
  }
  return { kind: 'sendFailed', text: COPY.holder.failSendText };
}

/** 확정된 기록의 남은 시각(체인 시계, 자료의 created_at). 기록이 아니거나 읽지 못하면 null */
export async function readRecordCreatedAt(rpc: ReadRpc, attestation: Address): Promise<number | null> {
  try {
    const raw = await readRaw(rpc, attestation);
    const start = ATTESTATION_OFFSETS_V2.data;
    if (!raw || !recordExists({ owner: raw.owner, data: raw.bytes }) || raw.bytes.length < start + RECORD_DATA_LEN_V2) return null;
    return decodeRecordDataV2(raw.bytes.slice(start, start + RECORD_DATA_LEN_V2)).createdAt;
  } catch {
    return null;
  }
}

// ── 같은 파일(이 기기에서 올린 파일) ─────────────────────────────────────────

export type UploadedFile = { record: Address; asset: Address; docType: number; createdAt: number; docHash: string };
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

function defaultStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * 이 기기에서 이 보유자가 올린 파일: sha256(파일) 16진수 → 그 기록. 파일 이름·내용은 두지 않음.
 * 저장 칸(localStorage)이 막혀 있으면 이 화면을 연 동안만 기억(메모리).
 */
export class UploadedFiles {
  private readonly key: string;
  private memory: Record<string, UploadedFile> = {};

  constructor(holder: Address, private readonly store: Store | null = defaultStore()) {
    this.key = `ppr:uploaded-files:v2:${holder}`;
  }

  private read(): Record<string, UploadedFile> {
    try {
      const raw = this.store?.getItem(this.key);
      return raw ? { ...(JSON.parse(raw) as Record<string, UploadedFile>), ...this.memory } : { ...this.memory };
    } catch {
      return { ...this.memory };
    }
  }

  static fingerprint(bytes: Uint8Array): string {
    return toHex(sha256(bytes));
  }

  async find(bytes: Uint8Array): Promise<UploadedFile | null> {
    return this.read()[UploadedFiles.fingerprint(bytes)] ?? null;
  }

  async add(bytes: Uint8Array, rec: UploadedFile): Promise<void> {
    const fp = UploadedFiles.fingerprint(bytes);
    this.memory[fp] = rec;
    try {
      this.store?.setItem(this.key, JSON.stringify({ ...this.read(), [fp]: rec }));
    } catch {
      // 저장이 막힘: 메모리에만
    }
  }
}

/** 브라우저에서 바이트를 파일로 내려받게 함(서버로 보내지 않음). 화면에서만 부름 */
export function saveFile(bytes: Uint8Array, fileName: string, type = 'application/zip'): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
