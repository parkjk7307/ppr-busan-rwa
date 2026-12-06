import { it, expect } from 'vitest';
import { currentCommitment, errorCodeOf, failureTextOf, followCommitment } from '../lib/records';

const item = (code: number, periodSec: number) => ({ code, periodSec });
const none = item(0, 0);
const asset = {
  versionCount: 2,
  versions: [
    { startsAt: 100n, endsAt: 0n, items: [item(1, 60), none, none, none] },
    { startsAt: 500n, endsAt: 0n, items: [item(1, 30), item(2, 45), none, none] },
    { startsAt: 0n, endsAt: 0n, items: [none, none, none, none] },
    { startsAt: 0n, endsAt: 0n, items: [none, none, none, none] },
  ],
};

it('currentCommitment: 현재 판(versions[versionCount-1])의 번호·시작·주기', () => {
  expect(currentCommitment(asset, 1)).toEqual({ version: 1, startsAt: 500, periodSec: 30 });
  expect(currentCommitment(asset, 2)).toEqual({ version: 1, startsAt: 500, periodSec: 45 });
});

it('currentCommitment: 현재 판에 없는 항목이면 오류', () => {
  expect(() => currentCommitment(asset, 3)).toThrow(/항목 3/);
  expect(() => currentCommitment({ ...asset, versionCount: 1 }, 2)).toThrow(/항목 2/);
});

it('currentCommitment: 판이 하나면 0번', () => {
  expect(currentCommitment({ ...asset, versionCount: 1 }, 1)).toEqual({ version: 0, startsAt: 100, periodSec: 60 });
});

it('errorCodeOf: 16진·JSON 두 모양에서 번호를 뽑고 없으면 undefined', () => {
  expect(errorCodeOf('Program failed: custom program error: 0x1777')).toBe(6007);
  expect(errorCodeOf('{"InstructionError":[0,{"Custom":3012}]}')).toBe(3012);
  expect(errorCodeOf('boom')).toBeUndefined();
});

it('failureTextOf: 메시지·context·cause를 모음', () => {
  const e = Object.assign(new Error('outer'), { context: { logs: ['a'], n: 5n }, cause: new Error('inner') });
  const t = failureTextOf(e);
  expect(t).toContain('outer');
  expect(t).toContain('"n":"5"');
  expect(t).toContain('inner');
});

it('followCommitment: 판이 그대로면 다음 주기 번호 그대로, 바뀌었으면 새 판의 방금 끝난 주기부터 다시 셈', async () => {
  const v0 = { version: 0, startsAt: 100, periodSec: 60 };
  const v1 = { version: 1, startsAt: 500, periodSec: 30 };
  const asked: number[] = [];
  const latest = async (a: typeof v0) => { asked.push(a.version); return 2; };
  expect(await followCommitment(v0, { ...v0 }, 7, latest)).toEqual({ a: v0, k: 7, changed: false });
  expect(asked).toEqual([]);
  expect(await followCommitment(v0, v1, 7, latest)).toEqual({ a: v1, k: 2, changed: true });
  expect(asked).toEqual([1]);
});

// ---- buildCreateRecordIx: ADR-0002·0003의 새 계정 둘 ----
import { generateKeyPairSigner, getAddressDecoder } from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS, recordTimePda } from '@ppr/registry-client/v1';
import { buildCreateRecordIx, recordAttestation } from '../lib/records';
import { payerNoop } from '../lib/send';

const a32 = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));

async function build(correction: number) {
  const holder = await generateKeyPairSigner();
  const addresses = { cluster: 'localnet', program: REGISTRY_PROGRAM_ADDRESS, attester: a32(1), credential: a32(2), schemas: [a32(3), a32(4), a32(5)], config: a32(6) } as never;
  const asset = a32(7);
  const payer = payerNoop({ feePayer: { address: a32(8) } } as never);
  const r = await buildCreateRecordIx({ holder, asset, addresses, payer, item: 1, version: 0, period: 2, docHash: new Uint8Array(32), correction, reason: correction ? 1 : 0 });
  return { r, holder, addresses, asset };
}

it('buildCreateRecordIx: 항상 시각 계정(11번 자리)을 넘기고, 원래 기록(0)은 앞 기록을 넘기지 않음(12번 자리는 프로그램 주소 자리 표시)', async () => {
  const { r } = await build(0);
  expect(r.ix.accounts![11].address).toBe(await recordTimePda(r.attestation));
  expect(r.ix.accounts![12].address).toBe(REGISTRY_PROGRAM_ADDRESS);
  expect(r.ix.accounts).toHaveLength(13);
});

it('buildCreateRecordIx: 정정 n은 순번 n−1의 기록 주소를 앞 기록으로 넘김', async () => {
  for (const n of [1, 2]) {
    const { r, holder, addresses, asset } = await build(n);
    const prev = await recordAttestation(addresses, asset, holder.address, 1, 2, 0, n - 1);
    expect(r.ix.accounts![12].address).toBe(prev);
    expect(prev).not.toBe(r.attestation);
    expect(r.ix.accounts![11].address).toBe(await recordTimePda(r.attestation));
  }
});
