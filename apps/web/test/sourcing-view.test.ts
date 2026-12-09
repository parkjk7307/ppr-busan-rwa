/**
 * 내 소싱 화면의 계산(2판 S3, 캔버스 Sourcing·Main의 종): 서버 줄 + 둘러보기 카드 + 보낸 연락 요청 → 화면 줄.
 * 판단으로 읽히는 말은 없음. 시각은 한국 시각 초까지.
 */
import { describe, it, expect } from 'vitest';
import { COPY } from '../lib/copy';
import type { ContactRequestRow } from '../lib/api';
import { toCard, type MarketCard } from '../lib/market-view';
import { MARKET_FIXTURE, kst } from './fixtures/judge-v2';
import {
  bellAria, notificationViews, pickText, toSourcingView, unreadCount, type NotificationItem, type SourcingData,
} from '../lib/sourcing-view';

const cards: MarketCard[] = MARKET_FIXTURE.map((e) => toCard(e.result, e.meta, null));
const [c0, c1, c2] = cards as [MarketCard, MarketCard, MarketCard];
const req = (p: Partial<ContactRequestRow>): ContactRequestRow => ({
  id: 1, asset: c0.asset, requester: 'acct', memo: null, status: 'pending', createdAt: kst('2026-12-03 10:12:40'), decidedAt: null, hasEncKey: true, handoff: null, ...p,
});

describe('toSourcingView', () => {
  const data: SourcingData = {
    saved: [
      { asset: c0.asset, newDocs: 2, lastUploadAt: kst('2026-12-04 10:12:31'), watching: true },
      { asset: c1.asset, newDocs: 0, lastUploadAt: null, watching: false },
    ],
    contacting: [
      { asset: c0.asset, newDocs: 2, lastUploadAt: kst('2026-12-04 10:12:31'), watching: true, contact: 'bundle' },
      { asset: c2.asset, newDocs: 0, lastUploadAt: null, watching: true, contact: 'sent' },
    ],
    past: [{ asset: c1.asset, newDocs: 0, lastUploadAt: null, watching: false, memo: '구조가 달라서', excludedAt: kst('2026-11-24 11:30:05') }],
  };
  const requests = [
    req({ id: 5, asset: c0.asset, status: 'approved', decidedAt: kst('2026-12-04 16:05:12'), contact: '박OO 055-000-0000', handoff: { state: 'uploaded', uploadedAt: kst('2026-12-05 11:20:37'), expiresAt: kst('2026-12-12 11:20:37') } }),
    req({ id: 6, asset: c2.asset, createdAt: kst('2026-12-05 09:41:03') }),
  ];
  const v = toSourcingView({ data, cards, requests });

  it('저장함 줄: 카드의 이름·종류·고객사를 붙이고, 새 문서·마지막 올림·알림 글자', () => {
    expect(v.saved).toHaveLength(2);
    expect(v.saved[0]).toMatchObject({
      asset: c0.asset, name: c0.name, short: c0.short, newText: '새 문서 2건', lastText: '마지막 올림 2026-12-04 10:12:31', watching: true, alertText: COPY.sourcing.alertOn,
    });
    expect(v.saved[1]).toMatchObject({ newText: COPY.sourcing.noNew, lastText: COPY.sourcing.noUpload, watching: false, alertText: COPY.sourcing.alertOff });
    expect(v.saved[0]!.hasNew).toBe(true);
    expect(v.saved[1]!.hasNew).toBe(false);
  });

  it('연락 중 줄: 상태 글자·시간순 설명·수락 뒤 연락 방법, 답을 기다리는 줄은 연락 방법 없음', () => {
    const [pack, sent] = v.contacts as [typeof v.contacts[number], typeof v.contacts[number]];
    expect(pack.statusText).toBe(COPY.sourcing.contactStatus.bundle);
    expect(pack.timeline).toBe('요청 보냄 2026-12-03 10:12:40 · 받아 줬어요 2026-12-04 16:05:12 · 꾸러미 도착 2026-12-05 11:20:37');
    expect(pack.contactText).toBe('박OO 055-000-0000');
    expect(pack.requestId).toBe(5);
    expect(sent.statusText).toBe(COPY.sourcing.contactStatus.sent);
    expect(sent.timeline).toBe('요청 보냄 2026-12-05 09:41:03 · 고객사의 답을 기다려요');
    expect(sent.contactText).toBeNull();
  });

  it('받아 줬지만 꾸러미가 아직 없으면 "꾸러미는 준비 중이에요"', () => {
    const w = toSourcingView({
      data: { saved: [], past: [], contacting: [{ asset: c0.asset, newDocs: 0, lastUploadAt: null, watching: true, contact: 'accepted' }] }, cards,
      requests: [req({ id: 9, status: 'approved', decidedAt: kst('2026-11-28 10:15:44'), contact: 'x', hasEncKey: false })],
    });
    expect(w.contacts[0]!.timeline).toBe('요청 보냄 2026-12-03 10:12:40 · 받아 줬어요 2026-11-28 10:15:44 · 꾸러미는 준비 중이에요');
  });

  it('연락 중 줄의 세 역(보냈어요 → 받아 줬어요 → 꾸러미 받았어요): 지난 역은 done과 그때, 남은 역은 기다리는 말(D-LIVE-24)', () => {
    const [pack, sent] = v.contacts as [typeof v.contacts[number], typeof v.contacts[number]];
    expect(pack.steps).toEqual([
      { key: 'sent', label: COPY.sourcing.contactStatus.sent, done: true, text: '요청 보냄 2026-12-03 10:12:40' },
      { key: 'accepted', label: COPY.sourcing.contactStatus.accepted, done: true, text: '받아 줬어요 2026-12-04 16:05:12' },
      { key: 'bundle', label: COPY.sourcing.contactStatus.bundle, done: true, text: '꾸러미 도착 2026-12-05 11:20:37' },
    ]);
    expect(sent.steps.map((x) => x.done)).toEqual([true, false, false]);
    expect(sent.steps[1]!.text).toBe(COPY.sourcing.tlWaiting);
    expect(sent.steps[2]!.text).toBe('');
    // 세 역의 글을 이으면 기존 시간순 설명과 같음
    for (const c of v.contacts) expect(c.steps.map((x) => x.text).filter(Boolean).join(' · ')).toBe(c.timeline);
  });

  it('받아 줬지만 꾸러미가 아직 없으면 셋째 역은 done이 아니고 "꾸러미는 준비 중이에요"', () => {
    const w = toSourcingView({
      data: { saved: [], past: [], contacting: [{ asset: c0.asset, newDocs: 0, lastUploadAt: null, watching: true, contact: 'accepted' }] }, cards,
      requests: [req({ id: 9, status: 'approved', decidedAt: kst('2026-11-28 10:15:44'), contact: 'x', hasEncKey: false })],
    });
    expect(w.contacts[0]!.steps.map((x) => x.done)).toEqual([true, true, false]);
    expect(w.contacts[0]!.steps[2]!.text).toBe(COPY.sourcing.tlBundlePending);
  });

  it('줄마다 자산 종류 번호(노선 색 표시에 씀), 카드에 없는 자산은 null', () => {
    expect(v.saved[0]!.category).toBe(c0.category);
    const w = toSourcingView({ data: { saved: [{ asset: 'ZZZZ1111xxxxyyyy2222', newDocs: 0, lastUploadAt: null, watching: false }], contacting: [], past: [] }, cards, requests: [] });
    expect(w.saved[0]!.category).toBeNull();
  });

  it('지난 업체 줄: 제외한 때와 나만 보는 메모', () => {
    expect(v.past[0]).toMatchObject({ outAtText: '제외한 때 2026-11-24 11:30:05', memo: '구조가 달라서' });
  });

  it('탭 개수', () => {
    expect(v.counts).toEqual({ saved: 2, contacting: 2, past: 1 });
  });

  it('카드에 없는 자산(목록에서 빠짐)도 줄은 지키고 주소 줄임만 보임', () => {
    const w = toSourcingView({ data: { saved: [{ asset: 'ZZZZ1111xxxxyyyy2222', newDocs: 0, lastUploadAt: null, watching: false }], contacting: [], past: [] }, cards, requests: [] });
    expect(w.saved[0]!.name).toBe('ZZZZ…2222');
  });

  it('줄에 판단으로 읽히는 말이 없다', () => {
    const text = JSON.stringify(v);
    for (const w of ['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점']) expect(text).not.toContain(w);
  });
});

describe('비교 고르기 안내', () => {
  it('0곳·1곳·2~3곳', () => {
    expect(pickText(0)).toBe(COPY.sourcing.pick0);
    expect(pickText(1)).toContain('한 곳 더');
    expect(pickText(2)).toBe('2곳 골랐어요');
    expect(pickText(3)).toBe('3곳 골랐어요');
  });
});

describe('알림(종)', () => {
  const items: NotificationItem[] = [
    { asset: c0.asset, docType: 4, at: kst('2026-12-05 17:30:00'), read: false },
    { asset: c1.asset, docType: 99, at: kst('2026-12-04 10:12:31'), read: true },
  ];
  it('누가·무엇·시각·새 알림 표시(색만이 아니라 글자)', () => {
    const v = notificationViews(items, cards);
    expect(v[0]).toMatchObject({ who: `${c0.holderName ?? COPY.market.holderUnknown} · ${c0.name}`, time: '2026-12-05 17:30:00', isNew: true, newText: COPY.sourcing.bellNew });
    // 와이어플로우 "증권사 알림 펼침"(D-LIVE-30): 줄 머리에 자산 종류 표시와 자산 이름, 오른쪽에 월-일 시:분:초
    expect(v[0]).toMatchObject({ name: c0.name, category: c0.category, shortTime: '12-05 17:30:00' });
    expect(v[0]!.what).toContain(COPY.market.docTypes[4]);
    expect(v[1]).toMatchObject({ isNew: false, newText: '' });
    expect(v[1]!.what).toContain(COPY.market.customDoc);
  });
  it('안 읽은 수와 종의 이름(aria)', () => {
    expect(unreadCount(items)).toBe(1);
    expect(bellAria(1)).toBe('알림, 새 알림 1건');
    expect(bellAria(0)).toBe('알림, 새 알림 없음');
  });
});

describe('최종 검토 Minor 7: 새 문서 수·마지막 올림은 공개 장부의 기록으로 셈(서버 표 대신)', () => {
  it('기준 시각(since) 뒤의 원본만 새 문서(고쳐 올리기는 세지 않음), 마지막 올림은 기록의 가장 늦은 시각. 기록을 못 받은 자산은 서버 값 그대로', () => {
    const since = kst('2026-12-03 00:00:00');
    const data: SourcingData = {
      saved: [
        { asset: c0.asset, newDocs: 9, lastUploadAt: kst('2026-12-09 00:00:00'), watching: true, since },
        { asset: c1.asset, newDocs: 4, lastUploadAt: kst('2026-12-01 00:00:00'), watching: false, since },
      ],
      contacting: [], past: [],
    };
    const records = new Map([[c0.asset, [
      { createdAt: kst('2026-12-02 10:00:00'), correction: 0 }, // 기준 앞
      { createdAt: kst('2026-12-03 10:00:00'), correction: 0 },
      { createdAt: kst('2026-12-04 10:00:00'), correction: 1 }, // 고쳐 올리기
      { createdAt: kst('2026-12-05 10:00:00'), correction: 0 },
    ]]]);
    const v = toSourcingView({ data, cards, requests: [], records });
    expect(v.saved[0]).toMatchObject({ newDocs: 2, newText: COPY.sourcing.newDocs.replace('{count}', '2') });
    expect(v.saved[0]!.lastText).toContain('2026-12-05 10:00:00');
    expect(v.saved[1]).toMatchObject({ newDocs: 4 });
    expect(v.saved[1]!.lastText).toContain('2026-12-01 00:00:00');
  });
});
