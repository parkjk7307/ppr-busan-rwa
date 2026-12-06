/**
 * 판정기 2판 체인 읽기(Task C3, ADR-0006, 설계서 5.6절): 실제 시험용 체인에 기록을 올리고 load·judge로 읽어 맞춘다.
 * 투명성(발급 권한의 권한자·서명자, 업그레이드 권한자), 문서 카운터, 잇기(linkedFrom), 해지 표시, 원본 양식으로 정정.
 * 새 열쇠만 쓴다(record.ts가 holder-2를 해지한 채 끝남, D-29). 이 파일은 record.ts 뒤, link.ts·admin.ts 앞에 돈다.
 */
import { writeFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { REVOKE_REASON, requiredDocs, sha256 } from '@ppr/core';
import { fetchAssetV2, fetchConfigV2, getLinkAssetInstruction, getRevokeIssuerInstruction, issuer2Pda, linkPda } from '@ppr/registry-client';
import { judge, load, loadAndJudge, originalRecordSchema, readTrust, type JudgeRpcV2 } from '@ppr/judge';
import { buildCorrectionIxV2 } from '../scripts/lib/records-v2';
import { COMMITMENT, ctx, newAssetV2, newHolderV2, putRecordV2, setupLocal } from './helpers';

const cfg = { commitment: COMMITMENT };
const rpcOf = (c: { rpc: unknown }) => c.rpc as unknown as JudgeRpcV2;

describe('판정기 2판 체인 읽기', () => {
  it('기록 3건: load가 기록 3건(createdAt = 자료의 체인 시각, 거래 blockTime과 2초 안), 카운터 3 → gaps 없음, 문서 요약·필수 문서, 같은 식별값의 다른 보유자 자산은 중복', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const holder = await newHolderV2(c);
    const { asset, hash } = await newAssetV2(c, holder, { tag: 'JDG-load' });
    const puts: Awaited<ReturnType<typeof putRecordV2>>[] = [];
    for (let i = 0; i < 3; i++) puts.push(await putRecordV2(c, holder, asset, 1, `load-${i}`));
    const other = await newHolderV2(c);
    const { asset: dup } = await newAssetV2(c, other, { hash });

    const input = await load(rpcOf(c), asset);
    expect(input.asset.holder).toBe(holder.address);
    expect(input.holderIssuer).toEqual({ revokedAt: 0, revokeReason: 0 });
    expect(input.records.map((r) => r.address)).toEqual(puts.map((p) => p.attestation));
    expect(input.records.map((r) => r.seq)).toEqual([0, 1, 2]);
    expect(input.records.every((r) => r.schema === s.schema && r.signer === c.attester)).toBe(true);
    input.records.forEach((r, i) => expect(Math.abs(r.createdAt - puts[i]!.blockTime), `createdAt ${r.createdAt} blockTime ${puts[i]!.blockTime}`).toBeLessThanOrEqual(2));
    expect(input.counters).toEqual([{ docType: 1, nextSeq: 3 }]);
    expect(input.duplicates.map((d) => d.asset)).toEqual([dup]);
    expect(input.now).toBeGreaterThanOrEqual(puts[2]!.blockTime - 2);

    const r = judge(input);
    expect(r.gaps).toEqual([]);
    expect(r.docs).toEqual([{ docType: 1, uploads: 3, lastAt: input.records[2]!.createdAt, corrected: 0 }]);
    expect(r.required).toEqual(requiredDocs(1).map((docType) => ({ docType, has: docType === 1 })));
    expect(r.duplicates.map((d) => d.asset)).toEqual([dup]);
    expect(r.linkedFrom).toBeNull();
    expect(r.holderRevoked).toBeNull();
  });

  it('투명성: 발급 권한의 권한자 = 등록부 authority PDA, 서명자 = [attester] → trust.ok. 업그레이드 권한자 = 관리 열쇠(시험용 체인 배포), 마지막 배포 시각 뒤의 기록에는 afterUpgrade 없음', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const config = (await fetchConfigV2(c.rpc, c.configPda, cfg)).data;
    expect(config.credential).toBe(s.credential);
    const t = await readTrust(rpcOf(c), { program: c.programId, credential: config.credential });
    expect(t).toMatchObject({ credential: s.credential, credentialAuthority: c.authority, expectedAuthority: c.authority, authorizedSigners: [c.attester], attester: c.attester, ok: true });
    expect(t.upgradeAuthority).toBe(c.admin.address);
    console.log(`trust: upgradeAuthority ${t.upgradeAuthority}, lastDeployAt ${t.lastDeployAt}`);
    if (process.env.PPR_CU_OUT) writeFileSync(process.env.PPR_CU_OUT, `trust: upgradeAuthority ${t.upgradeAuthority}, lastDeployAt ${t.lastDeployAt}\n`, { flag: 'a' });

    const holder = await newHolderV2(c);
    const { asset } = await newAssetV2(c, holder, { tag: 'JDG-trust' });
    await putRecordV2(c, holder, asset, 2);
    const r = await loadAndJudge(rpcOf(c), asset);
    expect(r.trust).toEqual(t);
    if (t.lastDeployAt !== null) expect(r.records[0]!.createdAt).toBeGreaterThanOrEqual(t.lastDeployAt);
    expect(r.records[0]!.flags).toEqual([]);
  });

  it('해지된 보유자의 자산이면 기록에 revokedSigner(열쇠 유출이면 leakDispute도), holderRevoked에 시각·사유', async () => {
    const c = await ctx();
    const holder = await newHolderV2(c);
    const { asset } = await newAssetV2(c, holder, { tag: 'JDG-revoked' });
    const put = await putRecordV2(c, holder, asset, 1);
    await c.sendIx([getRevokeIssuerInstruction({ admin: c.admin, config: c.configPda, issuer: await issuer2Pda(holder.address), reason: REVOKE_REASON.KEY_LEAKED })], [c.admin]);
    const r = await loadAndJudge(rpcOf(c), asset);
    const row = r.records.find((x) => x.address === put.attestation)!;
    expect(row.flags).toEqual(['revokedSigner', 'leakDispute']);
    expect(r.holderRevoked).toMatchObject({ reason: REVOKE_REASON.KEY_LEAKED });
    expect(r.holderRevoked!.at).toBeGreaterThan(0);
  });

  it('정정: 원본 기록의 양식(originalRecordSchema)으로 정정 1을 올리면 원본 corrected true, 문서 요약 corrected 1, 올린 수는 원본만', async () => {
    const c = await ctx();
    const s = await setupLocal();
    const holder = await newHolderV2(c);
    const { asset } = await newAssetV2(c, holder, { tag: 'JDG-corr' });
    const orig = await putRecordV2(c, holder, asset, 3);
    expect(await originalRecordSchema(rpcOf(c), orig.attestation)).toBe(s.schema);
    const corr = await buildCorrectionIxV2(c.rpc, {
      holder, payer: c.feePayer, asset, credential: s.credential, original: orig.attestation, docType: 3, seq: orig.seq, correction: 1, reason: 1,
      docHash: sha256(new TextEncoder().encode('정정본')),
    });
    expect(corr.schema).toBe(s.schema);
    await c.sendIx([corr.ix], [holder]);
    const r = await loadAndJudge(rpcOf(c), asset);
    expect(r.records.find((x) => x.address === orig.attestation)!.corrected).toBe(true);
    expect(r.records.find((x) => x.address === corr.attestation)).toMatchObject({ correction: 1, reason: 1, corrected: false });
    expect(r.docs).toEqual([{ docType: 3, uploads: 1, lastAt: expect.any(Number), corrected: 1 }]);
    expect(r.gaps).toEqual([]);
  });

  it('잇기: 새 자산의 linkedFrom = 옛 자산(옛 보유자 서명 있음/없음). 옛 자산에는 linkedFrom 없음(크기가 같은 잇기 계정이 자산·중복으로 섞이지 않음)', async () => {
    const c = await ctx();
    const oldHolder = await newHolderV2(c);
    const newHolder = await newHolderV2(c);
    const { asset: oldAsset } = await newAssetV2(c, oldHolder, { tag: 'JDG-link-old' });
    const { asset: newAsset } = await newAssetV2(c, newHolder, { tag: 'JDG-link-new' });
    await c.sendIx([getLinkAssetInstruction({
      admin: c.admin, payer: c.feePayer, config: c.configPda, oldAsset, newAsset, newHolder, newIssuer: await issuer2Pda(newHolder.address),
      oldHolder, link: await linkPda(oldAsset),
    })], [c.admin, newHolder, oldHolder]);
    const n = await loadAndJudge(rpcOf(c), newAsset);
    expect(n.linkedFrom).toEqual({ asset: oldAsset, oldHolderSigned: true });
    expect(n.duplicates).toEqual([]);
    const o = await loadAndJudge(rpcOf(c), oldAsset);
    expect(o.linkedFrom).toBeNull();
    // 잇기 계정(81바이트)은 자산이 아님
    await expect(load(rpcOf(c), await linkPda(oldAsset))).rejects.toThrow(/자산 계정을 읽지 못함/);
    expect((await fetchAssetV2(c.rpc, newAsset, cfg)).data.holder).toBe(newHolder.address);
  });
});
