import { describe, expect, it } from 'vitest';
import { judgeAsset, recompute, judgeRecord, type JudgeInput, type RecordRow } from '../../src/v1';

const ATT = 'Attester1111111111111111111111111111111111';
const HOLDER = 'Holder11111111111111111111111111111111111';
const base = (): JudgeInput => ({
  asset: {
    address: 'Asset', holder: HOLDER, assetType: 1, idHash: 'h', registeredAt: 1000, versionCount: 2,
    versions: [
      { startsAt: 1000, endsAt: 2000, items: [{ code: 1, periodSec: 60 }] },
      { startsAt: 2000, endsAt: 0, items: [{ code: 1, periodSec: 60 }, { code: 2, periodSec: 60 }] },
    ],
  },
  records: [], holderIssuer: { revokedAt: 0, revokeReason: 0 }, attester: ATT, duplicates: [], now: 3000, slot: 1,
});
const row = (o: Partial<RecordRow> = {}): RecordRow => ({
  address: 'R', signer: ATT, item: 1, createdAt: 1500, version: 0, period: 0, correction: 0, docHash: 'd', reason: 0, ...o,
});

describe('JDG-01', () => {
  it('TC-JDG-01: 가동(1)만 약속한 판에 입금(2) 기록이면 RULE-03', () => {
    expect(judgeRecord(base(), row({ item: 2, version: 0 }))).toEqual({ valid: false, rule: 'RULE-03' });
    expect(judgeRecord(base(), row({ item: 2, version: 1 }))).toEqual({ valid: true, flags: [] });
  });
  it('판 번호가 판 수 이상이면 RULE-03', () => {
    expect(judgeRecord(base(), row({ version: 2 }))).toEqual({ valid: false, rule: 'RULE-03' });
  });
  it('TC-JDG-02: signer가 attester가 아니면 RULE-04, attester면 유효', () => {
    expect(judgeRecord(base(), row({ signer: HOLDER }))).toEqual({ valid: false, rule: 'RULE-04' });
    expect(judgeRecord(base(), row())).toEqual({ valid: true, flags: [] });
  });
  it('처음 걸린 곳에서 멈춘다: version → item → signer', () => {
    expect(judgeRecord(base(), row({ version: 5, item: 2, signer: HOLDER }))).toMatchObject({ rule: 'RULE-03' });
    expect(judgeRecord(base(), row({ item: 2, signer: HOLDER }))).toMatchObject({ rule: 'RULE-03' });
  });
  it('표시: 해지 → revokedSigner, 열쇠 유출 → leakDispute 추가, null → 없음', () => {
    const a = base(); a.holderIssuer = { revokedAt: 5, revokeReason: 1 };
    expect(judgeRecord(a, row())).toEqual({ valid: true, flags: ['revokedSigner'] });
    a.holderIssuer = { revokedAt: 5, revokeReason: 2 };
    expect(judgeRecord(a, row())).toEqual({ valid: true, flags: ['revokedSigner', 'leakDispute'] });
    a.holderIssuer = { revokedAt: 0, revokeReason: 2 };
    expect(judgeRecord(a, row())).toEqual({ valid: true, flags: [] });
    a.holderIssuer = null;
    expect(judgeRecord(a, row())).toEqual({ valid: true, flags: [] });
  });
});

describe('M-10 계산 시각 뒤의 해지(P4-01, D-110)', () => {
  it('revokedAt이 now보다 뒤면 표시 없음, now와 같거나 앞이면 revokedSigner(+leakDispute)', () => {
    const a = base(); a.holderIssuer = { revokedAt: 1000, revokeReason: 2 };
    expect(judgeRecord({ ...a, now: 999 }, row())).toEqual({ valid: true, flags: [] });
    expect(judgeRecord({ ...a, now: 1000 }, row())).toEqual({ valid: true, flags: ['revokedSigner', 'leakDispute'] });
    expect(judgeRecord({ ...a, now: 1001 }, row())).toEqual({ valid: true, flags: ['revokedSigner', 'leakDispute'] });
  });
  it('recompute(computedAt = 해지 전)의 periods 표시는 빈 목록', () => {
    const a = base();
    a.holderIssuer = { revokedAt: 2500, revokeReason: 2 };
    a.records = [row({ createdAt: 1500 })];
    const r = recompute(a, { computedAt: 2499, slot: 1 });
    expect(r.periods.length).toBeGreaterThan(0);
    for (const p of r.periods) expect(p.flags).toEqual([]);
    expect(judgeAsset({ ...a, now: 3000 }).periods.find((p) => p.record)!.flags).toEqual(['revokedSigner', 'leakDispute']);
  });
});
