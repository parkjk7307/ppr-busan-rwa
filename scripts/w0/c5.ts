import { getAddressEncoder, getBase64Encoder, type Address, type Signature } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE, ATTESTATION_OFFSETS, toHex } from '@ppr/core';
import { COMMITMENT } from '../lib/env';
import { buildRecord, C3_RECORD, describeError, findBytes, getTransactionWithRetry, w0Asset } from './fixture';
import type { Check } from './types';

const EXPECTED = { ...ATTESTATION_OFFSETS, size: ATTESTATION_ACCOUNT_SIZE };
const EXPECTED_RENT = 2_589_120;

export const check: Check = async (ctx) => {
  const base = {
    no: '5',
    what: '기록 계정(확인 3의 것)을 읽어 크기와 칸의 시작 자리를 출력. 잔액 차이로 보증금을 잼',
    expected: `(자리 측정은 일곱 곳: nonce·발급 권한·양식·자료 길이·자료·서명자·크기. 구분값은 자리만, 만료·토큰 계정은 서명자 뒤 계산이라 독립 측정이 아님) ${EXPECTED.size}바이트, 5.5절의 자리(nonce 1, 발급 권한 33, 양식 65, 자료 길이 97, 자료 101, 서명자 172, 만료 204, 토큰 계정 212), 보증금 약 ${EXPECTED_RENT} lamports`,
    chk: 'CHK-T03, T04',
  };
  const fail = (m: string) => ({ ...base, actual: `확인 못 함: ${m}`, verdict: '다름' as const });
  if (!ctx.firstRecord || !ctx.credential || !ctx.schema) return fail('앞 확인(2번 또는 3번) 결과 없음');
  try {
    const enc = getAddressEncoder();
    const b64 = getBase64Encoder();
    const info = await ctx.rpc.getAccountInfo(ctx.firstRecord.address, { encoding: 'base64', commitment: COMMITMENT }).send();
    if (!info.value) return fail(`기록 계정 ${ctx.firstRecord.address}가 없음`);
    const raw = new Uint8Array(b64.encode(info.value.data[0]));
    const bytes = (a: Address) => new Uint8Array(enc.encode(a));
    const holder = ctx.holders[0];
    const { data } = buildRecord({ asset: w0Asset(ctx.runId, C3_RECORD.tag), item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder: bytes(holder.address) });
    const found = {
      discriminator: 0, // 맨 앞 1바이트(값은 아래 extra에 적음)
      nonce: findBytes(raw, bytes(ctx.firstRecord.nonce)),
      credential: findBytes(raw, bytes(ctx.credential.address)),
      schema: findBytes(raw, bytes(ctx.schema.address)),
      data: findBytes(raw, data),
      signer: findBytes(raw, bytes(holder.address)),
    } as Record<string, number>;
    // 자료 길이 칸: 자료 바로 앞 4바이트(little-endian)가 71이어야 함
    const dl = found.data >= 4 ? new DataView(raw.buffer, raw.byteOffset + found.data - 4, 4).getUint32(0, true) : -1;
    found.dataLen = dl === data.length ? found.data - 4 : -1;
    // 서명자 뒤 8바이트가 만료(i64), 그 뒤 32바이트가 토큰 계정
    found.expiry = found.signer >= 0 ? found.signer + 32 : -1;
    found.tokenAccount = found.signer >= 0 ? found.signer + 40 : -1;
    const expiryVal = found.expiry >= 0 ? new DataView(raw.buffer, raw.byteOffset + found.expiry, 8).getBigInt64(0, true) : null;
    const tokenZero = found.tokenAccount >= 0 && raw.slice(found.tokenAccount, found.tokenAccount + 32).every((x) => x === 0);
    const end = found.tokenAccount >= 0 ? found.tokenAccount + 32 : -1;

    // 보증금: 납부자 잔액이 준 양 - 그 거래의 수수료
    let rentOk = false;
    const minRent = await ctx.rpc.getMinimumBalanceForRentExemption(BigInt(raw.length)).send();
    let rentTxt: string;
    try {
      const tx = await getTransactionWithRetry(ctx, ctx.firstRecord.signature as Signature);
      const keys = tx.transaction.message.accountKeys as unknown as Address[];
      const i = keys.indexOf(ctx.feePayer.address);
      if (i < 0) rentTxt = '보증금 못 잼(납부자가 거래에 없음)';
      else {
        const paid = tx.meta.preBalances[i] - tx.meta.postBalances[i];
        const rent = paid - tx.meta.fee;
        rentOk = rent === minRent;
        rentTxt = `보증금: 납부자 잔액 감소 ${paid} - 수수료 ${tx.meta.fee} = ${rent} lamports (getMinimumBalanceForRentExemption(${raw.length}) = ${minRent}, 기대 약 ${EXPECTED_RENT}; 계정 잔액 ${info.value.lamports}, 일치 ${rentOk})`;
      }
    } catch (e) {
      rentTxt = `보증금 못 잼(확인 못 함 — ${describeError(e)})`;
    }

    const layout: Record<string, number> = { ...found, size: raw.length };
    const names = Object.keys(EXPECTED) as (keyof typeof EXPECTED)[];
    const diffs = names.filter((k) => layout[k] !== EXPECTED[k]);
    const table = names.map((k) => `${k} 찾은 ${layout[k]}/기대 ${EXPECTED[k]}`).join(', ');
    const extra = `독립 측정 7곳(nonce, credential, schema, dataLen, data, signer, size)과 계산으로 이어 붙인 3곳(discriminator는 0으로 고정, expiry·tokenAccount는 서명자+32·+40; 204..243이 모두 0이라 순서는 보이지 않음), 구분값(맨 앞 1바이트) ${raw[0]}, 만료 값 ${expiryVal}, 토큰 계정 칸 0으로 참 ${tokenZero}, 토큰 계정 끝 ${end}=크기 ${raw.length}, 소유 프로그램 ${info.value.owner}`;
    ctx.offsets = { ...layout } as Record<string, number>;
    const ok = diffs.length === 0 && raw.length === EXPECTED.size && end === raw.length && tokenZero && rentOk;
    return {
      ...base,
      actual: `${table}; ${extra}; ${rentTxt}${diffs.length ? `; 다른 칸: ${diffs.join(',')}` : ''}; 자료 ${toHex(data).slice(0, 8)}…`,
      verdict: ok ? '같음' : '다름',
    };
  } catch (e) {
    return fail(describeError(e));
  }
};
