// 시연 영상 자막(사용자 결정 2026-12-03, DECISIONS.md D-109). 자막은 e2e에서만 쓰는 글이라 COPY에 없지만 화면 글자와 같은 규칙을 따름
import { afterEach, describe, expect, it } from 'vitest';
import { FORBIDDEN_WORDS, JARGON_WORDS, REPLACED_WORDS } from '../lib/copy-rules';
import { CAPTIONS, SCENES, caption, captionText, videoContextOptions, videoMode } from '../e2e/helpers/caption';

const all = () => [...Object.values(SCENES), ...Object.values(CAPTIONS)];

describe('시연 영상 자막', () => {
  const saved = process.env.PPR_E2E_VIDEO;
  afterEach(() => {
    if (saved === undefined) delete process.env.PPR_E2E_VIDEO;
    else process.env.PPR_E2E_VIDEO = saved;
  });

  it('쓰지 않는 말(판단으로 읽히는 말)이 글자 일부로도 없음', () => {
    for (const t of all()) expect(FORBIDDEN_WORDS.filter((w) => t.includes(w)), t).toEqual([]);
  });

  it('원래 용어(체인, 해시, nonce 등) 대신 쉬운 말만 씀', () => {
    for (const t of all()) expect(JARGON_WORDS.filter((w) => t.toLowerCase().includes(w.toLowerCase())), t).toEqual([]);
  });

  it('화면 낱말은 지금 화면의 말(DR-27, D Task 9): 바꾸기 표의 옛 낱말과 옛 상태 말이 없음', () => {
    // 자막 말 자체는 사람이 정함(DR-27, DECISIONS "사람이 정해야 함 — 자막 말"). 뜻은 그대로 두고 화면에서 바뀐 낱말만 맞춤
    const OLD_STATUS = ['승인됨', '전송함', '확정됨', '서명 기다림', '"대기"'];
    for (const t of all()) expect([...REPLACED_WORDS, ...OLD_STATUS].filter((w) => t.includes(w)), t).toEqual([]);
  });

  it('장면 2의 다른 보유자 열쇠 줄은 ADR-0001대로 거부됨을 말하고 옛 docs 말("규칙 밖으로 보임")을 쓰지 않음', () => {
    expect(CAPTIONS['2-4']).toMatch(/거부/);
    expect(CAPTIONS['2-4']).toMatch(/생기지 않/);
  });

  it('장면 3의 "일치" 줄에는 안내 문장의 뜻이 함께 있음', () => {
    expect(CAPTIONS['3-1']).toContain('내용이 사실이라는 뜻은 아닙니다');
  });

  it('captionText는 "장면 N · 제목 — 단계" 꼴', () => {
    expect(captionText(1, '1-3')).toBe(`${SCENES[1]} — ${CAPTIONS['1-3']}`);
  });

  it('PPR_E2E_VIDEO=1이 아니면 아무것도 하지 않음(페이지를 건드리지 않음)', async () => {
    delete process.env.PPR_E2E_VIDEO;
    expect(videoMode()).toBe(false);
    const untouchable = new Proxy({}, { get: () => { throw new Error('페이지를 건드림'); } });
    await expect(caption(untouchable as never, 1, '1-1')).resolves.toBeUndefined();
    expect(videoContextOptions(untouchable as never)).toEqual({});
    process.env.PPR_E2E_VIDEO = '0';
    expect(videoMode()).toBe(false);
  });

  it('PPR_E2E_VIDEO=1이면 창마다 1280×800 영상을 남기는 설정을 줌', () => {
    process.env.PPR_E2E_VIDEO = '1';
    const info = { outputPath: (...p: string[]) => `/out/${p.join('/')}` };
    expect(videoContextOptions(info as never)).toEqual({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: '/out/raw-video', size: { width: 1280, height: 800 } },
    });
  });
});
