/**
 * 자산 하나 심기(seed.ts에서 옮김, live-wind.ts도 같이 씀, D-LIVE-15). 몇 번을 돌려도 같은 결과(이미 있는 등록·문서는 건너뜀).
 * 자산 등록(API-01) → 소개 칸 → 문서마다 create_record(API-01, 기간 표시 함께). 원본 파일·소금·증빙 꾸러미는 seed-files/<cluster>/에만.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Address } from '@solana/kit';
import { DOC_TYPE, buildBundleV2, docHash, fromHex, idHash, newSalt, toHex, type BundleEntryMetaV2 } from '@ppr/core';
import { asset2Pda, fetchMaybeAssetV2, getRegisterAssetInstruction, issuer2Pda } from '@ppr/registry-client';
import { fetchMaybeAttestation } from 'sas-lib';
import { COMMITMENT, type getRpc } from './env';
import type { loadOrCreateKeyFile } from './keys';
import type { relayHttp } from './relay-http';
import { buildCreateRecordIxV2, nextSeq, recordAttestationV2 } from './records-v2';
import { mockDocFile, planDocUploads, type PlanAssetV2 } from './seed-plan-v2';
import { holderTx, type feePayerNoop } from './seed-v2';
import type { AddressesV2 } from './setup';

const log = (s: string) => console.log(s);
export const docName = (d: { docType?: number; customName?: string }) => d.customName ?? DOC_TYPE.find((x) => x.code === d.docType)?.label ?? String(d.docType);

export type SeedOut = {
  version: 2; cluster: string;
  holders: { company: string; email: string; signer: string }[];
  assets: { address: string; holder: string; category: number; name: string; rawId: string; bundle: string }[];
  records: { asset: string; docType: number; seq: number; correction: number; attestation: string; fileName: string; period: string }[];
};

export async function seedAsset(c: {
  rpc: ReturnType<typeof getRpc>; relay: ReturnType<typeof relayHttp>; token: string; key: Awaited<ReturnType<typeof loadOrCreateKeyFile>>;
  payer: ReturnType<typeof feePayerNoop>; a: AddressesV2; p: PlanAssetV2; filesDir: string; out: SeedOut;
  /** 소금을 정해진 식으로(라이브 데모 자동 준비, D-LIVE-16). 없으면 저장된 소금 또는 새 소금 */
  saltFor?: (attestation: string) => Uint8Array;
}) {
  const { rpc, relay, token, key, payer, a, p } = c;
  const hash = idHash(p.category, p.rawId);
  const asset = await asset2Pda(key.address, hash);
  if (!(await fetchMaybeAssetV2(rpc, asset, { commitment: COMMITMENT })).exists) {
    const ix = getRegisterAssetInstruction({ holder: key, payer, issuer: await issuer2Pda(key.address), asset, assetType: p.category, idHash: hash });
    await relay.relay(await holderTx(rpc, payer, [ix], 'registerAsset'));
    log(`  자산 ${p.name}: 등록함(${asset})`);
  } else log(`  자산 ${p.name}: 이미 등록됨(${asset})`);
  await relay.putIntro(token, asset, { name: p.name, region: p.region, category: p.category, howItEarns: p.howItEarns, intro: p.intro });

  // 직접 입력 문서 번호(같은 이름이면 같은 번호)
  const custom: Record<string, number> = {};
  for (const d of p.docs) if (d.customName && custom[d.customName] === undefined) custom[d.customName] = (await relay.docLabel(token, asset, d.customName)).docType;
  const types = [...new Set(p.docs.map((d) => d.docType ?? custom[d.customName!]!))];
  const counters: Record<number, number> = {};
  for (const t of types) counters[t] = await nextSeq(rpc, asset, t);
  const at = { credential: a.credential, schema: a.schema };
  const exists = async (addr: Address) => (await fetchMaybeAttestation(rpc, addr, { commitment: COMMITMENT })).exists;

  // 올릴 것: 원본은 카운터 뒤만, 고쳐 올리기는 체인에 없는 것만. 파일·소금은 다시 돌려도 같은 파일(소금은 저장된 것)
  const planned = planDocUploads(p.docs, { counters, corrections: {} }, custom);
  const all = planDocUploads(p.docs, { counters: {}, corrections: {} }, custom);
  const entries: { meta: BundleEntryMetaV2; bytes: Uint8Array }[] = [];
  for (const u of all) {
    const d = p.docs[u.index]!;
    const { attestation, nonce } = await recordAttestationV2(at, asset, key.address, u.docType, u.seq, u.correction);
    const file = mockDocFile(p.name, docName(d), d.period, u.correction);
    const saltFile = join(c.filesDir, `${attestation}.json`);
    const salt = c.saltFor ? c.saltFor(attestation) : existsSync(saltFile) ? fromHex((JSON.parse(readFileSync(saltFile, 'utf8')) as { salt: string }).salt) : newSalt();
    const dh = docHash(salt, file);
    const todo = planned.some((x) => x.index === u.index) && !(await exists(attestation));
    if (todo) {
      writeFileSync(saltFile, JSON.stringify({ salt: toHex(salt), fileName: d.fileName, fileBase64: Buffer.from(file).toString('base64') }) + '\n'); // 보내기 전에 둠
      const r = u.correction === 0
        ? await buildCreateRecordIxV2({ holder: key, payer, asset, credential: a.credential, schema: a.schema, docType: u.docType, seq: u.seq, docHash: dh })
        : await buildCreateRecordIxV2({ holder: key, payer, asset, credential: a.credential, schema: a.schema, docType: u.docType, seq: u.seq, docHash: dh, correction: u.correction, reason: d.reason ?? 1 });
      await relay.relay(await holderTx(rpc, payer, [r.ix], 'createRecord'), d.period || undefined);
      log(`    ${docName(d)}${u.correction ? ' 고친 판' : ''} ${d.period}: 올림(${attestation})`);
    } else if (!c.saltFor && !existsSync(saltFile)) {
      log(`    ${docName(d)} ${d.period}: 체인에는 있으나 이 컴퓨터에 소금이 없음(꾸러미에서 뺌)`);
      continue;
    }
    entries.push({
      meta: { asset, docType: u.docType, seq: u.seq, correction: u.correction, signer: key.address, nonce: toHex(nonce), salt: toHex(salt), fileName: d.fileName, fileSize: file.length, docHash: toHex(dh), period: d.period },
      bytes: file,
    });
    c.out.records.push({ asset, docType: u.docType, seq: u.seq, correction: u.correction, attestation, fileName: d.fileName, period: d.period });
  }
  // 자산 하나의 증빙 꾸러미(시연에서 받은 꾸러미·공개 대조에 씀). 이 컴퓨터에만
  const bundle = join(c.filesDir, 'bundles', `${asset}.zip`);
  writeFileSync(bundle, buildBundleV2(entries));
  c.out.assets.push({ address: asset, holder: key.address, category: p.category, name: p.name, rawId: p.rawId, bundle: `seed-files/${a.cluster}/bundles/${asset}.zip` });
}

