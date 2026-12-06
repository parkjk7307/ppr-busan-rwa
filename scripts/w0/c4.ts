import { fetchAttestation } from 'sas-lib';
import { COMMITMENT } from '../lib/env';
import { C3_RECORD, createRecord, describeError, isDuplicateAccountError, w0Asset } from './fixture';
import type { Check } from './types';

export const check: Check = async (ctx) => {
  const base = {
    no: '4',
    what: '같은 입력(같은 고유 번호)으로 한 번 더 올리기',
    expected: '거부됨(계정이 이미 있음)',
    chk: 'CHK-T03',
  };
  if (!ctx.firstRecord) return { ...base, actual: '확인 못 함: 앞 확인(3번) 결과 없음', verdict: '다름' };
  const holder = ctx.holders[0];
  try {
    // 3번과 같은 입력. 3번이 expiry 0 또는 FAR_EXPIRY를 썼으므로 저장된 expiry를 그대로 씀
    const first = await fetchAttestation(ctx.rpc, ctx.firstRecord.address, { commitment: COMMITMENT });
    const asset = w0Asset(ctx.runId, C3_RECORD.tag);
    const r = await createRecord(ctx, { asset, item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder, expiry: first.data.expiry });
    return { ...base, actual: `두 번째도 성공함(거래 ${r.signature}, 기록 ${r.attestation}). 위험 R1: 같은 고유 번호 중복을 체인이 막지 않음`, verdict: '다름' };
  } catch (e) {
    if (isDuplicateAccountError(e)) return { ...base, actual: `거부됨: ${describeError(e)}`, verdict: '같음' };
    return { ...base, actual: `중복이 아닌 다른 오류: ${describeError(e)}`, verdict: '다름' };
  }
};
