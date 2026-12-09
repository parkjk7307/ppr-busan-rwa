/**
 * 문서 올리기 2단계의 "샘플 파일로 해 보기(모의)"(live-demo 브랜치, DECISIONS D-LIVE-20, 사용자 결정 2026-12-08: "테스트로 올릴 수 있게, 버튼 누르면 넘어가게").
 * - 데모 모드(NEXT_PUBLIC_DEMO_LOGIN=1)에만. 누르면 "[모의 자료]"가 든 샘플 파일을 이 기기에서 만들고 3단계(확인)로 넘어감
 * - 누른 때를 넣어 매번 다른 파일(같은 파일 다시 올림에 걸리지 않게). 회사 이름·금액·식별값 없음
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';
import { sampleDocFile } from '../lib/demo-sample';

describe('sampleDocFile', () => {
  it('"[모의 자료]" 표시, 자산·문서·기간, 파일 이름에 "모의"', () => {
    const f = sampleDocFile({ asset: '부산 앞바다 해상풍력 발전소(모의)', doc: '정산 내역', period: '2026년 11월분', at: 1_800_000_000 });
    const text = new TextDecoder().decode(f.bytes);
    expect(text.startsWith('[모의 자료]')).toBe(true);
    expect(text).toContain('정산 내역');
    expect(text).toContain('2026년 11월분');
    expect(f.name).toMatch(/모의/);
    expect(f.name.endsWith('.txt')).toBe(true);
    expect(/\d+원/.test(text)).toBe(false);
  });
  it('누른 때가 다르면 다른 파일(지문이 달라짐)', () => {
    const a = sampleDocFile({ asset: 'x', doc: 'y', period: '', at: 1 });
    const b = sampleDocFile({ asset: 'x', doc: 'y', period: '', at: 2 });
    expect(Array.from(a.bytes)).not.toEqual(Array.from(b.bytes));
  });
});

describe('화면', () => {
  it('2단계에 데모 모드에서만 샘플 단추', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'app', 'holder', 'upload', 'page.tsx'), 'utf8');
    expect(src).toContain('data-testid="upload-sample"');
    expect(src).toMatch(/WEB_CONFIG\.demoLogin &&[^\n]*upload-sample|demoLogin[\s\S]{0,200}upload-sample/);
  });
  it('글자와 금지어', () => {
    expect(COPY.holder.sampleButton).toBe('샘플 파일로 해 보기(모의)');
    for (const w of FORBIDDEN_WORDS) expect([COPY.holder.sampleButton, COPY.holder.sampleNote].some((s) => s.includes(w)), w).toBe(false);
  });
});
