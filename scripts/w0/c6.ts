import { fetchMaybeAttestation } from 'sas-lib';
import { COMMITMENT } from '../lib/env';
import { FAR_EXPIRY } from '@ppr/core';
import { addSigner, createRecord, describeError, isProgramRejection, w0Asset } from './fixture';
import type { Check } from './types';

export const check: Check = async (ctx) => {
  const base = { no: '6', what: '만료에 0을 넣어 새 자산의 기록을 만듦', expected: '만들어짐(만료 없음)', chk: 'CHK-T05' };
  try {
    const holder = ctx.holders[0];
    await addSigner(ctx, holder.address);
    const r = await createRecord(ctx, { asset: w0Asset(ctx.runId, 'c6'), item: 1, version: 0, period: 0, correction: 0, holder, expiry: 0 });
    const acc = await fetchMaybeAttestation(ctx.rpc, r.attestation, { commitment: COMMITMENT });
    if (!acc.exists) return { ...base, actual: `거래는 성공했으나 계정을 못 읽음(${r.attestation})`, verdict: '다름' };
    return { ...base, actual: `만들어짐(기록 ${r.attestation}, 거래 ${r.signature}), 저장된 expiry=${acc.data.expiry}. FAR_EXPIRY 필요 없음`, verdict: acc.data.expiry === 0n || Number(acc.data.expiry) === 0 ? '같음' : '다름' };
  } catch (e) {
    if (isProgramRejection(e)) return { ...base, actual: `만료 0이 거부됨: ${describeError(e)}. 대응: FAR_EXPIRY = ${FAR_EXPIRY} 사용`, verdict: '다름' };
    return { ...base, actual: `확인 못 함: ${describeError(e)}`, verdict: '다름' };
  }
};
