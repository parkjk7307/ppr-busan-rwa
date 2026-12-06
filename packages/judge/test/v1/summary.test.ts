import { describe, expect, it } from 'vitest';
import { judgeAsset, recompute, toCanonicalJson, type JudgeInput, type RecordRow } from '../../src/v1';

const ATT = 'Attester1111111111111111111111111111111111';
const HOLDER = 'Holder11111111111111111111111111111111111';
const input = (o: Partial<JudgeInput> = {}): JudgeInput => ({
  asset: {
    address: 'Asset', holder: HOLDER, assetType: 1, idHash: 'h', registeredAt: 1000, versionCount: 1,
    versions: [{ startsAt: 1000, endsAt: 0, items: [{ code: 1, periodSec: 60 }] }],
  },
  records: [], holderIssuer: null, attester: ATT, duplicates: [], now: 1000 + 60 * 10 + 30, slot: 7, ...o,
});
let n = 0;
const row = (o: Partial<RecordRow> = {}): RecordRow => ({
  address: `R${n++}`, signer: ATT, item: 1, createdAt: 1600, // now(1630) 앞. 계산 시각 뒤 기록은 빠짐(3.4절)
  version: 0, period: 0, correction: 0,
  docHash: '00'.repeat(32), reason: 0, ...o,
});

describe('JDG-03', () => {
  it('TC-JDG-09: 끝난 주기 10, 유효 7, 규칙 밖 1, 끝나지 않은 주기 1', () => {
    const records = [0, 1, 2, 3, 4, 5, 6].map((p) => row({ period: p }));
    records.push(row({ period: 7, signer: HOLDER }));
    records.push(row({ period: 10 }));
    const r = judgeAsset(input({ records }));
    expect(r.items[0]).toMatchObject({ item: 1, periodSec: 60, due: 10, records: 7 });
    expect(r.outOfRule).toBe(1);
    expect(r.outOfRuleRecords).toEqual([{ record: records[7]!.address, rule: 'RULE-04' }]);
    expect(r.periods).toHaveLength(10);
    expect(r.periods[7]).toMatchObject({ record: null, createdAt: null, signer: null, hasDoc: false, corrected: false });
    expect(r.periods[0]).toMatchObject({ signer: HOLDER, hasDoc: false, endsAt: 1060 });
    expect(r.intro).toBeNull();
    expect(r.computedAt).toBe(1630); expect(r.slot).toBe(7);
  });
  it('정정: correction 0·1은 1건, corrected true, 값은 1번의 것', () => {
    const a = row({ period: 2, correction: 0, createdAt: 1500 });
    const b = row({ period: 2, correction: 1, createdAt: 1600, docHash: 'ab'.repeat(32) });
    const r = judgeAsset(input({ records: [b, a] }));
    expect(r.items[0]!.records).toBe(1);
    expect(r.periods[2]).toMatchObject({ record: b.address, createdAt: 1600, corrected: true, hasDoc: true });
    // 입력 순서와 무관(변이 검사에서 [b, a] 순서만으로는 "나중 정정 고르기"를 지워도 통과해 더함)
    expect(judgeAsset(input({ records: [a, b] })).periods[2]).toMatchObject({ record: b.address, createdAt: 1600, corrected: true, hasDoc: true });
  });
  it('약속 변경: 판 0(60초, 0~200)과 판 1(120초, 200~) now=500', () => {
    const asset = {
      address: 'A', holder: HOLDER, assetType: 1, idHash: 'h', registeredAt: 0, versionCount: 2,
      versions: [
        { startsAt: 0, endsAt: 200, items: [{ code: 1, periodSec: 60 }] },
        { startsAt: 200, endsAt: 0, items: [{ code: 1, periodSec: 120 }] },
      ],
    };
    const r = judgeAsset(input({ asset, now: 500, records: [row({ version: 0, period: 3 })] }));
    expect(r.items[0]).toMatchObject({ due: 5, periodSec: 120, records: 0 });
    expect(r.periods.map((p) => [p.version, p.index])).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1]]);
  });
  it('createdAt null: 기록 수에는 들어가고 lastRecordAt에서는 빠진다', () => {
    const r = judgeAsset(input({ records: [row({ period: 0, createdAt: null }), row({ period: 1, createdAt: 1590 }), row({ period: 2, createdAt: null })] }));
    expect(r.items[0]).toMatchObject({ records: 3, lastRecordAt: 1590 });
    const r2 = judgeAsset(input({ records: [row({ createdAt: null })] }));
    expect(r2.items[0]).toMatchObject({ records: 1, lastRecordAt: null });
  });
  it('TC-JDG-10(단위): 두 번 계산해도 같고 열쇠 순서는 3.4절과 같다', () => {
    const rec = row({ period: 0 });
    const mk = () => judgeAsset(input({ records: [rec], duplicates: [{ asset: 'D', registeredAt: 5 }] }));
    const a = toCanonicalJson(mk());
    expect(a).toBe(toCanonicalJson(mk()));
    const o = JSON.parse(a);
    expect(Object.keys(o)).toEqual(['asset', 'assetType', 'registeredAt', 'computedAt', 'slot', 'duplicates', 'items', 'outOfRule', 'outOfRuleRecords', 'periods', 'intro']);
    expect(Object.keys(o.items[0])).toEqual(['item', 'periodSec', 'due', 'records', 'lastRecordAt']);
    expect(Object.keys(o.periods[0])).toEqual(['item', 'version', 'index', 'endsAt', 'record', 'createdAt', 'signer', 'hasDoc', 'corrected', 'flags']);
    expect(a).not.toMatch(/\s/);
  });
  it('정수가 아니면 직렬화가 던진다', () => {
    const r = judgeAsset(input()); r.slot = 1.5;
    expect(() => toCanonicalJson(r)).toThrow();
  });
});

describe('빈 해시 글자(P2-R3)', () => {
  it('소문자 16진수 0 64개만 증빙 없음. base58 "1" 32개는 증빙 있음으로 본다', () => {
    const r = judgeAsset(input({ records: [row({ period: 0, docHash: '1'.repeat(32) }), row({ period: 1, docHash: '00'.repeat(32) })] }));
    expect(r.periods[0]!.hasDoc).toBe(true);
    expect(r.periods[1]!.hasDoc).toBe(false);
  });
});

describe('다시 계산 규칙(5번 3.4절: 계산 시각 뒤 기록은 뺌)', () => {
  it('createdAt > now인 기록은 세지 않음(규칙 밖에도 넣지 않음). createdAt == now는 셈, null은 셈(D-38·D-51)', () => {
    const r = judgeAsset(input({
      records: [row({ period: 0, createdAt: 1630 }), row({ period: 1, createdAt: 1631 }), row({ period: 2, createdAt: null }), row({ period: 3, signer: HOLDER, createdAt: 1700 })],
    }));
    expect(r.items[0]).toMatchObject({ due: 10, records: 2, lastRecordAt: 1630 });
    expect(r.periods[1]).toMatchObject({ record: null, createdAt: null });
    expect(r.periods[2]!.record).not.toBeNull();
    expect(r.outOfRule).toBe(0);
  });
  it('recompute(input, { computedAt, slot }) = judgeAsset(now = computedAt, slot)', () => {
    const later = input({ now: 9999, slot: 99, records: [row({ period: 0, createdAt: 1100 })] });
    const r = recompute(later, { computedAt: 1630, slot: 7 });
    expect(r.computedAt).toBe(1630);
    expect(r.slot).toBe(7);
    expect(toCanonicalJson(r)).toBe(toCanonicalJson(judgeAsset({ ...later, now: 1630, slot: 7 })));
  });
  it('서버 결과와, 나중에 읽은 입력을 서버의 computedAt으로 recompute한 결과가 글자 단위로 같음(그 사이 새 기록·정정·약속 변경)', () => {
    const early = [row({ period: 0, createdAt: 1100 }), row({ period: 1, createdAt: 1170 })];
    const server = judgeAsset(input({ now: 1630, slot: 7, records: early }));
    // 체인이 1800까지 흐름: 주기 9 기록(1665), 주기 0 정정(1690), 1700에 약속 변경(판 0 끝 1700, 판 1은 120초)
    const asset = {
      address: 'Asset', holder: HOLDER, assetType: 1, idHash: 'h', registeredAt: 1000, versionCount: 2,
      versions: [
        { startsAt: 1000, endsAt: 1700, items: [{ code: 1, periodSec: 60 }] },
        { startsAt: 1700, endsAt: 0, items: [{ code: 1, periodSec: 120 }, { code: 2, periodSec: 60 }] },
      ],
    };
    const later = input({
      asset, now: 1800, slot: 99,
      records: [...early, row({ period: 9, createdAt: 1665 }), row({ period: 0, correction: 1, createdAt: 1690 })],
    });
    expect(toCanonicalJson(recompute(later, { computedAt: server.computedAt, slot: server.slot }))).toBe(toCanonicalJson(server));
    expect(toCanonicalJson(judgeAsset(later))).not.toBe(toCanonicalJson(server));
  });
});

describe('W9 약속 변경·정정·중복(P4 Task 1)', () => {
  const T = 1000;
  it('TC-AST-03 주기 세기: 판 0(60초, 3주기 기록)과 판 1(120초)이 함께 셈', () => {
    const asset = {
      address: 'A', holder: HOLDER, assetType: 1, idHash: 'h', registeredAt: T, versionCount: 2,
      versions: [
        { startsAt: T, endsAt: T + 180, items: [{ code: 1, periodSec: 60 }] },
        { startsAt: T + 180, endsAt: 0, items: [{ code: 1, periodSec: 120 }] },
      ],
    };
    const records = [0, 1, 2].map((p) => row({ version: 0, period: p, createdAt: T + 60 * (p + 1) }));
    const r = judgeAsset(input({ asset, records, now: T + 420 }));
    expect(r.items[0]).toMatchObject({ periodSec: 120, due: 5, records: 3 });
    expect(r.periods.map((p) => [p.version, p.index, p.record !== null])).toEqual([[0, 0, true], [0, 1, true], [0, 2, true], [1, 0, false], [1, 1, false]]);
    expect(r.periods[3]).toMatchObject({ record: null, endsAt: T + 300 });
    expect(r.periods[4]!.endsAt).toBe(T + 420);
  });
  it('TC-REC-06 정정 값: 같은 주기의 순번 0(지문 A)과 순번 1(지문 B, 사유 1)이면 순번 1이 값', () => {
    const a = row({ period: 4, correction: 0, docHash: 'aa'.repeat(32), createdAt: 1500 });
    const b = row({ period: 4, correction: 1, docHash: 'bb'.repeat(32), reason: 1, createdAt: 1600 });
    const r = judgeAsset(input({ records: [a, b] }));
    expect(r.items[0]!.records).toBe(1);
    expect(r.periods[4]).toMatchObject({ record: b.address, corrected: true, hasDoc: true });
  });
  it('PF4-8 TC-JDG-11 중복: computedAt 뒤에 등록된 자산은 세지 않음(M-10과 같은 원칙)', () => {
    const duplicates = [{ asset: 'D1', registeredAt: 1500 }, { asset: 'D2', registeredAt: 1630 }, { asset: 'D3', registeredAt: 1631 }];
    const r = judgeAsset(input({ duplicates })); // now 1630
    expect(r.duplicates).toEqual([{ asset: 'D1', registeredAt: 1500 }, { asset: 'D2', registeredAt: 1630 }]);
    const before = recompute(input({ duplicates }), { computedAt: 1400, slot: 7 });
    expect(before.duplicates).toEqual([]);
    expect(toCanonicalJson(judgeAsset(input({ duplicates: duplicates.slice(0, 2) })))).toBe(toCanonicalJson(r));
  });
});
