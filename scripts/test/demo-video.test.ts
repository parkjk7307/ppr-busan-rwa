// pnpm demo:video의 정리 부품(사용자 결정 2026-12-03, DECISIONS.md D-109)
import { describe, expect, it } from 'vitest';
import { alignWindows, bannerShare, cutPlan, fitSpeed, focusSegments, subtractIdle, planVideos, readmeText, type ReportTest } from '../lib/demo-video';

const t = (title: string, attachments: { name: string; path: string }[], status = 'passed'): ReportTest => ({ title, status, duration: 30_000, attachments });

describe('planVideos', () => {
  it('실행 순서대로 번호를 매기고 장면 이름으로 이름을 지음. 창이 둘이면 창 이름을 붙임', () => {
    const plan = planVideos([
      t('E2E-01 장면 1. 쌓인다', [{ name: 'video', path: '/r/a/video.webm' }, { name: 'still:1-3', path: '/r/a/s.png' }]),
      t('E2E-02 장면 2. 한 주기에 한 건', [{ name: 'video', path: '/r/b/video.webm' }]),
      t('E2E-05 장면 5. 찾아서 접촉한다', [
        { name: 'video:열람자-창', path: '/r/c/v1.webm' },
        { name: 'video:보유자-창', path: '/r/c/v2.webm' },
      ]),
    ]);
    expect(plan.videos.map((v) => v.file)).toEqual([
      '1-장면1-쌓인다.webm',
      '2-장면2-한-주기에-한-건.webm',
      '3-장면5-찾아서-접촉한다-열람자-창.webm',
      '3-장면5-찾아서-접촉한다-보유자-창.webm',
    ]);
    expect(plan.videos[2]).toMatchObject({ order: 3, scene: 5, window: '열람자-창', source: '/r/c/v1.webm' });
    expect(plan.stills).toEqual([{ file: '1-장면1-쌓인다-1-3.png', source: '/r/a/s.png' }]);
  });

  it('시험이 통과하지 않았거나 영상이 없으면 던짐(못 만든 것을 만든 것처럼 두지 않음)', () => {
    expect(() => planVideos([t('E2E-01 장면 1. 쌓인다', [{ name: 'video', path: '/x.webm' }], 'failed')])).toThrow(/failed/);
    expect(() => planVideos([t('E2E-01 장면 1. 쌓인다', [])])).toThrow(/영상/);
    expect(() => planVideos([t('알 수 없는 제목', [{ name: 'video', path: '/x.webm' }])])).toThrow(/장면/);
  });
});

describe('bannerShare', () => {
  it('모의 띠 색(#141820, 빗금 포함)에 가까운 화소의 비율(D 단계에서 먹색 띠로)', () => {
    // 바탕 먹색, 빗금(흰 7% 덮음), 흰 글자, 옛 노란 띠
    const px = Buffer.from([20, 24, 32, 36, 40, 48, 255, 255, 255, 253, 243, 208]);
    expect(bannerShare(px)).toBe(0.5);
    // 먹색에 가까운 다른 색(검정 #000, 청흑 잉크 #1E2B46)은 띠로 세지 않음
    expect(bannerShare(Buffer.from([0, 0, 0, 0x1e, 0x2b, 0x46]))).toBe(0);
  });
});

describe('readmeText', () => {
  it('파일별 설명, 날짜, 커밋·태그, 모의 자료, 장면 2의 ADR-0001, 다시 녹화하는 법을 담음', () => {
    const plan = planVideos([t('E2E-02 장면 2. 한 주기에 한 건', [{ name: 'video', path: '/v.webm' }])]);
    const md = readmeText({
      plan, date: '2026-12-03', commit: 'abc1234', tags: [], outDir: '산출물/시연-영상/x',
      describe: { text: 'p3-required-done-1-gabc1234', tag: 'p3-required-done', appChangedSinceTag: [] },
      durations: { '1-장면2-한-주기에-한-건.webm': 41.2 }, frames: ['1-장면2-한-주기에-한-건-프레임.png'], mp4: '시연-전체.mp4', mp4Seconds: 41.2,
    });
    for (const s of ['1-장면2-한-주기에-한-건.webm', '41.2초', '2026-12-03', 'abc1234', 'p3-required-done-1-gabc1234', '앱 코드', '모의', '시험용 체인', 'ADR-0001', 'pnpm demo:video', '시연-전체.mp4', 'hstack']) {
      expect(md).toContain(s);
    }
  });
});

describe('장면 시간표로 창 맞추기(2026-12-06 사람 속도 영상)', () => {
  it('장면 카드보다 먼저 연 창은 그만큼 앞을 자르고, 뒤에 연 창은 그만큼 앞에 빈 화면을 둠', () => {
    expect(alignWindows({ cardAt: 50_000, windows: { '': 10_000, '고객사-창': 80_000 } }, ['', '고객사-창'])).toEqual({
      '': { trim: 40, pad: 0 },
      '고객사-창': { trim: 0, pad: 30 },
    });
  });
  it('시간표가 없거나 장면 카드 시각이 없거나 창이 시간표에 없으면 자르지도 채우지도 않음', () => {
    expect(alignWindows(undefined, [''])).toEqual({ '': { trim: 0, pad: 0 } });
    expect(alignWindows({ windows: { '': 1 } }, [''])).toEqual({ '': { trim: 0, pad: 0 } });
    expect(alignWindows({ cardAt: 9_000, windows: {} }, ['x'])).toEqual({ x: { trim: 0, pad: 0 } });
  });
});

describe('cutPlan: 파일을 어디서부터 자르고 앞에 얼마나 채울지', () => {
  it('장면 카드까지 자르고, 그보다 긴 앞쪽 빈 화면(모의 띠 없음)이 있으면 그만큼 더 자르고 그 차이를 앞에 채움', () => {
    expect(cutPlan({ trim: 10, pad: 0 }, [0, 0, 1, 1], 25, 0.5)).toEqual({ cut: 10, pad: 0 });
    expect(cutPlan({ trim: 0, pad: 3 }, [0, 0, 0, 0, 1], 2, 0.5)).toEqual({ cut: 2, pad: 5 });
    expect(cutPlan({ trim: 1, pad: 0 }, [0, 0, 0, 0, 0, 0, 1], 2, 0.5)).toEqual({ cut: 3, pad: 2 });
  });
});

describe('focusSegments: 창이 둘인 장면을 지금 움직이는 창만 크게 이어 붙이기', () => {
  const wins = [
    { name: '', absStart: 1_000, duration: 100 },
    { name: '고객사-창', absStart: 21_000, duration: 60 },
  ];
  it('움직인 창이 바뀐 때마다 끊고, 파일 안의 시각(초)으로 돌려줌. 끝은 가장 늦게 끝나는 창', () => {
    const focus = [{ at: 1_000, name: '' }, { at: 30_000, name: '고객사-창' }, { at: 60_000, name: '' }];
    expect(focusSegments(focus, wins, 1)).toEqual([
      { name: '', from: 0, to: 29 },
      { name: '고객사-창', from: 9, to: 39 },
      { name: '', from: 59, to: 100 },
    ]);
  });
  it('짧은 조각(최소 초보다 짧음)은 앞 조각에 붙이고, 아직 열리지 않았거나 끝난 창은 고르지 않음', () => {
    const focus = [{ at: 1_000, name: '' }, { at: 10_000, name: '고객사-창' }, { at: 40_000, name: '고객사-창' }, { at: 40_500, name: '' }, { at: 41_000, name: '고객사-창' }];
    expect(focusSegments(focus, wins, 1.5)).toEqual([
      { name: '', from: 0, to: 20 },
      { name: '고객사-창', from: 0, to: 60 },
      { name: '', from: 80, to: 100 }, // 고객사 창이 끝나면 남은 창으로
    ]);
  });
});

describe('subtractIdle: 스크립트를 기다리는 구간을 자름', () => {
  it('조각(절대 ms)에서 쉬는 구간을 빼되 앞뒤로 margin만큼은 남기고, 너무 짧은 조각은 버림', () => {
    const segs = [{ key: 'a', a: 0, b: 10_000 }, { key: 'b', a: 10_000, b: 20_000 }];
    expect(subtractIdle(segs, [[2_000, 6_000], [9_000, 12_000]], 500, 300)).toEqual([
      { key: 'a', a: 0, b: 2_500 },
      { key: 'a', a: 5_500, b: 9_500 },
      { key: 'b', a: 11_500, b: 20_000 },
    ]);
  });
  it('쉬는 구간이 없으면 그대로', () => {
    expect(subtractIdle([{ key: 'a', a: 0, b: 5 }], [], 500, 0)).toEqual([{ key: 'a', a: 0, b: 5 }]);
  });
});

describe('fitSpeed: 목표 길이에 맞추는 빠르기', () => {
  it('목표보다 짧으면 1, 길면 비율, 상한을 넘지 않음', () => {
    expect(fitSpeed(150, 178, 1.4)).toBe(1);
    expect(fitSpeed(200, 178, 1.4)).toBeCloseTo(200 / 178);
    expect(fitSpeed(400, 178, 1.4)).toBe(1.4);
  });
});
