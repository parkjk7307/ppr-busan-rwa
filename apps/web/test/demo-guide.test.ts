/** 라이브 데모 안내(live-demo 브랜치, DECISIONS D-LIVE-4): 실제 흐름과 데모 흐름, 데모 계정 */
import { describe, it, expect } from 'vitest';
import { COPY } from '../lib/copy';

describe('COPY.demo', () => {
  it('실제·데모 흐름 표는 줄마다 단계·실제·데모 세 칸', () => {
    expect(COPY.demo.flowHead).toHaveLength(3);
    expect(COPY.demo.flowRows.length).toBeGreaterThanOrEqual(8);
    for (const r of COPY.demo.flowRows) expect(r).toHaveLength(3);
  });
  it('데모 계정·샘플 파일·자동 응답 대기를 적음', () => {
    const all = JSON.stringify(COPY.demo);
    for (const s of ['judge@demo.ppr.test', 'judge-holder@demo.ppr.test', '/samples/judge-holder-key.json', '/samples/whisky-bundle.zip', '10초', '[모의 자동 응답]']) expect(all).toContain(s);
  });
  it('모의 띠에 데모 안내로 가는 글이 있음', () => {
    expect(COPY.demo.bannerLink).toBe('데모 안내');
  });
});
