import {
  deriveCredentialPda,
  deriveSchemaPda,
  fetchMaybeCredential,
  fetchMaybeSchema,
  getCreateCredentialInstruction,
  getCreateSchemaInstruction,
} from 'sas-lib';
import { SCHEMA_FIELD_NAMES, SCHEMA_LAYOUT, SCHEMA_NAME } from '@ppr/core';
import { COMMITMENT } from '../lib/env';
import { payerNoop, sendPartiallySigned } from '../lib/send';
import { verifyExisting } from './verify';
import type { Check } from './types';

export const CREDENTIAL_NAME = 'ppr-w0-v1';
export const SCHEMA_VERSION = 1;

const NAMES = 'deriveCredentialPda, getCreateCredentialInstruction({payer, credential, authority, name, signers}), deriveSchemaPda({credential, name, version}), getCreateSchemaInstruction({payer, authority, credential, schema, name, description, layout, fieldNames}), fetchMaybeCredential, fetchMaybeSchema';

export const check: Check = async (ctx) => {
  const base = {
    no: '2',
    what: `발급 권한(${CREDENTIAL_NAME})과 양식(${SCHEMA_NAME[1]}) 만들기`,
    expected: '만들어짐. 양식 layout = [4,4,0,2,0,4,4,0]',
    chk: '',
  };
  const fail = (actual: string) => ({ ...base, actual, verdict: '다름' as const });
  const cfg = { commitment: COMMITMENT };
  const parts: string[] = [`사용: ${NAMES}`];
  try {
    const [credential] = await deriveCredentialPda({ authority: ctx.admin.address, name: CREDENTIAL_NAME });
    const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME[1], version: SCHEMA_VERSION });
    const payer = payerNoop(ctx);

    const existingCred = await fetchMaybeCredential(ctx.rpc, credential, cfg);
    if (existingCred.exists) parts.push(`발급 권한 이미 있음, 다시 씀(${credential})`);
    else {
      const ix = getCreateCredentialInstruction({ payer, credential, authority: ctx.admin, name: CREDENTIAL_NAME, signers: [] });
      const sig = await sendPartiallySigned(ctx, [ix], ctx.admin);
      parts.push(`발급 권한 만듦(${credential}, 거래 ${sig}, sendPartiallySigned 경로)`);
    }

    const existingSchema = await fetchMaybeSchema(ctx.rpc, schema, cfg);
    if (existingSchema.exists) parts.push(`양식 이미 있음, 다시 씀(${schema})`);
    else {
      const ix = getCreateSchemaInstruction({
        payer,
        authority: ctx.admin,
        credential,
        schema,
        name: SCHEMA_NAME[1],
        description: 'ppr operation record (W0)',
        layout: Uint8Array.from(SCHEMA_LAYOUT),
        fieldNames: SCHEMA_FIELD_NAMES,
      });
      const sig = await sendPartiallySigned(ctx, [ix], ctx.admin);
      parts.push(`양식 만듦(${schema}, 거래 ${sig})`);
    }

    const credAcc = await fetchMaybeCredential(ctx.rpc, credential, cfg);
    const schemaAcc = await fetchMaybeSchema(ctx.rpc, schema, cfg);
    if (!credAcc.exists || !schemaAcc.exists) return fail(`${parts.join('; ')}; 계정이 읽히지 않음`);
    const layout = Array.from(schemaAcc.data.layout);
    const problems = verifyExisting(credAcc.data, schemaAcc.data, ctx.admin.address);
    parts.push(`읽은 layout=[${layout.join(',')}], fieldNames 일치=${!problems.some((p) => p.startsWith('fieldNames'))}, isPaused=${schemaAcc.data.isPaused}, authority=admin ${credAcc.data.authority === ctx.admin.address}, 서명자 ${credAcc.data.authorizedSigners.length}명`);
    if (problems.length) return fail(`${parts.join('; ')}; 어긋남: ${problems.join(' / ')}`);
    // 검증을 통과한 것만 뒤 확인(3~9번)이 쓰도록 맨 끝에 채움
    ctx.credential = { address: credential, name: CREDENTIAL_NAME };
    ctx.schema = { address: schema, name: SCHEMA_NAME[1], version: SCHEMA_VERSION };
    return { ...base, actual: parts.join('; '), verdict: '같음' };
  } catch (e) {
    return fail(`${parts.join('; ')}; 거부/오류: ${(e as Error).message}${(e as { cause?: unknown }).cause ? ' / ' + String((e as { cause?: unknown }).cause) : ''}`);
  }
};
