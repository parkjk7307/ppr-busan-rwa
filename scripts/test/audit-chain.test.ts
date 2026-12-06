/**
 * pnpm audit:chain(TC-N-01 + 설계서 5.6절 투명성 단언, Task C3)을 가짜 rpc로 돌림(체인 없음).
 * 발급 권한의 권한자 ≠ 등록부 authority PDA이거나 서명자 ≠ [attester]면 종료 코드 1. 민감한 글을 찾아도 1. 깨끗하면 0.
 */
import { describe, expect, it } from 'vitest';
import { getAddressDecoder, getAddressEncoder, getBase58Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { SAS_PROGRAM_ADDRESS } from '@ppr/core';
import { REGISTRY_PROGRAM_ADDRESS, attesterPda, authorityPda, config2Pda, getConfigV2Encoder, programDataPda } from '@ppr/registry-client';
import { runAuditChain } from '../audit-chain';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const bytesOf = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const PROGRAM = REGISTRY_PROGRAM_ADDRESS;
const SAS = SAS_PROGRAM_ADDRESS as Address;
const CRED = addr(1);
type Acct = { address: Address; owner: Address; data: Uint8Array };

function credential(authority: Address, signers: Address[]): Acct {
  const b = new Uint8Array(1 + 32 + 4 + 3 + 4 + 32 * signers.length);
  const dv = new DataView(b.buffer);
  b.set(bytesOf(authority), 1);
  dv.setUint32(33, 3, true);
  b.set(new TextEncoder().encode('ppr'), 37);
  dv.setUint32(40, signers.length, true);
  signers.forEach((s, i) => b.set(bytesOf(s), 44 + 32 * i));
  return { address: CRED, owner: SAS, data: b };
}

async function fakeRpc(o: { signers?: Address[]; authority?: Address; planted?: string } = {}) {
  const attester = await attesterPda(PROGRAM);
  const pd = new Uint8Array(45);
  new DataView(pd.buffer).setUint32(0, 3, true);
  new DataView(pd.buffer).setBigUint64(4, 10n, true);
  pd[12] = 1;
  pd.set(bytesOf(addr(9)), 13);
  const config = new Uint8Array(getConfigV2Encoder().encode({ admin: addr(9), pendingAdmin: addr(0), credential: CRED, schema: addr(2) }));
  const all: Acct[] = [
    { address: await config2Pda(PROGRAM), owner: PROGRAM, data: config },
    credential(o.authority ?? (await authorityPda(PROGRAM)), o.signers ?? [attester]),
    { address: await programDataPda(PROGRAM), owner: 'BPFLoaderUpgradeab1e11111111111111111111111' as Address, data: pd },
  ];
  if (o.planted) {
    const data = new Uint8Array(81);
    data.set(new TextEncoder().encode(o.planted), 20);
    all.push({ address: addr(30), owner: PROGRAM, data });
  }
  const wire = (a: Acct) => ({ lamports: 1n, owner: a.owner, executable: false, space: BigInt(a.data.length), data: [getBase64Decoder().decode(a.data), 'base64'] as const });
  type F = { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } };
  return {
    getAccountInfo: (a: Address) => ({ send: async () => ({ context: { slot: 5n }, value: (() => { const x = all.find((y) => y.address === a); return x ? wire(x) : null; })() }) }),
    getProgramAccounts: (program: Address, cfg: { filters?: F[] }) => ({
      send: async () => all.filter((a) => a.owner === program && (cfg.filters ?? []).every((f) => {
        if (f.dataSize !== undefined) return BigInt(a.data.length) === f.dataSize;
        const want = new Uint8Array(getBase58Encoder().encode(f.memcmp!.bytes));
        return want.every((v, i) => a.data[Number(f.memcmp!.offset) + i] === v);
      })).map((a) => ({ pubkey: a.address, account: wire(a) })),
    }),
    getBlockTime: () => ({ send: async () => 1_700_000_000n }),
  };
}

const run = async (rpc: unknown, needles: string[] = ['모의 보유자 X']) => {
  const lines: string[] = [];
  const code = await runAuditChain({ rpc: rpc as never, program: PROGRAM, credential: CRED, needles, log: (m) => lines.push(m) });
  return { code, out: lines.join('\n') };
};

describe('audit:chain 투명성 단언(설계서 5.6절)', () => {
  it('발급 권한이 등록부 PDA 소유이고 서명자가 [attester]면 0, 권한자·서명자·업그레이드 권한자·마지막 배포 시각을 출력', async () => {
    const { code, out } = await run(await fakeRpc());
    expect(code, out).toBe(0);
    expect(out).toContain('발급 권한의 권한자');
    expect(out).toContain('업그레이드 권한자');
    expect(out).toContain(addr(9));
  });

  it('audit:chain이 signers 불일치에 종료 코드 1(가짜 RPC)', async () => {
    const { code, out } = await run(await fakeRpc({ signers: [await attesterPda(PROGRAM), addr(7)] }));
    expect(code).toBe(1);
    expect(out).toContain('서명자');
  });

  it('권한자가 등록부 authority PDA가 아니면(관리 열쇠 소유 등) 종료 코드 1', async () => {
    const { code } = await run(await fakeRpc({ authority: addr(9) }));
    expect(code).toBe(1);
  });

  it('주소표의 발급 권한이 체인 설정(config2)과 다르면 종료 코드 1', async () => {
    const lines: string[] = [];
    const code = await runAuditChain({ rpc: (await fakeRpc()) as never, program: PROGRAM, credential: addr(55), needles: [], log: (m) => lines.push(m) });
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('config2');
  });

  it('민감한 글을 찾으면 종료 코드 1(TC-N-01 그대로)', async () => {
    const { code, out } = await run(await fakeRpc({ planted: '모의 보유자 X' }));
    expect(code).toBe(1);
    expect(out).toContain('찾음');
  });
});
