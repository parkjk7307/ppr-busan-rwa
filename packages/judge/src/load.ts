// 7-1번 탭 2.1절 load.ts: 체인에서 자산, 서명자 정보, 기록, 블록 시각 읽기 (7-1번 탭 5.5절, 5번 탭 1.4절).
// 판정기(judgeAsset)는 체인을 읽지 않고, 읽는 일은 여기서만 한다 (7-1번 탭 6.4절).
// 브라우저의 "다시 계산"도 이 파일을 쓰므로 Node 전용 기능(Buffer 등)을 쓰지 않는다.
import {
  getAddressDecoder, getAddressEncoder, getBase58Decoder, getBase58Encoder, getBase64Encoder,
  type Address, type Base58EncodedBytes, type Rpc, type Signature, type SolanaRpcApi,
} from "@solana/kit";
import {
  CLOSE_ATTESTATION_DISCRIMINATOR, CLOSE_TOKENIZED_ATTESTATION_DISCRIMINATOR, CREATE_ATTESTATION_DISCRIMINATOR,
  CREATE_TOKENIZED_ATTESTATION_DISCRIMINATOR, SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveAttestationPda,
} from "sas-lib";
import {
  ASSET_ID_HASH_OFFSET, ASSET_SIZE, RECORD_ACCOUNT, RECORD_DATA_SIZE, assetPda, configPda, decodeAsset, decodeConfig,
  decodeIssuer, decodeRecordData, issuerPda, recordNonce, type ConfigAccount,
} from "@ppr/core";
import { closedProbes } from "./closed";
import type { DuplicateRow, IssuerInfo, JudgeAsset, JudgeInput, RecordEvent, RecordHistory, RecordRow } from "./types";

export type JudgeRpc = Rpc<SolanaRpcApi>;

const addrDec = getAddressDecoder();
const addrEnc = getAddressEncoder();
const b58 = getBase58Decoder(); // 바이트 → base58 글자
const b58bytes = getBase58Encoder(); // base58 글자 → 바이트
const b64bytes = getBase64Encoder(); // base64 글자 → 바이트
const COMMITMENT = "confirmed" as const;
/** 쓰지 않는 양식 자리의 값 (설정 계정의 0으로 채운 32바이트) */
const EMPTY_ADDRESS = "11111111111111111111111111111111";
/** 한 번에 보내는 조회 수 (접속점의 요청 제한을 넘지 않게) */
const PARALLEL = 8;

async function pool<T, R>(xs: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, xs.length) }, async () => {
    while (next < xs.length) { const i = next++; out[i] = await f(xs[i]); }
  }));
  return out;
}

async function accountBytes(rpc: JudgeRpc, a: Address): Promise<Uint8Array | null> {
  const r = await rpc.getAccountInfo(a, { encoding: "base64", commitment: COMMITMENT }).send();
  return r.value ? Uint8Array.from(b64bytes.encode(r.value.data[0])) : null;
}

/** 계산 시점: 지금 블록 번호와 그 블록의 시각 (5.5절, 0번 탭 ⑫) */
export async function readClock(rpc: JudgeRpc): Promise<{ slot: number; now: number }> {
  const slot = await rpc.getSlot({ commitment: COMMITMENT }).send();
  const t = await rpc.getBlockTime(slot).send();
  if (t === null) throw new Error(`블록 ${slot}의 시각을 읽지 못함`);
  return { slot: Number(slot), now: Number(t) };
}

/** 설정 계정: 주소를 계산해 읽고 4.1절의 순서로 해석 */
export async function loadConfig(rpc: JudgeRpc, programId: Address): Promise<ConfigAccount> {
  const b = await accountBytes(rpc, await configPda(programId));
  if (!b) throw new Error("설정 계정이 없음 (setup:chain 전)");
  return decodeConfig(b);
}

/** 자산 계정. 주소가 assetPda(보유자, 식별값 해시)와 맞는지도 확인 */
export async function loadAsset(rpc: JudgeRpc, programId: Address, asset: Address): Promise<JudgeAsset> {
  const b = await accountBytes(rpc, asset);
  if (!b) throw new Error(`자산 계정이 없음: ${asset}`);
  const a = decodeAsset(b);
  if ((await assetPda(programId, a.holder, a.idHash)) !== asset) throw new Error(`등록부의 자산 주소가 아님: ${asset}`);
  return { address: asset, holder: a.holder, assetType: a.assetType, idHash: a.idHash, registeredAt: a.registeredAt, versions: a.versions };
}

/** 기록 계정 한 개를 5.5절의 칸 자리(W0 5번에서 확인, constants.ts RECORD_ACCOUNT)로 해석. createdAt은 따로 채움 */
export function decodeRecordAccount(address: Address, raw: Uint8Array, config: ConfigAccount): Omit<RecordRow, "createdAt"> {
  const o = RECORD_ACCOUNT.offsets;
  const len = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(o.dataLength, true);
  if (len !== RECORD_DATA_SIZE) throw new Error(`기록 ${address}의 자료 길이가 ${RECORD_DATA_SIZE}가 아님: ${len}`);
  const d = decodeRecordData(raw.slice(o.data, o.data + RECORD_DATA_SIZE));
  const schema = addrDec.decode(raw.slice(o.schema, o.schema + 32));
  const idx = config.schemas.indexOf(schema);
  return {
    address,
    signer: addrDec.decode(raw.slice(o.signer, o.signer + 32)),
    schema,
    item: idx >= 0 && schema !== EMPTY_ADDRESS ? idx + 1 : 0, // 항목 코드 n의 양식이 n번째 자리 (5번 탭 1.2절 설정)
    version: d.version,
    period: d.period,
    correction: d.correction,
    docHash: d.docHash,
    reason: d.reason,
  };
}

/** 한 자산의 기록 전부: 증명 규격의 계정을 두 조건(발급 권한 칸, 자료의 첫 32바이트)으로 걸러 읽음 */
export async function loadRecordAccounts(rpc: JudgeRpc, config: ConfigAccount, asset: Address): Promise<Omit<RecordRow, "createdAt">[]> {
  const o = RECORD_ACCOUNT.offsets;
  const res = await rpc.getProgramAccounts(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, {
    commitment: COMMITMENT,
    encoding: "base64",
    filters: [
      { memcmp: { offset: BigInt(o.credential), bytes: config.credential as string as Base58EncodedBytes, encoding: "base58" } },
      { memcmp: { offset: BigInt(o.data), bytes: asset as string as Base58EncodedBytes, encoding: "base58" } },
    ],
  }).send();
  return res.map((r) => decodeRecordAccount(r.pubkey, Uint8Array.from(b64bytes.encode(r.account.data[0])), config));
}

type ParsedIx = { programId?: Address; accounts?: readonly Address[]; data?: string };

/** 거래 하나에서 그 기록 주소에 대한 증명 규격의 만들기·닫기 명령을 찾음 (안쪽 명령 포함, 명령 순서대로) */
function eventsInTransaction(tx: unknown, address: Address, signature: string, at: number): RecordEvent[] {
  const t = tx as {
    transaction: { message: { instructions: readonly ParsedIx[] } };
    meta: { innerInstructions?: readonly { index: number; instructions: readonly ParsedIx[] }[] | null } | null;
  };
  const top = t.transaction.message.instructions;
  const inner = t.meta?.innerInstructions ?? [];
  const ordered: ParsedIx[] = [];
  top.forEach((ix, i) => { ordered.push(ix); for (const g of inner) if (g.index === i) ordered.push(...g.instructions); });
  const out: RecordEvent[] = [];
  for (const ix of ordered) {
    if (ix.programId !== SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS || !ix.accounts || !ix.data) continue;
    const d = b58bytes.encode(ix.data)[0];
    // 만들기: 기록 계정이 다섯째(4번) 자리. 닫기: 넷째(3번) 자리 (sas-lib의 명령 형식)
    if ((d === CREATE_ATTESTATION_DISCRIMINATOR || d === CREATE_TOKENIZED_ATTESTATION_DISCRIMINATOR) && ix.accounts[4] === address)
      out.push({ kind: "create", at, signature });
    if ((d === CLOSE_ATTESTATION_DISCRIMINATOR || d === CLOSE_TOKENIZED_ATTESTATION_DISCRIMINATOR) && ix.accounts[3] === address)
      out.push({ kind: "close", at, signature });
  }
  return out;
}

/**
 * 기록 주소 하나의 거래 이력 (7-1번 탭 6.5절, D-11).
 * 성공한 거래만 본다(같은 고유 번호로 다시 만들다 실패한 거래도 그 주소의 거래 목록에 남기 때문).
 * 지금 계정이 있고 성공한 거래가 하나뿐이면 그것이 만들기 거래다. 그 밖에는 거래를 열어 명령을 확인한다:
 * 주소만 넣은 거래(누구나 보낼 수 있음)를 만들기·닫기로 잘못 세지 않기 위해서다.
 */
export async function loadRecordEvents(rpc: JudgeRpc, address: Address, exists: boolean): Promise<RecordEvent[]> {
  const sigs: { signature: Signature; blockTime: bigint | null; err: unknown }[] = [];
  let before: Signature | undefined;
  for (;;) {
    const page = await rpc.getSignaturesForAddress(address, { commitment: COMMITMENT, limit: 1000, ...(before ? { before } : {}) }).send();
    sigs.push(...page.map((s) => ({ signature: s.signature, blockTime: s.blockTime === null ? null : BigInt(s.blockTime), err: s.err })));
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  const ok = sigs.filter((s) => s.err === null).reverse(); // 오래된 것부터
  const timeOf = (s: (typeof ok)[number]) => {
    if (s.blockTime === null) throw new Error(`거래 ${s.signature}의 블록 시각이 없음`);
    return Number(s.blockTime);
  };
  if (exists && ok.length === 1) return [{ kind: "create", at: timeOf(ok[0]), signature: ok[0].signature }];
  const per = await pool(ok, async (s) => {
    const tx = await rpc.getTransaction(s.signature, { commitment: COMMITMENT, encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }).send();
    if (!tx) throw new Error(`거래 ${s.signature}를 읽지 못함`);
    return eventsInTransaction(tx, address, s.signature, timeOf(s));
  });
  return per.flat();
}

/** 서명자 정보: 주소를 계산해 한 번에 읽음. 없는 서명자는 빠짐 */
export async function loadIssuers(rpc: JudgeRpc, programId: Address, signers: Address[]): Promise<Map<string, IssuerInfo>> {
  const uniq = [...new Set(signers)];
  const pdas = await Promise.all(uniq.map((s) => issuerPda(programId, s)));
  const map = new Map<string, IssuerInfo>();
  for (let i = 0; i < pdas.length; i += 100) {
    const res = await rpc.getMultipleAccounts(pdas.slice(i, i + 100), { encoding: "base64", commitment: COMMITMENT }).send();
    res.value.forEach((acc, j) => {
      if (!acc) return;
      const d = decodeIssuer(Uint8Array.from(b64bytes.encode(acc.data[0])));
      map.set(uniq[i + j], { revokedAt: d.revokedAt, revokeReason: d.revokeReason });
    });
  }
  return map;
}

/** JDG-04: 등록부 프로그램의 계정 가운데 크기 226, 자리 41부터 32바이트가 그 식별값 해시인 것. 자기 자신도 들어 있음 */
export async function loadDuplicates(rpc: JudgeRpc, programId: Address, idHash: Uint8Array): Promise<DuplicateRow[]> {
  const res = await rpc.getProgramAccounts(programId, {
    commitment: COMMITMENT,
    encoding: "base64",
    filters: [
      { dataSize: BigInt(ASSET_SIZE) },
      { memcmp: { offset: BigInt(ASSET_ID_HASH_OFFSET), bytes: b58.decode(idHash) as Base58EncodedBytes, encoding: "base58" } },
    ],
  }).send();
  return res.map((r) => ({ asset: r.pubkey, registeredAt: decodeAsset(Uint8Array.from(b64bytes.encode(r.account.data[0]))).registeredAt }));
}

export interface LoadOptions {
  programId: Address;
  asset: Address;
  /** 설정 계정을 이미 읽었으면 넘김. 없으면 읽음 */
  config?: ConfigAccount;
  /**
   * 기록이 없는 끝난 주기마다(그리고 원래 기록이 빠지고 정정만 남은 주기의 빠진 순번마다) 기록 주소를 계산해 이력을 조회할지
   * (7-1번 탭 6.5절, closed.ts closedProbes). 기본 true.
   * 주기마다 조회가 하나씩 들어 느리므로 목록 화면은 false로 부를 수 있다. false여도 지금 있는 기록의 "닫고 다시 올림"은 찾는다.
   */
  closed?: boolean;
}

/** 판정기의 입력(7-1번 탭 6.1절)을 체인에서 모음 */
export async function loadJudgeInput(rpc: JudgeRpc, opts: LoadOptions): Promise<JudgeInput> {
  // 계산 시점을 먼저 읽음. 그 뒤에 올라온 기록은 판정기가 createdAt으로 뺌
  const { slot, now } = await readClock(rpc);
  const config = opts.config ?? (await loadConfig(rpc, opts.programId));
  const asset = await loadAsset(rpc, opts.programId, opts.asset);

  // 기록과 기록이 올라간 시각
  const accounts = await loadRecordAccounts(rpc, config, opts.asset);
  const history: RecordHistory[] = [];
  const records: RecordRow[] = await pool(accounts, async (r) => {
    const events = await loadRecordEvents(rpc, r.address as Address, true);
    history.push({ address: r.address, signer: r.signer, item: r.item, version: r.version, period: r.period, correction: r.correction, events });
    // 지금 계정을 만든 거래(마지막 만들기)의 블록 시각. 닫은 적이 없으면 가장 오래된 거래의 블록 시각과 같음 (5.5절)
    const creates = events.filter((e) => e.kind === "create");
    if (!creates.length) throw new Error(`기록 ${r.address}의 만들기 거래를 찾지 못함`);
    return { ...r, createdAt: creates[creates.length - 1].at };
  });

  const issuers = await loadIssuers(rpc, opts.programId, [asset.holder as Address, ...records.map((r) => r.signer as Address)]);
  const duplicates = await loadDuplicates(rpc, opts.programId, asset.idHash);

  // 7-1번 탭 6.5절: 유효한 기록이 없는 끝난 주기마다, 그리고 남은 정정보다 작은 순번마다 보유자의 기록 주소를 계산해 이력을 읽음 (D-11)
  if (opts.closed !== false) {
    const assetBytes = Uint8Array.from(addrEnc.encode(opts.asset));
    const holderBytes = Uint8Array.from(addrEnc.encode(asset.holder as Address));
    const probes = closedProbes({ asset, records, now }).filter((p) => {
      const s = config.schemas[p.item - 1];
      return s !== undefined && s !== EMPTY_ADDRESS;
    });
    const probed = await pool(probes, async (p) => {
      const nonce = recordNonce(assetBytes, p.item, p.version, p.period, p.correction, holderBytes);
      const [address] = await deriveAttestationPda({ credential: config.credential, schema: config.schemas[p.item - 1], nonce: addrDec.decode(nonce) });
      const events = await loadRecordEvents(rpc, address, false);
      return { address, signer: p.signer, item: p.item, version: p.version, period: p.period, correction: p.correction, events };
    });
    history.push(...probed.filter((h) => h.events.length > 0));
  }

  return { asset, records, issuers, duplicates, history, now, slot };
}
