import { getAddressDecoder, getAddressEncoder, type Address, type KeyPairSigner, type Signature } from '@solana/kit';
import { deriveAttestationPda, fetchMaybeAttestation, getCloseAttestationInstruction } from 'sas-lib';
import { COMMITMENT } from '../lib/env';
import { payerNoop, sendIx, sendPartiallySigned } from '../lib/send';
import { addSigner, C3_RECORD, classifyRecreateFailure, buildRecord, createRecord, createRecordWithExpiryFallback, describeError, getTransactionWithRetry, isAuthorizationRejection, w0Asset } from './fixture';
import type { Check, W0Ctx, W0Row } from './types';

const CLOSE_NAME = 'sas-lib getCloseAttestationInstruction({payer(쓰기+서명, 보증금 받는 계정), authority(서명, 발급 권한의 허락된 서명자), credential, attestation}) — 인자에 nonce·자료 없음, 명령 번호 7';

const balance = async (ctx: W0Ctx, a: Address) => (await ctx.rpc.getBalance(a, { commitment: COMMITMENT }).send()).value;
const exists = async (ctx: W0Ctx, a: Address) => (await ctx.rpc.getAccountInfo(a, { encoding: 'base64', commitment: COMMITMENT }).send()).value;

const feeOf = async (ctx: W0Ctx, sig: Signature): Promise<bigint> => BigInt((await getTransactionWithRetry(ctx, sig)).meta.fee);

async function sigCount(ctx: W0Ctx, a: Address): Promise<number> {
  return (await ctx.rpc.getSignaturesForAddress(a, { commitment: COMMITMENT, limit: 100 }).send()).length;
}

/** 새 자산으로 기록을 만듦. 만료 0이 프로그램에 거부되면 FAR_EXPIRY로(fixture의 공용 대안) */
const makeRecord = (ctx: W0Ctx, holder: KeyPairSigner, tag: string) =>
  createRecordWithExpiryFallback(ctx, { asset: w0Asset(ctx.runId, tag), item: 1, version: 0, period: 0, correction: 0, holder });

/** 지운 뒤 같은 입력으로 다시 만듦: 'created' | 'rejected'(그 주소에 계정이 아직 있어 거부) | 'unknown'(그 밖의 오류) */
async function recreate(ctx: W0Ctx, input: Parameters<typeof createRecord>[1]): Promise<{ r: 'created' | 'rejected' | 'unknown'; text: string }> {
  try {
    const x = await createRecord(ctx, input);
    const acc = await fetchMaybeAttestation(ctx.rpc, x.attestation, { commitment: COMMITMENT });
    const ok = acc.exists && acc.data.signer === input.holder.address;
    return { r: ok ? 'created' : 'unknown', text: `성공(기록 ${x.attestation}, 거래 ${x.signature}), 계정 있음·서명자 일치 ${ok}` };
  } catch (e) {
    // 막힌 이유가 "그 주소에 계정이 아직 있음"일 때만 거부로 인정. 그 밖의 오류는 확인 못 함
    let present = false;
    try {
      const nonceAddr = getAddressDecoder().decode(buildRecord({ ...input, holder: new Uint8Array(getAddressEncoder().encode(input.holder.address)) }).nonce);
      const [pda] = await deriveAttestationPda({ credential: ctx.credential!.address, schema: ctx.schema!.address, nonce: nonceAddr });
      present = (await exists(ctx, pda)) !== null;
    } catch { /* 계정 확인 실패는 거부로 인정하지 않음 */ }
    return { r: classifyRecreateFailure(e, present), text: describeError(e) };
  }
}

export const check: Check = async (ctx) => {
  const rows: W0Row[] = [];
  let c3Expiry: number | bigint | undefined; // 3번 기록의 만료 값(닫기 전에 읽어 둠, 7-nonce가 씀)
  let control = false; // 7번에서 보유자 본인의 닫기가 성공했는가(7-남의 양성 대조)
  const unk = (r: Omit<W0Row, 'actual' | 'verdict'>, e: unknown): W0Row => ({ ...r, actual: `확인 못 함: ${describeError(e)}`, verdict: '다름' });

  // ---- 7: 보유자가 자기 기록(3번)을 닫음
  const r7 = { no: '7', what: '보유자(holder-1)가 자기 기록(3번)을 닫아 봄. 닫은 뒤 그 주소의 거래 목록 조회. 같은 nonce로 다시 만들어 봄', expected: '닫히고, 거래 목록은 남고, 다시 만들기는 거부됨', chk: 'CHK-T11' };
  try {
    if (!ctx.firstRecord) throw new Error('앞 확인(3번) 결과 없음');
    const holder = ctx.holders[0];
    const addr = ctx.firstRecord.address;
    const before = await fetchMaybeAttestation(ctx.rpc, addr, { commitment: COMMITMENT });
    if (!before.exists) throw new Error(`닫기 전에 기록이 이미 없음(${addr})`);
    const expiry = before.data.expiry;
    c3Expiry = expiry;
    const accLamports = (await exists(ctx, addr))!.lamports;
    const payerBefore = await balance(ctx, ctx.feePayer.address);
    const holderBefore = await balance(ctx, holder.address);
    const ix = getCloseAttestationInstruction({ payer: payerNoop(ctx), authority: holder, credential: ctx.credential!.address, attestation: addr });
    let sig: Signature | undefined;
    let closeErr: unknown;
    try {
      sig = await sendPartiallySigned(ctx, [ix], holder);
    } catch (e) {
      closeErr = e;
    }
    if (closeErr) {
      rows.push(isAuthorizationRejection(closeErr)
        ? { ...r7, actual: `닫기가 권한 오류로 거부됨: ${describeError(closeErr)}. 닫을 수 없으므로 6.5절(닫힌 기록 찾기)이 필요 없음`, verdict: '다름' }
        : unk(r7, new Error(`닫기가 거부됐으나 권한 오류가 아님(명령을 잘못 만들었을 수 있음): ${describeError(closeErr)}`)));
    } else {
      control = (await exists(ctx, addr)) === null;
      const gone = control;
      const fee = await feeOf(ctx, sig!);
      const payerDelta = (await balance(ctx, ctx.feePayer.address)) - payerBefore + fee;
      const holderDelta = (await balance(ctx, holder.address)) - holderBefore;
      const n = await sigCount(ctx, addr);
      const again = await recreate(ctx, { asset: w0Asset(ctx.runId, C3_RECORD.tag), item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder, expiry });
      const head = `닫기 명령: ${CLOSE_NAME}. 거래 ${sig}, 계정 사라짐 ${gone}(닫기 전 잔액 ${accLamports}). 보증금 받은 곳: payer 자리에 넣은 납부자(fee-payer)의 잔액 변화(수수료 제외) ${payerDelta >= 0n ? '+' : ''}${payerDelta}, 보유자 잔액 변화 ${holderDelta}. 닫은 뒤 그 주소의 거래 수 ${n}(올리기·닫기 포함). 같은 nonce로 다시 만들기: ${again.r === 'created' ? again.text : `거부/오류 — ${again.text}`}`;
      if (!gone) rows.push({ ...r7, actual: `${head}. 거래는 성공했으나 계정이 남아 있음`, verdict: '다름' });
      else if (again.r === 'unknown') rows.push({ ...r7, actual: `확인 못 함(다시 만들기가 "계정이 아직 있음" 거부가 아닌 다른 오류): ${head}`, verdict: '다름' });
      else if (again.r === 'created') rows.push({ ...r7, actual: `${head}. 닫은 뒤 같은 고유 번호로 다시 만들 수 있음 → "한 주기에 한 건" 설명이 틀림. 사람이 정해야 함: 한 주기에 한 건의 설명(7-1번 12절 7번)`, verdict: '다름' });
      else rows.push({ ...r7, actual: head, verdict: n >= 2 ? '같음' : '다름' });
    }
  } catch (e) {
    rows.push(unk(r7, e));
  }

  // ---- 7-남: holder-2가 holder-1의 기록을 닫아 봄
  const rb = { no: '7-남', what: '남(holder-2)이 holder-1의 기록을 닫아 봄(보증금 받을 계정=holder-2). 닫힌 뒤 holder-1이 같은 nonce로 다시 만들 수 있는지', expected: 'holder-2는 닫지 못함', chk: 'CHK-T11' };
  try {
    const [h1, h2] = ctx.holders;
    await addSigner(ctx, h1.address);
    await addSigner(ctx, h2.address); // 목록에 없어서 거부된 것과 구분하려고 허락된 서명자로 만든 뒤 시험
    const made = await makeRecord(ctx, h1, 'c7b');
    const before = await balance(ctx, h2.address);
    const accLamports = (await exists(ctx, made.attestation))!.lamports;
    const ix = getCloseAttestationInstruction({ payer: h2, authority: h2, credential: ctx.credential!.address, attestation: made.attestation });
    let closeErr: unknown;
    let sig: Signature | undefined;
    try {
      sig = await sendIx(ctx, [ix], [h2]);
    } catch (e) {
      closeErr = e;
    }
    if (closeErr) {
      const still = (await exists(ctx, made.attestation)) !== null;
      if (!control) rows.push(unk(rb, new Error(`양성 대조 없음(7번에서 보유자 본인의 닫기가 성공하지 않아, 같은 모양의 명령이 맞게 만들어졌는지 모름): ${describeError(closeErr)}`)));
      else if (isAuthorizationRejection(closeErr)) rows.push({ ...rb, actual: `holder-2(허락된 서명자 목록에 있음)가 권한 오류로 거부됨(양성 대조: 7번에서 같은 모양의 닫기를 holder-1이 보내 성공): ${describeError(closeErr)}. 기록은 그대로 남음 ${still}`, verdict: still ? '같음' : '다름' });
      else rows.push(unk(rb, new Error(`거부됐으나 권한 오류가 아님: ${describeError(closeErr)}`)));
    } else {
      const gone = (await exists(ctx, made.attestation)) === null;
      const delta = (await balance(ctx, h2.address)) - before; // 납부자는 fee-payer라 holder-2는 수수료를 내지 않음
      const again = await recreate(ctx, { asset: w0Asset(ctx.runId, 'c7b'), item: 1, version: 0, period: 0, correction: 0, holder: h1, expiry: made.expiry });
      rows.push({
        ...rb,
        actual: `${again.r === 'unknown' ? '(다시 만들기 부분은 확인 못 함: 계정이 아직 있음 거부가 아닌 다른 오류) ' : ''}holder-2가 닫음(거래 ${sig}), 계정 사라짐 ${gone}(닫기 전 잔액 ${accLamports}). 보증금: holder-2 잔액 변화 ${delta >= 0n ? '+' : ''}${delta}. 닫은 뒤 holder-1이 같은 nonce로 다시 만들기: ${again.r === 'created' ? again.text : `거부/오류 — ${again.text}`}. 사람이 정해야 함: 남의 기록 닫기(설계서 10.5절)`,
        verdict: '다름',
      });
    }
  } catch (e) {
    rows.push(unk(rb, e));
  }

  // ---- 7-nonce: 무작위 nonce로 같은 자료를 올려 봄
  const rn = { no: '7-nonce', what: '3번과 같은 자산·항목·판·주기·정정 0의 자료를 무작위 32바이트 nonce로 올려 봄', expected: '체인이 거부함(nonce와 자료가 맞는지 검사)', chk: 'RULE-02' };
  try {
    const h1 = ctx.holders[0];
    await addSigner(ctx, h1.address);
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const input = { asset: w0Asset(ctx.runId, C3_RECORD.tag), item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder: h1, nonce };
    // 3번이 저장한 만료 값으로 보냄(3번에서 같은 모양에 올바른 nonce로 성공했으므로 양성 대조). 만료는 바꾸지 않음
    const expiry = c3Expiry;
    if (expiry === undefined) throw new Error('3번 기록의 만료 값을 못 읽음(7번이 닫기 전 읽기에 이르지 못함)');
    let made: Awaited<ReturnType<typeof createRecord>> | undefined;
    let err: unknown;
    try {
      made = await createRecord(ctx, { ...input, expiry });
    } catch (e) {
      err = e;
    }
    if (made) rows.push({ ...rn, actual: `무작위 nonce로 만들어짐(기록 ${made.attestation}, 거래 ${made.signature}). 체인은 nonce와 자료가 맞는지 검사하지 않음 → 판정기·중계 서버 검사 필요(사람이 정해야 함)`, verdict: '다름' });
    else rows.push(unk(rn, err)); // 거부 이유가 nonce 때문이라고 가릴 수 없으므로 어떤 거부도 "같음"으로 보지 않음
  } catch (e) {
    rows.push(unk(rn, e));
  }
  return rows;
};
