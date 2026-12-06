import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import { assertSignersInIxs, sendIx, sendPartiallySigned } from '../lib/send';

const ix = (addr: string, signer: boolean) => ({ programAddress: 'P', accounts: [{ address: addr, role: 3, ...(signer ? { signer: { address: addr } } : {}) }] }) as any;

describe('sendIx signers 점검', () => {
  it('명령에 서명자로 없는 주소가 signers에 있으면 오류', () => {
    expect(() => assertSignersInIxs([ix('A', true)], [{ address: 'B' } as any])).toThrow(/B/);
    expect(() => assertSignersInIxs([ix('A', false)], [{ address: 'A' } as any])).toThrow(/A/);
  });
  it('있으면 통과', () => {
    expect(() => assertSignersInIxs([ix('A', true)], [{ address: 'A' } as any])).not.toThrow();
    expect(() => assertSignersInIxs([ix('A', true)], [])).not.toThrow();
  });
  it('sendIx는 네트워크 전에 거부', async () => {
    const ctx: any = { rpc: {}, rpcSubscriptions: {}, feePayer: { address: 'F' } };
    await expect(sendIx(ctx, [ix('A', true)], [{ address: 'Z' } as any])).rejects.toThrow(/Z/);
  });
});


describe('sendIx 확정 대기(R7)', () => {
  const fake = (statuses: (() => any)[]) => {
    let i = 0;
    let sent = 0;
    const rpc: any = {
      getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 100n } }) }),
      sendTransaction: () => ({ send: async () => { sent++; return 'x'; } }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [statuses[Math.min(i++, statuses.length - 1)]()] }) }),
      getBlockHeight: () => ({ send: async () => 10n }),
    };
    return { rpc, sent: () => sent };
  };
  it('확정을 기다리다 429를 한 번 맞아도 다시 시도해 확정되면 서명을 돌려줌', async () => {
    const feePayer = await generateKeyPairSigner();
    const f = fake([() => null, () => { throw new Error('429 Too Many Requests'); }, () => ({ err: null, confirmationStatus: 'confirmed' })]);
    const sig = await sendIx({ rpc: f.rpc, feePayer } as any, [], [], { pollMs: 1, retryBaseMs: 1 });
    expect(typeof sig).toBe('string');
    expect(f.sent()).toBe(1);
  });
  it('거래가 실패로 끝나면 던짐', async () => {
    const feePayer = await generateKeyPairSigner();
    const f = fake([() => ({ err: { InstructionError: [0, 'x'] }, confirmationStatus: 'confirmed' })]);
    await expect(sendIx({ rpc: f.rpc, feePayer } as any, [], [], { pollMs: 1, retryBaseMs: 1 })).rejects.toThrow(/거래 실패/);
  });
});
