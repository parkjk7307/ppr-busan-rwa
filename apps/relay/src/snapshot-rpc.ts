/**
 * 통째로 읽어 두고 그 안에서 찾는 읽기(live-demo 브랜치, DECISIONS D-LIVE-35, 사용자 결정 2026-12-09: 공개 개발망 RPC로 바꿈).
 *
 * 판정기(@ppr/judge loadAndJudge)는 자산 하나에 걸러 읽기 넷과 계정 읽기 여럿을 부른다. 자산이 31건이면 목록을 한 번
 * 새로 읽는 데 370번쯤이고, 공개 개발망 RPC는 접속지마다 10초에 100번까지만 받는다. 그래서 판정기에 넘기는 rpc를 이것으로 감싼다:
 * - 등록부 프로그램의 계정 전체를 한 번 읽어 둔다(작음: 자산·보유자·순번·이음·설정). 등록부 걸러 읽기와 등록부 계정 읽기는 그 안에서 답한다.
 * - SAS 기록은 "자산 주소" 조건만 빼고(발급 권한 조건까지는 체인에 보냄) 한 번 읽어 두고, 자산마다 그 안에서 걸러 답한다.
 * - 그 밖의 계정 읽기(체인 시계, 발급 권한, 프로그램 자료)는 주소마다 한 번만 읽는다. 체인 시각 읽기는 슬롯마다 한 번.
 * - 읽어 둔 것은 ttlSec(10초) 동안 쓴다. invalidate()를 부르면 바로 버린다(중계 서버가 거래를 확정한 직후).
 * - 다시 읽었는데 앞서보다 적게 오면 앞서 읽은 것을 그대로 쓴다: 등록부에 계정을 닫는 명령이 없고 기록도 지워지지 않음(D-LIVE-34와 같은 까닭).
 *
 * 달라지는 것: 판정기가 보내는 하한 슬롯(minContextSlot)은 쓰지 않는다. 한 번에 읽은 것이라 서로는 맞지만, 10초까지 옛 상태일 수 있다
 * (자산 조회 임시 저장 10초와 같은 정도). 판정 규칙은 건드리지 않는다(판정기는 그대로, 읽는 길만 바꿈).
 */
import { getBase58Encoder, type Address } from '@solana/kit';
import { ATTESTATION_OFFSETS_V2, SAS_PROGRAM_ADDRESS } from '@ppr/core';
import type { JudgeRpcV2 } from '@ppr/judge';
import type { Clock } from './clock';

type Wire = { owner: Address; data: readonly [string, string] } & Record<string, unknown>;
type Row = { pubkey: Address; account: Wire };
type Filter = { dataSize?: bigint | number; memcmp?: { offset: bigint | number; bytes: string; encoding?: string } };
type Slice = { offset: number; length: number };
type Entry = { pubkey: Address; account: Wire; bytes: Uint8Array };
type Snap = { at: number; slot: bigint; rows: Entry[]; byAddress: Map<string, Entry> };

export const SNAPSHOT_TTL_SEC = 10;

const decode = (w: Wire): Uint8Array => new Uint8Array(Buffer.from(w.data[0], 'base64'));
const sliced = (e: Entry, s: Slice | undefined): Wire =>
  (s ? { ...e.account, data: [Buffer.from(e.bytes.subarray(s.offset, s.offset + s.length)).toString('base64'), 'base64'] as const } : e.account);
const matches = (bytes: Uint8Array, filters: Filter[]): boolean => filters.every((f) => {
  if (f.dataSize !== undefined) return BigInt(bytes.length) === BigInt(f.dataSize);
  if (!f.memcmp) return true;
  const want = getBase58Encoder().encode(f.memcmp.bytes);
  const at = Number(f.memcmp.offset);
  if (at + want.length > bytes.length) return false;
  for (let i = 0; i < want.length; i++) if (bytes[at + i] !== want[i]) return false;
  return true;
});
const isAssetFilter = (f: Filter) => f.memcmp !== undefined && Number(f.memcmp.offset) === ATTESTATION_OFFSETS_V2.data;
const keyOf = (filters: Filter[]) => JSON.stringify(filters, (_k, v) => (typeof v === 'bigint' ? Number(v) : v));

export type SnapshotRpc = JudgeRpcV2 & { invalidate(): void };

export function snapshotRpc(
  rpc: JudgeRpcV2,
  o: { program: () => Promise<Address>; clock: Clock; ttlSec?: number; log?: (m: string) => void },
): SnapshotRpc {
  const ttl = o.ttlSec ?? SNAPSHOT_TTL_SEC;
  const log = o.log ?? (() => {});
  const snaps = new Map<string, Snap>();
  const loading = new Map<string, Promise<Snap>>();
  const accounts = new Map<string, { at: number; answer: Promise<{ context: { slot: bigint }; value: Wire | null }> }>();
  const times = new Map<string, Promise<bigint | number | null>>();
  let epoch = 0;

  /** 걸러 읽기 한 묶음을 읽어 둠(같은 묶음을 읽는 중이면 그것을 기다림) */
  const snapshot = (key: string, program: Address, filters: Filter[]): Promise<Snap> => {
    const now = o.clock.now();
    const have = snaps.get(key);
    if (have && now - have.at < ttl) return Promise.resolve(have);
    const pending = loading.get(key);
    if (pending) return pending;
    const started = epoch;
    const job = (async () => {
      const res = await rpc.getProgramAccounts(program, { commitment: 'confirmed', encoding: 'base64', withContext: true, ...(filters.length ? { filters } : {}) }).send() as unknown;
      // withContext를 모르는 rpc(시험의 가짜)는 배열을 그대로 줌
      const value = (Array.isArray(res) ? res : (res as { value: Row[] }).value) as Row[];
      const slot = Array.isArray(res) ? (have?.slot ?? 0n) : (res as { context: { slot: bigint } }).context.slot;
      const rows: Entry[] = value.map((x) => ({ pubkey: x.pubkey, account: x.account, bytes: decode(x.account) }));
      // 계정은 없어지지 않으므로 앞서보다 적게 오면 잘못 읽은 것으로 보고 앞서 읽은 것을 씀
      if (have && rows.length < have.rows.length) {
        log(`[snapshot] ${key === 'registry' ? '등록부' : '기록'} 읽기가 ${rows.length}건만 옴. 앞서 읽은 ${have.rows.length}건을 그대로 씀`);
        const kept = { ...have, at: now };
        if (started === epoch) snaps.set(key, kept);
        return kept;
      }
      const snap: Snap = { at: now, slot, rows, byAddress: new Map(rows.map((e) => [e.pubkey as string, e])) };
      // 읽는 동안 invalidate가 있었으면 저장하지 않음(그 뒤의 물음은 새로 읽음)
      if (started === epoch) snaps.set(key, snap);
      return snap;
    })().finally(() => { if (loading.get(key) === job) loading.delete(key); });
    loading.set(key, job);
    return job;
  };
  const registry = async () => snapshot('registry', await o.program(), []);

  return {
    getProgramAccounts: (program: Address, config: unknown) => ({
      send: async () => {
        const cfg = (config ?? {}) as { filters?: Filter[]; dataSlice?: Slice };
        const filters = cfg.filters ?? [];
        let snap: Snap;
        if (program === await o.program()) snap = await registry();
        else if (program === SAS_PROGRAM_ADDRESS && filters.some(isAssetFilter)) {
          const base = filters.filter((f) => !isAssetFilter(f));
          snap = await snapshot(`sas:${keyOf(base)}`, program, base);
        } else return rpc.getProgramAccounts(program, config).send();
        return snap.rows.filter((e) => matches(e.bytes, filters)).map((e) => ({ pubkey: e.pubkey, account: sliced(e, cfg.dataSlice) }));
      },
    }),
    getAccountInfo: (address: Address, config) => ({
      send: async () => {
        const reg = await registry();
        const hit = reg.byAddress.get(address);
        if (hit) return { context: { slot: reg.slot }, value: sliced(hit, config.dataSlice) };
        // 등록부 것이 아닌 계정(또는 없는 주소): 주소·잘라 읽기마다 한 번만. 하한 슬롯은 보내지 않음
        const key = `${address}:${config.dataSlice ? `${config.dataSlice.offset}+${config.dataSlice.length}` : ''}`;
        const now = o.clock.now();
        const have = accounts.get(key);
        if (have && now - have.at < ttl) return have.answer;
        const { minContextSlot: _drop, ...rest } = config;
        const answer = rpc.getAccountInfo(address, rest).send() as Promise<{ context: { slot: bigint }; value: Wire | null }>;
        const entry = { at: now, answer };
        accounts.set(key, entry);
        answer.catch(() => { if (accounts.get(key) === entry) accounts.delete(key); });
        return answer;
      },
    }),
    getBlockTime: (slot: bigint) => ({
      send: () => {
        const key = String(slot);
        const have = times.get(key);
        if (have) return have;
        const answer = rpc.getBlockTime(slot).send();
        times.set(key, answer);
        answer.catch(() => { if (times.get(key) === answer) times.delete(key); });
        return answer;
      },
    }),
    invalidate: () => {
      epoch++;
      // 앞서 읽은 건수는 남겨 둠(다음 읽기가 적게 오면 그것을 다시 씀): 시각만 지난 것으로
      for (const [k, s] of snaps) snaps.set(k, { ...s, at: -Infinity });
      accounts.clear();
    },
  } as SnapshotRpc;
}
