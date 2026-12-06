/**
 * 판정기 2판의 순수 계산(체인을 읽지 않음). 서버와 브라우저가 같은 규칙을 쓴다(ADR-0006, 설계서 5.6절).
 * - 계산 시각(now)보다 뒤에 올라온 기록과 등록된 중복 자산은 그때 없었던 것으로 본다(1판 "다시 계산"과 같은 원칙).
 * - 서명자 칸이 attester가 아닌 기록은 세지 않는다(발급 권한의 서명자가 바뀐 경우. trust.ok가 false로 함께 드러남, D-C3-3).
 * - gaps(지워진 흔적)는 계산 시각과 상관없이 카운터와 체인에 남은 원본 수로 본다.
 */
import { REVOKE_REASON, requiredDocs } from '@ppr/core';
import type { DocSummary, JudgeInputV2, JudgeResultV2 } from './types-v2';

type Flag = JudgeResultV2['records'][number]['flags'][number];

const byAddress = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function requiredOf(assetType: number): number[] {
  try {
    return requiredDocs(assetType);
  } catch {
    return []; // 플랫폼 목록에 없는 자산 종류
  }
}

export function judge(input: JudgeInputV2): JudgeResultV2 {
  const { asset, now, trust } = input;
  const signed = input.records.filter((r) => r.signer === trust.attester);
  const live = signed.filter((r) => r.createdAt <= now);

  const iss = input.holderIssuer;
  const revoked = iss && iss.revokedAt > 0 && iss.revokedAt <= now ? iss : null;
  const baseFlags: Flag[] = revoked ? (revoked.revokeReason === REVOKE_REASON.KEY_LEAKED ? ['revokedSigner', 'leakDispute'] : ['revokedSigner']) : [];

  // (문서 종류, 순번)마다 가장 큰 정정 순번
  const key = (r: { docType: number; seq: number }) => `${r.docType}:${r.seq}`;
  const maxCorrection = new Map<string, number>();
  for (const r of live) maxCorrection.set(key(r), Math.max(maxCorrection.get(key(r)) ?? 0, r.correction));

  const records = [...live]
    .sort((x, y) => (x.createdAt - y.createdAt) || (x.docType - y.docType) || (x.seq - y.seq) || (x.correction - y.correction) || byAddress(x.address, y.address))
    .map(({ signer: _signer, ...r }) => {
      const flags: Flag[] = [...baseFlags];
      if (trust.lastDeployAt !== null && r.createdAt < trust.lastDeployAt) flags.push('afterUpgrade');
      return { ...r, flags, corrected: (maxCorrection.get(key(r)) ?? 0) > r.correction };
    });

  const docTypes = [...new Set(live.map((r) => r.docType))].sort((a, b) => a - b);
  const docs: DocSummary[] = docTypes.map((docType) => {
    const mine = live.filter((r) => r.docType === docType);
    const seqs = new Set(mine.filter((r) => r.correction === 0).map((r) => r.seq));
    const correctedSeqs = new Set(mine.filter((r) => r.correction > 0).map((r) => r.seq));
    return { docType, uploads: seqs.size, lastAt: Math.max(...mine.map((r) => r.createdAt)), corrected: correctedSeqs.size };
  });
  const has = new Set(docs.filter((d) => d.uploads > 0).map((d) => d.docType));

  // 지워진 흔적: 카운터의 다음 순번보다 체인에 남은 원본(정정 0)의 순번 수가 적음
  const gaps = [...input.counters]
    .sort((a, b) => a.docType - b.docType)
    .map((c) => ({ docType: c.docType, counter: c.nextSeq, found: new Set(signed.filter((r) => r.docType === c.docType && r.correction === 0 && r.seq < c.nextSeq).map((r) => r.seq)).size }))
    .filter((g) => g.found < g.counter);

  return {
    asset: asset.address, holder: asset.holder, assetType: asset.assetType, registeredAt: asset.registeredAt,
    computedAt: now, slot: input.slot,
    linkedFrom: input.linkedFrom,
    duplicates: input.duplicates.filter((d) => d.registeredAt <= now).sort((x, y) => (x.registeredAt - y.registeredAt) || byAddress(x.asset, y.asset)),
    docs,
    required: requiredOf(asset.assetType).map((docType) => ({ docType, has: has.has(docType) })),
    records,
    gaps,
    trust,
    holderRevoked: revoked ? { at: revoked.revokedAt, reason: revoked.revokeReason } : null,
    intro: null,
  };
}

/**
 * 둘러보기 목록(API-02, 화면의 체인 직접 목록)에 넣는가: 보유자가 해지되지 않았을 때만(2판 M2 판정). 해지된 보유자의 자산도
 * 주소로 열면(API-03) 그대로 판정하고 해지 사실(holderRevoked)을 보인다
 */
export function listedInMarket(r: Pick<JudgeResultV2, 'holderRevoked'>): boolean {
  return r.holderRevoked === null;
}

function int(n: number): number {
  if (!Number.isSafeInteger(n)) throw new Error(`정수가 아닌 값: ${n}`);
  return n;
}
const nint = (n: number | null) => (n === null ? null : int(n));

/** JudgeResultV2를 정해진 열쇠 차례(타입 정의 차례)·정수만·들여쓰기 없는 글자로. 서버(API-03)와 브라우저가 글자 단위로 견줌 */
export function toCanonicalJson(r: JudgeResultV2): string {
  const t = r.trust;
  return JSON.stringify({
    asset: r.asset, holder: r.holder, assetType: int(r.assetType), registeredAt: int(r.registeredAt), computedAt: int(r.computedAt), slot: int(r.slot),
    linkedFrom: r.linkedFrom ? { asset: r.linkedFrom.asset, oldHolderSigned: r.linkedFrom.oldHolderSigned } : null,
    duplicates: r.duplicates.map((d) => ({ asset: d.asset, registeredAt: int(d.registeredAt) })),
    docs: r.docs.map((d) => ({ docType: int(d.docType), uploads: int(d.uploads), lastAt: nint(d.lastAt), corrected: int(d.corrected) })),
    required: r.required.map((q) => ({ docType: int(q.docType), has: q.has })),
    records: r.records.map((x) => ({
      address: x.address, docType: int(x.docType), seq: int(x.seq), correction: int(x.correction), docHash: x.docHash, reason: int(x.reason),
      createdAt: int(x.createdAt), schema: x.schema, flags: [...x.flags], corrected: x.corrected,
    })),
    gaps: r.gaps.map((g) => ({ docType: int(g.docType), counter: int(g.counter), found: int(g.found) })),
    trust: {
      credential: t.credential, credentialAuthority: t.credentialAuthority, expectedAuthority: t.expectedAuthority,
      authorizedSigners: [...t.authorizedSigners], attester: t.attester, upgradeAuthority: t.upgradeAuthority, lastDeployAt: nint(t.lastDeployAt), ok: t.ok,
    },
    holderRevoked: r.holderRevoked ? { at: int(r.holderRevoked.at), reason: int(r.holderRevoked.reason) } : null,
    intro: r.intro,
  });
}
