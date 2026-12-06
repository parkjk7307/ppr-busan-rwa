/**
 * 계정 크기(2판, ADR-0006): 체인에 있는 계정의 크기만 읽는다. 맨 앞에는 init_config 호출자 제한 시험(빈 체인 필요).
 * ConfigV2 136, IssuerV2 154, AssetV2 81, DocCounter 78(programs/registry/src/state.rs 시험과 같음), SAS 기록 253(자료 80바이트).
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSigner } from '@solana/kit';
import { ATTESTATION_ACCOUNT_SIZE_V2, idHash, sha256 } from '@ppr/core';
import {
  ASSET_V2_SIZE,
  CONFIG_V2_SIZE,
  DOC_COUNTER_SIZE,
  ISSUER_V2_SIZE,
  REGISTRY_ERROR__NOT_ADMIN,
  asset2Pda,
  fetchConfigV2,
  fetchMaybeConfigV2,
  getInitConfigInstruction,
  getRegisterAssetInstruction,
  getRegisterIssuerInstruction,
  issuer2Pda,
} from '@ppr/registry-client';
import { buildCreateRecordIxV2 } from '../scripts/lib/records-v2';
import { COMMITMENT, ctx, failureText, initConfigIx, setupLocal, ZERO_ADDRESS } from './helpers';

const hasCode = (text: string, code: number) => text.includes(`custom program error: 0x${code.toString(16)}`) || text.includes(`"Custom":${code}`);
const cfg = { commitment: COMMITMENT };

/**
 * init_config 호출자 제한: 설정 계정이 아직 없을 때만 의미가 있으므로 이 파일이 체인 시험 중 맨 먼저 돌고
 * (tests/vitest.config.ts의 차례), 이 describe가 setupLocal()보다 앞에 있다. pnpm test:chain은 늘 빈 체인에서 시작한다.
 */
describe('설정 만들기(init_config)의 호출자', () => {
  it('업그레이드 권한자가 아닌 열쇠(holder-2)가 admin으로 부르면 NotAdmin(6000)이고 설정 계정이 안 생김', async () => {
    const c = await ctx();
    const before = await fetchMaybeConfigV2(c.rpc, c.configPda, cfg);
    expect(before.exists, '빈 체인에서 돌려야 함(pnpm test:chain). 설정 계정이 이미 있음').toBe(false);
    const stranger = c.holders[1];
    const ix = await initConfigIx(c, { credential: ZERO_ADDRESS, schema: ZERO_ADDRESS, admin: stranger });
    expect(hasCode(await failureText(c.sendIx([ix], [stranger])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    expect((await fetchMaybeConfigV2(c.rpc, c.configPda, cfg)).exists).toBe(false);
  });

  it('권한자(admin)라도 등록부가 아닌 프로그램의 ProgramData(SAS의 것)를 넘기면 NotAdmin(6000)이고 설정 계정이 안 생김', async () => {
    const c = await ctx();
    const ix = getInitConfigInstruction({
      admin: c.admin, payer: c.feePayer, config: c.configPda,
      programData: 'HqaxR5hg8yYyuM5QPiWMhSAvXGWwfDBbvthvYpqMQ73v' as never, // chain/sas-snapshot.json의 SAS ProgramData
      credential: ZERO_ADDRESS, schema: ZERO_ADDRESS,
    });
    expect(hasCode(await failureText(c.sendIx([ix], [c.admin])), REGISTRY_ERROR__NOT_ADMIN)).toBe(true);
    expect((await fetchMaybeConfigV2(c.rpc, c.configPda, cfg)).exists).toBe(false);
  });
});

describe('계정 크기(2판)', () => {
  it('ConfigV2: ["config2"] 설정 계정은 136바이트이고 관리 열쇠·발급 권한·양식이 적히고 교체 제안은 비어 있음', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const info = await c.rpc.getAccountInfo(c.configPda, { encoding: 'base64', commitment: COMMITMENT }).send();
    expect(info.value).not.toBeNull();
    expect(info.value!.owner).toBe(c.programId);
    expect(Buffer.from(info.value!.data[0], 'base64').length).toBe(CONFIG_V2_SIZE);
    expect(CONFIG_V2_SIZE).toBe(136);
    const config = await fetchConfigV2(c.rpc, c.configPda, cfg);
    expect(config.data.admin).toBe(c.admin.address);
    expect(config.data.pendingAdmin).toBe(ZERO_ADDRESS);
    expect(config.data.credential).toBe(s.credential);
    expect(config.data.schema).toBe(s.schema);
  });

  it('ConfigV2: 두 번째 init_config는 실패하고 설정은 그대로', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const before = await fetchConfigV2(c.rpc, c.configPda, cfg);
    const text = await failureText(c.sendIx([await initConfigIx(c, { credential: s.credential, schema: s.schema })], [c.admin]));
    expect(text).toMatch(/already in use/);
    expect((await fetchConfigV2(c.rpc, c.configPda, cfg)).data).toEqual(before.data);
  });

  it('IssuerV2 154, AssetV2 81, DocCounter 78, 기록 253바이트(첫 기록 한 건으로 잼)', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const holder = await generateKeyPairSigner(); // 이 시험만 쓰는 새 보유자(잔액 0, 납부는 feePayer)
    const issuer = await issuer2Pda(holder.address);
    await c.sendIx([getRegisterIssuerInstruction({ admin: c.admin, payer: c.feePayer, config: c.configPda, issuer, signer: holder.address, nameHash: new Uint8Array(32).fill(8) })], [c.admin]);
    const hash = idHash(2, `SIZE-${Date.now()}`);
    const asset = await asset2Pda(holder.address, hash);
    await c.sendIx([getRegisterAssetInstruction({ holder, payer: c.feePayer, issuer, asset, assetType: 2, idHash: hash })], [holder]);
    const r = await buildCreateRecordIxV2({ holder, payer: c.feePayer, asset, credential: s.credential, schema: s.schema, docType: 1, seq: 0, docHash: sha256(new TextEncoder().encode('모의 증빙 SIZE')) });
    await c.sendIx([r.ix], [holder]);
    const sizeOf = async (a: string, owner: string) => {
      const info = await c.rpc.getAccountInfo(a as never, { encoding: 'base64', commitment: COMMITMENT }).send();
      expect(info.value, a).not.toBeNull();
      expect(info.value!.owner).toBe(owner);
      return Buffer.from(info.value!.data[0], 'base64').length;
    };
    expect(await sizeOf(issuer, c.programId)).toBe(ISSUER_V2_SIZE);
    expect(await sizeOf(asset, c.programId)).toBe(ASSET_V2_SIZE);
    expect(await sizeOf(r.docCounter, c.programId)).toBe(DOC_COUNTER_SIZE);
    expect(await sizeOf(r.attestation, '22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG')).toBe(ATTESTATION_ACCOUNT_SIZE_V2);
    expect([ISSUER_V2_SIZE, ASSET_V2_SIZE, DOC_COUNTER_SIZE]).toEqual([154, 81, 78]);
  });
});
