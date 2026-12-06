/**
 * 프로그램 소유 발급 권한(ADR-0006 결정 1, 설계서 5.1절): SAS 발급 권한(credential)과 양식(schema)의 권한자는 등록부 PDA ["authority"]이고,
 * 서명자 목록은 [attester]. 관리 열쇠는 SAS를 직접 불러 서명자 목록을 바꾸거나 양식을 멈출 수 없고, 등록부에는 그런 명령이 없다.
 * registry.sizes.ts 다음에 돈다(setupLocal()이 init_config → init_credential → create_schema를 함).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import {
  deriveCredentialPda,
  deriveSchemaPda,
  fetchCredential,
  fetchSchema,
  getChangeAuthorizedSignersInstruction,
  getChangeSchemaStatusInstruction,
} from 'sas-lib';
import { SCHEMA_FIELD_NAMES_V2, SCHEMA_LAYOUT_V2, SCHEMA_NAME_V2 } from '@ppr/core';
import {
  REGISTRY_ERROR__NOT_ADMIN,
  getCreateSchemaInstruction,
  getInitCredentialInstruction,
} from '@ppr/registry-client';
import { decodeFieldNames } from '../scripts/w0/verify';
import { COMMITMENT, LOCAL_CREDENTIAL_NAME, SCHEMA_VERSION, ctx, failureText, setupLocal } from './helpers';

const cfg = { commitment: COMMITMENT };
const SAS = '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG' as const;
const hasCode = (text: string, code: number) => text.includes(`custom program error: 0x${code.toString(16)}`) || text.includes(`"Custom":${code}`);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('거래가 실패해야 하는데 성공함');
}

describe('프로그램 소유 credential(ADR-0006)', () => {
  it('init_credential 뒤 SAS credential의 authority == 등록부 authority PDA, signers == [attester], 주소는 그 PDA와 이름으로 계산한 것', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const [expected] = await deriveCredentialPda({ authority: c.authority, name: LOCAL_CREDENTIAL_NAME });
    expect(s.credential).toBe(expected);
    expect(s.authority).toBe(c.authority);
    const cred = await fetchCredential(c.rpc, s.credential, cfg);
    expect(cred.data.authority).toBe(c.authority);
    expect(cred.data.authority).not.toBe(c.admin.address);
    expect([...cred.data.authorizedSigners]).toEqual([c.attester]);
  });

  it('양식도 등록부 소유: credential 아래 2판 이름·판 1, layout과 칸 이름은 @ppr/core 2판 값, 멈추지 않음', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const [expected] = await deriveSchemaPda({ credential: s.credential, name: SCHEMA_NAME_V2, version: SCHEMA_VERSION });
    expect(s.schema).toBe(expected);
    const sc = await fetchSchema(c.rpc, s.schema, cfg);
    expect(sc.data.credential).toBe(s.credential);
    expect(Array.from(sc.data.layout)).toEqual(SCHEMA_LAYOUT_V2);
    expect(decodeFieldNames(sc.data.fieldNames)).toEqual(SCHEMA_FIELD_NAMES_V2);
    expect(sc.data.isPaused).toBe(false);
  });

  it('관리 열쇠로 SAS change_authorized_signers를 직접 부르면 실패하고 서명자 목록은 [attester] 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    for (const signers of [[c.admin.address], [c.attester, c.admin.address]]) {
      const ix = getChangeAuthorizedSignersInstruction({ payer: c.payerNoop, authority: c.admin, credential: s.credential, signers });
      // SAS는 credential의 권한자(등록부 authority PDA)가 아닌 열쇠를 IncorrectAuthority로 거부
      expect(await failureText(c.sendPartiallySigned([ix], c.admin))).toMatch(/Incorrect authority provided/);
    }
    expect([...(await fetchCredential(c.rpc, s.credential, cfg)).data.authorizedSigners]).toEqual([c.attester]);
  });

  it('관리 열쇠로 SAS change_schema_status를 직접 불러 양식을 멈추려 하면 실패하고 양식은 멈추지 않음', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const ix = getChangeSchemaStatusInstruction({ authority: c.admin, credential: s.credential, schema: s.schema, isPaused: true });
    expect(await failureText(c.sendIx([ix], [c.admin]))).toMatch(/Incorrect authority provided/);
    expect((await fetchSchema(c.rpc, s.schema, cfg)).data.isPaused).toBe(false);
  });

  it('init_credential·create_schema는 관리 열쇠만: 다른 열쇠는 NotAdmin(6000)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const stranger = await generateKeyPairSigner();
    const ic = getInitCredentialInstruction({ admin: stranger, payer: c.feePayer, config: c.configPda, authority: c.authority, attester: c.attester, credential: s.credential, sasProgram: SAS as never, name: LOCAL_CREDENTIAL_NAME });
    expect(hasCode(await failureText(c.sendIx([ic], [stranger])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    const [other] = await deriveSchemaPda({ credential: s.credential, name: 'ppr-doc-stranger', version: SCHEMA_VERSION });
    const cs = getCreateSchemaInstruction({
      admin: stranger, payer: c.feePayer, config: c.configPda, authority: c.authority, credential: s.credential, schema: other, sasProgram: SAS as never,
      name: 'ppr-doc-stranger', description: 'x', layout: Uint8Array.from(SCHEMA_LAYOUT_V2), fieldNames: SCHEMA_FIELD_NAMES_V2,
    });
    expect(hasCode(await failureText(c.sendIx([cs], [stranger])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    expect((await c.rpc.getAccountInfo(other, cfg).send()).value).toBeNull();
  });

  it('init_credential을 다시 부르면 실패하고 발급 권한은 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const before = await fetchCredential(c.rpc, s.credential, cfg);
    const ix = getInitCredentialInstruction({ admin: c.admin, payer: c.feePayer, config: c.configPda, authority: c.authority, attester: c.attester, credential: s.credential, sasProgram: SAS as never, name: LOCAL_CREDENTIAL_NAME });
    await failure(c.sendIx([ix], [c.admin]));
    expect((await fetchCredential(c.rpc, s.credential, cfg)).data).toEqual(before.data);
  });
});

describe('등록부 소스(ADR-0006 결정 1)', () => {
  const rsFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? rsFiles(join(dir, e.name)) : e.name.endsWith('.rs') ? [join(dir, e.name)] : []));

  it('등록부에 SAS 닫기·서명자 변경 호출 없음: 소스에 그 이름이 없고, 쓰는 SAS 명령 번호는 0·1·6뿐이며, IDL 명령은 열하나(C2: 관리 열쇠 교체·양식 교체·자산 잇기)', () => {
    const files = rsFiles(join(ROOT, 'programs/registry/src'));
    expect(files.length).toBeGreaterThan(5);
    const forbidden = /close_?attestation|close_?tokenized|change_?authorized_?signers|change_?schema_?status|closeAttestation|changeAuthorizedSigners|changeSchemaStatus/i;
    const discriminators: number[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      expect(forbidden.test(text), `${f}에 SAS 닫기·서명자 변경·양식 상태 변경이 있음`).toBe(false);
      for (const m of text.matchAll(/DISCRIMINATOR:\s*u8\s*=\s*(\d+)/g)) discriminators.push(Number(m[1]));
    }
    // SAS 명령 번호: 0 create_credential, 1 create_schema, 6 create_attestation. 2·3·7·11(멈춤·서명자 변경·닫기)은 없음
    expect(discriminators.sort((a, b) => a - b)).toEqual([0, 1, 6]);
    const idl = JSON.parse(readFileSync(join(ROOT, 'target/idl/registry.json'), 'utf8')) as { instructions: { name: string }[] };
    expect(idl.instructions.map((i) => i.name).sort()).toEqual(
      [
        'accept_admin', 'create_record', 'create_schema', 'init_config', 'init_credential', 'link_asset', 'propose_admin',
        'register_asset', 'register_issuer', 'revoke_issuer', 'set_schema',
      ],
    );
  });
});
