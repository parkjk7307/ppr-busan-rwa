/**
 * 관리 열쇠 2단계 교체와 양식 갈아 끼우기(Task C2, ADR-0006 결정 5, 설계서 5.5절·9-1절 6·7).
 * - propose_admin(new_admin): 지금 관리 열쇠가 서명 → config.pending_admin. 이것만으로는 관리 열쇠가 바뀌지 않음
 * - accept_admin(): pending_admin이 서명 → admin 교체, pending_admin 비움
 * - set_schema(schema): 관리 열쇠가 서명. SAS 소유 양식이고 그 credential == config.credential일 때만(= 등록부 create_schema로 만든 것만)
 * 설정 계정은 하나뿐이라 이 파일은 체인 시험 맨 끝에 돌고(tests/vitest.config.ts), 바꾼 관리 열쇠·양식은 각 시험 끝에 되돌린다.
 */
import { afterAll, describe, it, expect } from 'vitest';
import { generateKeyPairSigner, type Address, type KeyPairSigner } from '@solana/kit';
import {
  SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
  deriveCredentialPda,
  deriveSchemaPda,
  getCreateCredentialInstruction,
  getCreateSchemaInstruction as getSasCreateSchemaInstruction,
} from 'sas-lib';
import { SCHEMA_FIELD_NAMES_V2, SCHEMA_LAYOUT_V2, idHash, sha256 } from '@ppr/core';
import {
  REGISTRY_ERROR__INVALID_SCHEMA,
  REGISTRY_ERROR__MISSING_PREVIOUS_RECORD,
  REGISTRY_ERROR__NOT_ADMIN,
  REGISTRY_ERROR__NOT_PENDING_ADMIN,
  asset2Pda,
  docCounterPda,
  fetchConfigV2,
  fetchDocCounter,
  getAcceptAdminInstruction,
  getCreateSchemaInstruction,
  getProposeAdminInstruction,
  getRegisterAssetInstruction,
  getRegisterIssuerInstruction,
  getSetSchemaInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { buildCreateRecordIxV2, recordAttestationV2 } from '../scripts/lib/records-v2';
import { COMMITMENT, SCHEMA_VERSION, ZERO_ADDRESS, ctx, ensureIssuer, failureText, hasCode, setupLocal, type LocalSetup, type TestCtx } from './helpers';

const cfg = { commitment: COMMITMENT };
const SAS = SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS;
const utf8 = (s: string) => new TextEncoder().encode(s);
let n = 0;
const uniq = (tag: string) => `${tag}-${Date.now()}-${n++}`;

const config = async (c: TestCtx) => (await fetchConfigV2(c.rpc, c.configPda, cfg)).data;
const propose = (c: TestCtx, admin: KeyPairSigner, newAdmin: Address) => getProposeAdminInstruction({ admin, config: c.configPda, newAdmin });
const accept = (c: TestCtx, newAdmin: KeyPairSigner) => getAcceptAdminInstruction({ newAdmin, config: c.configPda });
const setSchema = (c: TestCtx, admin: KeyPairSigner, schema: Address) => getSetSchemaInstruction({ admin, config: c.configPda, schemaAccount: schema, schema });

/** 시험이 무엇을 바꾸었든 끝에는 관리 열쇠 = c.admin, 제안 없음, 양식 = 처음 양식으로 되돌림 */
async function restore(c: TestCtx, s: LocalSetup, holding?: KeyPairSigner): Promise<void> {
  let now = await config(c);
  if (now.admin !== c.admin.address) {
    if (!holding || holding.address !== now.admin) throw new Error(`관리 열쇠를 되돌릴 열쇠가 없음: ${now.admin}`);
    await c.sendIx([propose(c, holding, c.admin.address)], [holding]);
    await c.sendIx([accept(c, c.admin)], [c.admin]);
  }
  now = await config(c);
  if (now.pendingAdmin !== ZERO_ADDRESS) await c.sendIx([propose(c, c.admin, ZERO_ADDRESS)], [c.admin]);
  if (now.schema !== s.schema) await c.sendIx([setSchema(c, c.admin, s.schema)], [c.admin]);
  expect(await config(c)).toMatchObject({ admin: c.admin.address, pendingAdmin: ZERO_ADDRESS, credential: s.credential, schema: s.schema });
}

/** 등록부 create_schema(관리 열쇠)로 config.credential 아래 새 양식을 만듦. 2판과 같은 layout·칸 이름, 이름만 다름 */
async function registrySchema(c: TestCtx, s: LocalSetup, name: string): Promise<Address> {
  const [schema] = await deriveSchemaPda({ credential: s.credential, name, version: SCHEMA_VERSION });
  const ix = getCreateSchemaInstruction({
    admin: c.admin, payer: c.feePayer, config: c.configPda, authority: c.authority, credential: s.credential, schema, sasProgram: SAS,
    name, description: '2판 양식 교체 시험', layout: Uint8Array.from(SCHEMA_LAYOUT_V2), fieldNames: SCHEMA_FIELD_NAMES_V2,
  });
  await c.sendIx([ix], [c.admin]);
  return schema;
}

afterAll(async () => {
  const c = await ctx();
  const now = await config(c);
  if (now.admin !== c.admin.address) throw new Error(`admin.ts가 끝났는데 관리 열쇠가 되돌아오지 않음: ${now.admin}`);
});

describe('관리 열쇠 2단계 교체(propose_admin → accept_admin)', () => {
  it('admin: 제안만으로는 안 바뀜 — pending_admin만 적히고 admin은 그대로, 제안받은 열쇠는 아직 관리 명령을 못 함(NotAdmin)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const next = await generateKeyPairSigner();
    try {
      await c.sendIx([propose(c, c.admin, next.address)], [c.admin]);
      expect(await config(c)).toMatchObject({ admin: c.admin.address, pendingAdmin: next.address, credential: s.credential, schema: s.schema });
      const who = await generateKeyPairSigner();
      const reg = getRegisterIssuerInstruction({ admin: next, payer: c.feePayer, config: c.configPda, issuer: await issuer2Pda(who.address), signer: who.address, nameHash: new Uint8Array(32).fill(3) });
      expect(hasCode(await failureText(c.sendIx([reg], [next])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
      // 다시 제안하면 덮어씀(취소는 0 주소 제안)
      await c.sendIx([propose(c, c.admin, ZERO_ADDRESS)], [c.admin]);
      expect((await config(c)).pendingAdmin).toBe(ZERO_ADDRESS);
    } finally {
      await restore(c, s);
    }
  });

  it('admin: 관리 열쇠가 아닌 열쇠의 제안은 NotAdmin(6000)이고 pending_admin은 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const stranger = await generateKeyPairSigner();
    expect(hasCode(await failureText(c.sendIx([propose(c, stranger, stranger.address)], [stranger])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    expect(await config(c)).toMatchObject({ admin: c.admin.address, pendingAdmin: ZERO_ADDRESS });
    await restore(c, s);
  });

  it('admin: 다른 열쇠의 수락 거부 — 제안받지 않은 열쇠(지금 관리 열쇠 포함)의 accept_admin은 NotPendingAdmin(6018), 제안이 없을 때도 거부', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const next = await generateKeyPairSigner();
    const stranger = await generateKeyPairSigner();
    try {
      // 제안이 없을 때(pending = 0)
      expect(hasCode(await failureText(c.sendIx([accept(c, stranger)], [stranger])), REGISTRY_ERROR__NOT_PENDING_ADMIN)).toBe(true);
      await c.sendIx([propose(c, c.admin, next.address)], [c.admin]);
      for (const who of [stranger, c.admin]) {
        expect(hasCode(await failureText(c.sendIx([accept(c, who)], [who])), REGISTRY_ERROR__NOT_PENDING_ADMIN)).toBe(true);
      }
      expect(await config(c)).toMatchObject({ admin: c.admin.address, pendingAdmin: next.address });
    } finally {
      await restore(c, s);
    }
  });

  it('admin: 수락 뒤 옛 열쇠로 set_schema 거부 — 새 열쇠가 admin, pending은 비고, 옛 열쇠의 set_schema·register_issuer·propose_admin은 NotAdmin, 새 열쇠는 관리 명령을 함', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const next = await generateKeyPairSigner();
    try {
      await c.sendIx([propose(c, c.admin, next.address)], [c.admin]);
      await c.sendIx([accept(c, next)], [next]);
      expect(await config(c)).toMatchObject({ admin: next.address, pendingAdmin: ZERO_ADDRESS, credential: s.credential, schema: s.schema });

      // 옛 열쇠: 모든 관리 명령 거부
      expect(hasCode(await failureText(c.sendIx([setSchema(c, c.admin, s.schema)], [c.admin])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
      const who = await generateKeyPairSigner();
      const issuer = await issuer2Pda(who.address);
      const regOld = getRegisterIssuerInstruction({ admin: c.admin, payer: c.feePayer, config: c.configPda, issuer, signer: who.address, nameHash: new Uint8Array(32).fill(4) });
      expect(hasCode(await failureText(c.sendIx([regOld], [c.admin])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
      expect(hasCode(await failureText(c.sendIx([propose(c, c.admin, c.admin.address)], [c.admin])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);

      // 새 열쇠: set_schema(같은 양식)와 보유자 등록을 함
      await c.sendIx([setSchema(c, next, s.schema)], [next]);
      const regNew = getRegisterIssuerInstruction({ admin: next, payer: c.feePayer, config: c.configPda, issuer, signer: who.address, nameHash: new Uint8Array(32).fill(4) });
      await c.sendIx([regNew], [next]);
      expect((await c.rpc.getAccountInfo(issuer, cfg).send()).value).not.toBeNull();
    } finally {
      await restore(c, s, next);
    }
  });
});

describe('양식 갈아 끼우기(set_schema)', () => {
  it('set_schema: 등록부 create_schema로 만든 양식으로 바꾸면 config.schema가 바뀌고 SAS 양식 계정은 종류 1 ‖ credential', async () => {
    const c = await ctx();
    const s = await setupLocal();
    try {
      const b = await registrySchema(c, s, uniq('ppr-doc-v2-swap'));
      const raw = Buffer.from((await c.rpc.getAccountInfo(b, { encoding: 'base64', commitment: COMMITMENT }).send()).value!.data[0], 'base64');
      expect(raw[0]).toBe(1);
      await c.sendIx([setSchema(c, c.admin, b)], [c.admin]);
      expect(await config(c)).toMatchObject({ admin: c.admin.address, credential: s.credential, schema: b });
    } finally {
      await restore(c, s);
    }
  });

  it('set_schema: 다른 credential의 양식 거부 — 관리 열쇠가 SAS에 직접 만든 발급 권한 아래 양식은 InvalidSchema(6010)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const credName = uniq('ppr-foreign');
    const [foreignCred] = await deriveCredentialPda({ authority: c.admin.address, name: credName });
    await c.sendIx([getCreateCredentialInstruction({ payer: c.feePayer, credential: foreignCred, authority: c.admin, name: credName, signers: [c.admin.address] })], [c.admin]);
    const [foreignSchema] = await deriveSchemaPda({ credential: foreignCred, name: 'ppr-doc-v2', version: SCHEMA_VERSION });
    await c.sendIx([getSasCreateSchemaInstruction({
      payer: c.feePayer, authority: c.admin, credential: foreignCred, schema: foreignSchema,
      name: 'ppr-doc-v2', description: '다른 발급 권한', layout: Uint8Array.from(SCHEMA_LAYOUT_V2), fieldNames: SCHEMA_FIELD_NAMES_V2,
    })], [c.admin]);
    expect(hasCode(await failureText(c.sendIx([setSchema(c, c.admin, foreignSchema)], [c.admin])), REGISTRY_ERROR__INVALID_SCHEMA)).toBe(true);
    expect((await config(c)).schema).toBe(s.schema);
    await restore(c, s);
  });

  it('set_schema: 양식이 아닌 계정 거부 — 등록부 계정(설정), SAS 발급 권한, SAS 기록, 빈 주소는 InvalidSchema(6010). 넘긴 주소와 계정이 다르면 6010', async () => {
    const c = await ctx();
    const s = await setupLocal();
    // SAS 기록 하나(같은 발급 권한 아래)
    const holder = await generateKeyPairSigner();
    await ensureIssuer(c, holder.address);
    const hash = idHash(1, uniq('ADM-att'));
    const asset = await asset2Pda(holder.address, hash);
    await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer: await issuer2Pda(holder.address), asset, assetType: 1, idHash: hash })], [holder]);
    const r = await buildCreateRecordIxV2({ holder, payer: c.feePayer, asset, credential: s.credential, schema: s.schema, docType: 1, seq: 0, docHash: sha256(utf8('모의 양식 아님')) });
    await c.sendIx([r.ix], [holder]);
    const empty = (await generateKeyPairSigner()).address;
    for (const notSchema of [c.configPda, s.credential, r.attestation, empty]) {
      expect(hasCode(await failureText(c.sendIx([setSchema(c, c.admin, notSchema)], [c.admin])), REGISTRY_ERROR__INVALID_SCHEMA), notSchema).toBe(true);
    }
    // 계정 자리와 인자가 다름(계정은 맞는 양식, 인자는 다른 주소)
    const mismatched = getSetSchemaInstruction({ admin: c.admin, config: c.configPda, schemaAccount: s.schema, schema: empty });
    expect(hasCode(await failureText(c.sendIx([mismatched], [c.admin])), REGISTRY_ERROR__INVALID_SCHEMA)).toBe(true);
    expect((await config(c)).schema).toBe(s.schema);
    await restore(c, s);
  });

  it('set_schema 뒤 옛 양식 기록의 정정은 카운터의 양식으로 성공 — 새 원본은 새 양식만(옛 양식은 InvalidSchema), 카운터 양식은 마지막 원본의 것', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const holder = await generateKeyPairSigner();
    await ensureIssuer(c, holder.address);
    const hash = idHash(1, uniq('ADM-swap'));
    const asset = await asset2Pda(holder.address, hash);
    await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer: await issuer2Pda(holder.address), asset, assetType: 1, idHash: hash })], [holder]);
    const rec = (schema: Address, seq: number, correction = 0) => buildCreateRecordIxV2({
      holder, payer: c.feePayer, asset, credential: s.credential, schema, docType: 1, seq, correction, reason: correction > 0 ? 1 : 0,
      docHash: sha256(utf8(`모의 증빙 ${seq}-${correction}`)),
    });
    const counterPda = await docCounterPda(asset, 1);
    try {
      // 옛 양식(A = 처음 양식)으로 원본 seq 0
      await c.sendIx([(await rec(s.schema, 0)).ix], [holder]);
      const a = s.schema;
      // 양식을 B로
      const b = await registrySchema(c, s, uniq('ppr-doc-v2-next'));
      await c.sendIx([setSchema(c, c.admin, b)], [c.admin]);
      expect((await config(c)).schema).toBe(b);

      // 카운터는 아직 옛 양식 A: 그 양식으로 seq 0의 정정 1 성공
      const counter = await fetchDocCounter(c.rpc, counterPda, cfg);
      expect(counter.data).toMatchObject({ nextSeq: 1, schema: a });
      const fix = await rec(counter.data.schema, 0, 1);
      await c.sendIx([fix.ix], [holder]);
      expect((await c.rpc.getAccountInfo(fix.attestation, cfg).send()).value).not.toBeNull();
      expect(fix.attestation).toBe((await recordAttestationV2({ credential: s.credential, schema: a }, asset, holder.address, 1, 0, 1)).attestation);

      // 새 원본 seq 1: 옛 양식 A는 InvalidSchema, 새 양식 B는 성공하고 카운터 양식이 B로
      expect(hasCode(await failureText(c.sendIx([(await rec(a, 1)).ix], [holder])), REGISTRY_ERROR__INVALID_SCHEMA)).toBe(true);
      await c.sendIx([(await rec(b, 1)).ix], [holder]);
      expect((await fetchDocCounter(c.rpc, counterPda, cfg)).data).toMatchObject({ nextSeq: 2, schema: b });

      // seq 0의 정정 2도 그 원본의 양식 A로 이어짐(D-C1-5). 새 양식 B로 보내면 B 아래에 앞 기록이 없어 MissingPreviousRecord(6015)
      expect(hasCode(await failureText(c.sendIx([(await rec(b, 0, 2)).ix], [holder])), REGISTRY_ERROR__MISSING_PREVIOUS_RECORD)).toBe(true);
      await c.sendIx([(await rec(a, 0, 2)).ix], [holder]);
    } finally {
      await restore(c, s);
    }
  });
});
