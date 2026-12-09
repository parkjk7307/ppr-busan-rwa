/**
 * 자산 카드·자산 상세 위쪽의 "판단 재료" 세 줄(live-demo 브랜치에만, DECISIONS D-LIVE-7, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * 증권사가 연락 전에 먼저 보는 것(투자자에게 어떻게 지급하나, 권리를 어떻게 지키나)의 재료만 사실로 보임. 실제 지급 방식·보호 장치는 증권사가 정함.
 * - 돈이 나오는 곳: 자산 종류별 기본 문구(COPY.market.facts.earnsDefault, 임시값) + 정산 내역(6) 기록이 몇 달 이어졌는지
 * - 이미 걸린 권리: 담보·권리 관계(13) 서류 있음(가장 최근에 올린 달) / 없음
 * - 소유: 소유권 증빙(2) 있음 + 서류 출처 구분(lib/doc-source.ts) / 없음
 * - 없는 줄도 숨기지 않음. 모의 이력(lib/mock-history.ts)을 더해 값이 바뀌면 mock = true(화면에 "모의")
 */
import { COPY, t } from './copy';
import { docSourceText } from './doc-source';
import type { DatedUpload } from './interest';
import { kstMonth } from './market-view';

export const SETTLEMENT_DOC = 6;
export const RIGHTS_DOC = 13;
export const OWNERSHIP_DOC = 2;

/** 자산 종류별 "돈이 나오는 곳" 기본 문구(임시값, 화면 글자라 COPY에 둠) */
export const EARNS_BY_CATEGORY = COPY.market.facts.earnsDefault as Record<number, string>;

export type DocTime = { docType: number; at: number };
export type FactLine = { has: boolean; text: string };
export type FactLines = { earns: FactLine; rights: FactLine; owner: FactLine; mock: boolean };

const monthNo = (unix: number) => { const { y, m } = kstMonth(unix); return y * 12 + (m - 1); };

/** 정산 내역 기록이 가장 최근 달부터 거꾸로 이어진 달 수(한국 시각 달). 없으면 0 */
export function settlementRun(recs: readonly DocTime[]): number {
  const months = new Set(recs.filter((r) => r.docType === SETTLEMENT_DOC).map((r) => monthNo(r.at)));
  if (months.size === 0) return 0;
  let k = Math.max(...months);
  let run = 0;
  while (months.has(k)) { run++; k--; }
  return run;
}

function compute(category: number, recs: readonly DocTime[]): Omit<FactLines, 'mock'> {
  const F = COPY.market.facts;
  const earnsWord = EARNS_BY_CATEGORY[category] ?? EARNS_BY_CATEGORY[10]!;
  const run = settlementRun(recs);
  const rights = recs.filter((r) => r.docType === RIGHTS_DOC);
  const owner = recs.some((r) => r.docType === OWNERSHIP_DOC);
  let rightsText: string = F.rightsNone;
  if (rights.length) {
    const { y, m } = kstMonth(Math.max(...rights.map((r) => r.at)));
    rightsText = t(F.rightsHas, { month: `${y}-${String(m).padStart(2, '0')}` });
  }
  return {
    earns: { has: run > 0, text: t(run > 0 ? F.earnsHas : F.earnsNone, { earns: earnsWord, months: run }) },
    rights: { has: rights.length > 0, text: rightsText },
    owner: { has: owner, text: owner ? t(F.ownerHas, { source: docSourceText(OWNERSHIP_DOC) }) : F.ownerNone },
  };
}

/** 실제 기록(docTimes) + 모의 이력(없으면 null). 모의가 세 줄 가운데 하나라도 바꾸면 mock */
export function factLines(category: number, real: readonly DocTime[], mock: readonly DatedUpload[] | null): FactLines {
  const base = compute(category, real);
  const extra = (mock ?? []).filter((u) => u.docType !== undefined).map((u) => ({ docType: u.docType!, at: u.uploadedAt }));
  if (extra.length === 0) return { ...base, mock: false };
  const withMock = compute(category, [...real, ...extra]);
  const changed = (['earns', 'rights', 'owner'] as const).some((k) => withMock[k].text !== base[k].text);
  return changed ? { ...withMock, mock: true } : { ...base, mock: false };
}
