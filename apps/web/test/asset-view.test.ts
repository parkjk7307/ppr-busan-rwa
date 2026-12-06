/**
 * 자산 상세의 계산(lib/asset-view.ts, 2판 S2, 설계서 6.3, 캔버스 Asset).
 * - 기본 필수 문서는 requiredDocs(종류) 차례. 문서 종류별 줄, 달력 격자, 기록마다 "Solana에서 확인 ↗"(개발망 탐색기).
 * - 투명성 안내는 사실만: 관리 권한이 바뀜(trust.ok false), 지워진 흔적(gaps), 기록 뒤 프로그램이 바뀜(afterUpgrade).
 */
import { describe, it, expect } from 'vitest';
import { requiredDocs } from '@ppr/core';
import type { JudgeResultV2 } from '@ppr/judge';
import { COPY, t } from '../lib/copy';
import { toAssetDetail, calendarWeeks, reconcileWithChain, type ExplorerEnv } from '../lib/asset-view';
import { formatKst } from '@ppr/core';
import { shortAddr } from '../lib/format';
import { WEB_CONFIG } from '../lib/config';
import { FIXTURE_NOW, MARKET_FIXTURE, kst } from './fixtures/judge-v2';

const DEVNET: ExplorerEnv = { cluster: 'devnet', rpcUrl: 'https://api.devnet.solana.com' };
const LOCAL = { cluster: 'localnet', rpcUrl: 'http://127.0.0.1:8899' } satisfies ExplorerEnv;
const base = MARKET_FIXTURE[0]!;
const view = (o: Partial<JudgeResultV2> = {}, env = DEVNET) => toAssetDetail({ ...base.result, ...o }, base.meta, null, env);

describe('자산 상세(toAssetDetail)', () => {
  it('required 순서는 requiredDocs 순(판정 결과의 차례와 무관)', () => {
    const shuffled = [...base.result.required].reverse();
    const v = view({ required: shuffled });
    expect(v.required.map((r) => r.docType)).toEqual(requiredDocs(base.result.assetType));
    expect(v.required.every((r) => r.has)).toBe(true);
    expect(v.required[0]!.label).toBe(COPY.market.docTypes[1]);
    // 마지막으로 올린 때(한국 시각 날짜)
    expect(v.required.find((r) => r.docType === 4)!.lastAt).toBe(kst('2026-12-04 10:12:31'));
    // 필수 목록 밖에서 더 올린 문서: 정산 내역(6)
    expect(v.extraDocs.map((d) => d.docType)).toEqual([6]);
  });

  it('gaps가 있으면 사실 안내(문서 이름, 올린 차례 수, 읽은 기록 수)', () => {
    expect(view().notices.filter((n) => n.kind === 'gap')).toEqual([]);
    const v = view({ gaps: [{ docType: 4, counter: 13, found: 12 }] });
    const gap = v.notices.find((n) => n.kind === 'gap');
    expect(gap?.text).toBe(t(COPY.market.gapNotice, { doc: COPY.market.docTypes[4], counter: 13, found: 12 }));
  });

  it('trust.ok false 안내: 맨 앞에 "이 기록 장부의 관리 권한이 바뀌었어요"', () => {
    expect(view().notices.some((n) => n.kind === 'trust')).toBe(false);
    const v = view({ trust: { ...base.result.trust, ok: false, credentialAuthority: 'Other1111111111111111111111111111111111111' } });
    expect(v.notices[0]).toMatchObject({ kind: 'trust', text: COPY.market.trustChanged });
    expect(COPY.market.trustChanged).toBe('이 기록 장부의 관리 권한이 바뀌었어요');
  });

  it('afterUpgrade 기록 표시: 그 기록에만 "이 기록 뒤에 프로그램이 바뀌었어요"', () => {
    const recs = base.result.records.map((r, i) => (i === 3 ? { ...r, flags: ['afterUpgrade' as const] } : r));
    const v = view({ records: recs });
    const target = recs[3]!.address;
    const shown = v.records.find((r) => r.address === target)!;
    expect(shown.notes).toEqual([COPY.market.afterUpgrade]);
    expect(v.records.filter((r) => r.address !== target).every((r) => r.notes.length === 0)).toBe(true);
    expect(COPY.market.afterUpgrade).toBe('이 기록 뒤에 프로그램이 바뀌었어요');
  });

  it('탐색기 링크 cluster: 개발망은 cluster=devnet, 시험용 장부는 custom&customUrl', () => {
    const rec = base.result.records[0]!.address;
    const dev = view().records.find((r) => r.address === rec)!;
    expect(dev.explorer).toBe(`https://explorer.solana.com/address/${rec}?cluster=devnet`);
    const loc = view({}, LOCAL).records.find((r) => r.address === rec)!;
    expect(loc.explorer).toBe(`https://explorer.solana.com/address/${rec}?cluster=custom&customUrl=${encodeURIComponent(LOCAL.rpcUrl)}`);
  });

  it('기록은 최근 것부터, 주소·지문은 앞 4자와 뒤 4자, 문서 종류별 차례(seq)', () => {
    const v = view();
    for (let i = 1; i < v.records.length; i++) expect(v.records[i - 1]!.createdAt >= v.records[i]!.createdAt).toBe(true);
    const r0 = v.records[0]!;
    expect(r0.short).toMatch(/^.{4}….{4}$/);
    expect(r0.shortHash).toMatch(/^[0-9a-f]{4}…[0-9a-f]{4}$/);
    expect(r0.docType).toBe(4);
    expect(r0.seq).toBe(13);
  });

  it('문서 종류별 줄: 필수 차례 다음 그 밖, 3건 이상이면 달 칸, 아니면 올린 날 목록', () => {
    const v = view();
    expect(v.docRows.map((d) => d.docType)).toEqual([1, 2, 3, 7, 8, 4, 10, 6]);
    const insp = v.docRows.find((d) => d.docType === 4)!;
    expect(insp.count).toBe(13);
    expect(insp.strip?.run).toBe(12);
    const own = v.docRows.find((d) => d.docType === 2)!;
    expect(own.strip).toBeNull();
    expect(own.dates).toEqual([kst('2025-10-20 10:00:10')]);
  });

  it('보유자 이름·소개·어떻게 돈이 되나요는 고객사가 쓴 글 그대로, 없으면 null', () => {
    const v = view();
    expect(v.card.howItEarns).toBe(base.meta.howItEarns);
    expect(v.intro).toBe(base.result.intro);
    const none = toAssetDetail(MARKET_FIXTURE[7]!.result, MARKET_FIXTURE[7]!.meta, null, DEVNET);
    expect(none.card.howItEarns).toBeNull();
    expect(none.intro).toBeNull();
  });

  it('해지된 보유자·이어진 자산·같은 식별값도 사실 안내', () => {
    const v = view({ holderRevoked: { at: kst('2026-11-01 10:00:00'), reason: 1 }, linkedFrom: { asset: MARKET_FIXTURE[1]!.result.asset, oldHolderSigned: false }, duplicates: [{ asset: MARKET_FIXTURE[2]!.result.asset, registeredAt: 1 }] });
    expect(v.notices.map((n) => n.kind)).toEqual(['holderRevoked', 'linked', 'duplicates']);
    expect(v.notices[1]).toMatchObject({ link: MARKET_FIXTURE[1]!.result.asset });
  });
});

describe('달력(calendarWeeks)', () => {
  it('최근 26주, 주는 월요일부터, 마지막 주에 오늘이 있음. 칸의 단계는 그날 올린 건수(0, 1, 2 이상)', () => {
    const weeks = calendarWeeks(base.result.records, FIXTURE_NOW, null);
    expect(weeks).toHaveLength(26);
    expect(weeks.every((w) => w.days.length === 7)).toBe(true);
    const days = weeks.flatMap((w) => w.days);
    expect(days.at(-1)!.date).toBe('2026-12-06');
    expect(days.find((d) => d.date === '2026-12-04')!.count).toBe(1);
    expect(days.find((d) => d.date === '2026-12-05')!.count).toBe(0);
    // 문서 종류로 거르면 그 종류만 셈
    const only6 = calendarWeeks(base.result.records, FIXTURE_NOW, 6).flatMap((w) => w.days);
    expect(only6.find((d) => d.date === '2026-12-04')!.count).toBe(0);
    expect(only6.find((d) => d.date === '2026-12-03')!.count).toBe(1);
  });
});

describe('최종 검토 I-3: 규칙을 바꿀 수 있는 열쇠와 마지막으로 바뀐 때를 사실로 보임(설계서 5.6)', () => {
  it('업그레이드 권한자 앞 4자…뒤 4자 + (1개), 마지막 배포 시각 한국 시각, 등록부 프로그램의 탐색기 링크', () => {
    const v = view();
    const tr = base.result.trust;
    expect(v.upgrade).toEqual({
      authority: tr.upgradeAuthority, text: t(COPY.market.upgradeKeyValue, { short: shortAddr(tr.upgradeAuthority!) }),
      lastDeployAt: tr.lastDeployAt, timeText: formatKst(tr.lastDeployAt!),
      explorer: `https://explorer.solana.com/address/${WEB_CONFIG.addresses.program}?cluster=devnet`,
    });
    expect(v.upgrade.text).toMatch(/^[1-9A-HJ-NP-Za-km-z]{4}…[1-9A-HJ-NP-Za-km-z]{4} \(1개\)$/);
  });

  it('권한자가 없으면(묶였음) "없어요", 시각을 읽지 못했으면 "알 수 없어요"', () => {
    const v = view({ trust: { ...base.result.trust, upgradeAuthority: null, lastDeployAt: null } });
    expect(v.upgrade).toMatchObject({ authority: null, text: COPY.market.upgradeKeyNone, lastDeployAt: null, timeText: COPY.market.upgradeTimeUnknown });
  });
});

describe('최종 검토 I-5: 브라우저가 공개 장부에서 직접 다시 읽은 투명성 값으로 서버 값을 확인(reconcileWithChain)', () => {
  const server = base.result;
  it('체인 값을 읽지 못하면 서버 값 그대로(unchecked), 같으면 same', () => {
    expect(reconcileWithChain(server, null)).toEqual({ result: server, check: 'unchecked' });
    const chain = { ...server, computedAt: server.computedAt + 5, records: [...server.records] };
    expect(reconcileWithChain(server, chain)).toEqual({ result: server, check: 'same' });
  });

  it('서버가 관리 권한·지워진 흔적·바꿀 수 있는 열쇠를 숨기면 differs: 공개 장부 값으로 바꾸고 맨 앞에 사실 안내', () => {
    const chain: JudgeResultV2 = {
      ...server,
      trust: { ...server.trust, ok: false, upgradeAuthority: 'Other1111111111111111111111111111111111111', lastDeployAt: server.trust.lastDeployAt! + 60 },
      gaps: [{ docType: 4, counter: 13, found: 12 }],
    };
    const r = reconcileWithChain(server, chain);
    expect(r.check).toBe('differs');
    expect(r.result.trust).toEqual(chain.trust);
    expect(r.result.gaps).toEqual(chain.gaps);
    expect(r.result.records).toBe(server.records);
    const v = toAssetDetail(r.result, base.meta, null, DEVNET, r.check);
    expect(v.notices.map((n) => n.kind)).toEqual(['chainDiffers', 'trust', 'gap']);
    expect(v.notices[0]!.text).toBe(COPY.market.chainDiffers);
    expect(v.chainCheck).toBe('differs');
    expect(v.upgrade.authority).toBe('Other1111111111111111111111111111111111111');
    // gaps만 달라도 differs(차례가 달라도 같은 내용이면 same)
    expect(reconcileWithChain(server, { ...server, gaps: [{ docType: 2, counter: 3, found: 1 }] }).check).toBe('differs');
    const two = [{ docType: 2, counter: 3, found: 1 }, { docType: 4, counter: 2, found: 1 }];
    expect(reconcileWithChain({ ...server, gaps: two }, { ...server, gaps: [...two].reverse() }).check).toBe('same');
    expect(view().chainCheck).toBe('unchecked');
  });

  it('재검토 N-1: 한쪽이 마지막 배포 시각을 읽지 못했으면(null) 그 칸은 견주지 않음 — 거짓 "달라요"가 뜨지 않음', () => {
    const chainNoTime: JudgeResultV2 = { ...server, trust: { ...server.trust, lastDeployAt: null } };
    expect(reconcileWithChain(server, chainNoTime)).toEqual({ result: server, check: 'same' });
    const serverNoTime: JudgeResultV2 = { ...server, trust: { ...server.trust, lastDeployAt: null } };
    expect(reconcileWithChain(serverNoTime, server).check).toBe('same');
    // 다른 칸이 달라 공개 장부 값으로 바꿀 때도, 공개 장부가 시각을 못 읽었으면 서버 시각을 지우지 않음
    const r = reconcileWithChain(server, { ...chainNoTime, trust: { ...chainNoTime.trust, ok: false } });
    expect(r.check).toBe('differs');
    expect(r.result.trust.ok).toBe(false);
    expect(r.result.trust.lastDeployAt).toBe(server.trust.lastDeployAt);
    // 둘 다 읽었는데 다르면 그대로 differs
    expect(reconcileWithChain(server, { ...server, trust: { ...server.trust, lastDeployAt: server.trust.lastDeployAt! + 60 } }).check).toBe('differs');
  });
});
