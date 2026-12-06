import { getAddressDecoder, getAddressEncoder } from '@solana/kit';
import { fetchAttestation } from 'sas-lib';
import { FAR_EXPIRY, toHex } from '@ppr/core';
import { COMMITMENT } from '../lib/env';
import { addSigner, C3_RECORD, createRecordWithExpiryFallback, describeError, w0Asset } from './fixture';
import type { Check } from './types';

const NAMES = 'deriveAttestationPda({credential, schema, nonce}), getCreateAttestationInstruction({payer, authority, credential, schema, attestation, nonce, data, expiry}), getChangeAuthorizedSignersInstruction({payer, authority, credential, signers}), fetchCredential, fetchAttestation';

export const check: Check = async (ctx) => {
  const base = {
    no: '3',
    what: '보유자(holder-1)가 서명하고 납부자(fee-payer)가 다른 기록 1건 올리기',
    expected: '성공. 서명자 칸 = holder-1, 자료 길이 71, 고유 번호 = 계산한 값, 부분 서명 → base64 → 납부자 서명 추가 성공',
    chk: 'CHK-T01, T02',
  };
  const parts: string[] = [`사용: ${NAMES}`];
  const fail = (m: string) => ({ ...base, actual: `${parts.join('; ')}; ${m}`, verdict: '다름' as const });
  try {
    const holder = ctx.holders[0];
    await addSigner(ctx, holder.address);
    parts.push('서명자 목록에 holder-1 있음(addSigner)');
    const asset = w0Asset(ctx.runId, C3_RECORD.tag);
    const input = { asset, item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder };
    const made = await createRecordWithExpiryFallback(ctx, input);
    const expiry = made.expiry;
    if (made.rejectedZero === undefined) parts.push('expiry=0으로 성공');
    else parts.push(`expiry=0 거부: ${made.rejectedZero}`, `FAR_EXPIRY=${FAR_EXPIRY}으로 다시 시도해 성공`);
    parts.push(`부분 서명 → base64 → 납부자 서명 추가 성공(거래 ${made.signature}, 납부자 ${ctx.feePayer.address} ≠ 보유자 ${holder.address})`);
    const acc = await fetchAttestation(ctx.rpc, made.attestation, { commitment: COMMITMENT });
    const nonceStored = toHex(new Uint8Array(getAddressEncoder().encode(acc.data.nonce)));
    const signerOk = acc.data.signer === holder.address;
    const lenOk = acc.data.data.length === 71;
    const nonceOk = nonceStored === toHex(made.nonce);
    parts.push(`기록 ${made.attestation}: 서명자 칸=holder-1 ${signerOk}, 자료 길이=${acc.data.data.length}(71 ${lenOk}), 저장된 nonce=계산한 값 ${nonceOk}, expiry=${acc.data.expiry}`);
    ctx.firstRecord = { address: made.attestation, nonce: getAddressDecoder().decode(made.nonce), signature: made.signature };
    ctx.notes.push(`확인 3의 입력: 자산 ${toHex(asset)}, item 1, version 0, period 0, correction 0, expiry ${expiry}`);
    return { ...base, actual: parts.join('; '), verdict: signerOk && lenOk && nonceOk ? '같음' : '다름' };
  } catch (e) {
    return fail(`거부/오류: ${describeError(e)}`);
  }
};
