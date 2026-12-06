// 시연 영상의 사람 속도(e2e/helpers/human.ts). 영상 모드(PPR_E2E_VIDEO=1)에서만 페이지를 건드림
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FORBIDDEN_WORDS, JARGON_WORDS } from '../lib/copy-rules';
import { WINDOW_LABELS, cursorPath, humanize, readMs, toPayload } from '../e2e/helpers/human';

const SCENE_LABELS = ['증권사 화면', '누구나 보는 화면(로그인 없이)'];

describe('사람 속도: 계산', () => {
  it('자막을 읽는 시간은 글 길이에 따라 늘고 2초~4.5초 안', () => {
    expect(readMs('짧음')).toBe(2_000);
    expect(readMs('가'.repeat(60))).toBeGreaterThan(readMs('가'.repeat(30)));
    expect(readMs('가'.repeat(500))).toBe(4_500);
  });
  it('누구의 화면인지 붙이는 이름은 쉬운 말이고 쓰지 않는 말이 없음', () => {
    for (const t of [...Object.values(WINDOW_LABELS), ...SCENE_LABELS]) {
      expect(FORBIDDEN_WORDS.filter((w) => t.includes(w)), t).toEqual([]);
      expect(JARGON_WORDS.filter((w) => t.includes(w)), t).toEqual([]);
    }
    expect(WINDOW_LABELS['고객사-창']).toBe('고객사 화면');
    expect(WINDOW_LABELS['증권사-창']).toBe('증권사 화면');
  });
  it('커서 길은 끝점이 정확하고, 거리가 멀수록 걸음이 많고, 가운데가 곧은 선에서 살짝 휨', () => {
    const p = cursorPath({ x: 0, y: 0 }, { x: 600, y: 0 });
    expect(p.at(-1)).toEqual({ x: 600, y: 0 });
    expect(p.length).toBeGreaterThan(cursorPath({ x: 0, y: 0 }, { x: 60, y: 0 }).length);
    expect(Math.abs(p[Math.floor(p.length / 2)]!.y)).toBeGreaterThan(1);
    expect(cursorPath({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual([{ x: 5, y: 5 }]);
  });
});

describe('파일 경로를 메모리 파일로', () => {
  it('한글 이름 경로도 같은 이름·같은 바이트·종류로 바꾸고, 여럿이면 각각, 메모리 파일은 그대로', () => {
    const dir = mkdtempSync(join(tmpdir(), 'human-'));
    const p = join(dir, '보관_보고서_시연.pdf');
    writeFileSync(p, 'abc');
    expect(toPayload(p)).toEqual({ name: '보관_보고서_시연.pdf', mimeType: 'application/pdf', buffer: Buffer.from('abc') });
    expect((toPayload([p, p]) as unknown[]).length).toBe(2);
    const mem = { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') };
    expect(toPayload(mem)).toBe(mem);
  });
});

describe('영상 모드가 아니면 아무것도 하지 않음', () => {
  const saved = process.env.PPR_E2E_VIDEO;
  afterEach(() => {
    if (saved === undefined) delete process.env.PPR_E2E_VIDEO;
    else process.env.PPR_E2E_VIDEO = saved;
  });
  it('humanize가 페이지를 건드리지 않음', async () => {
    delete process.env.PPR_E2E_VIDEO;
    const untouchable = new Proxy({}, { get: () => { throw new Error('페이지를 건드림'); } });
    await expect(humanize(untouchable as never)).resolves.toBeUndefined();
  });
});
