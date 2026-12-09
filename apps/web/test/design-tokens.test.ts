/**
 * 디자인 토큰과 움직임 규칙(D 단계 Task 1, 계획의 Global Constraints "모양"·"움직임"·"층", DR-25).
 * `apps/web/styles/` 아래의 모든 `.css`를 예외 없이 읽어 본다(옛 `legacy.css`는 D Task 9에서 지움).
 * - 색 hex는 `tokens.css`의 `:root` 안에만, 팔레트는 정한 값뿐.
 *   "노선 색" 테마(사용자 결정 2026-12-08, DECISIONS D-LIVE-23): 주 단추·링크·채운 칸은 먹색, 자산 종류마다 노선 색 하나(열 가지), 알림 수는 빨강 하나
 * - 전환은 240ms 이하. 움직임 이름은 `ppr-` 접두어(PF-D9), 반복하는 둘(`ppr-sweep` 1200ms·`ppr-breathe` 1100ms)만 240ms를 넘음
 * - 첫 화면을 그릴 때 움직임 없음: `animation`은 상태 속성(`[data-`) 선택자 안에서만
 * - `prefers-reduced-motion: reduce`면 누름 줄어듦과 반복 움직임을 멈춤
 * - 층은 토큰으로만, 모의 띠가 가장 위
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const stylesDir = join(here, '..', 'styles');

/** 계획 Task 1이 정한 팔레트(시안 그대로) */
const PALETTE = [
  '#F4F5F7', '#FFFFFF', '#FBFAF6', '#141820', '#474E5B', '#646C7A', '#DEE1E6', '#C3C8D0',
  // 청흑 잉크(#1E2B46·#141E33·#2A3858)는 "노선 색" 테마에서 먹색으로(D-LIVE-24: 단추 색을 화면마다 같게). 누름은 #0C0F15
  '#0C0F15', '#E7EAF1', '#DEE2EB', '#DADFE9', '#6F7C96', '#F7F8FA',
  '#FAFBFC', '#FAFBFD', '#C8CDD5', '#D3D7DD',
  // "노선 색" 테마(사용자 결정 2026-12-08, DECISIONS D-LIVE-23). 2판 S2의 에메랄드 다섯(D-S2-2)을 대신함
  // 먹색 주 단추의 누름, 옅은 칸 바탕(저장한 자산 칸), 먹색 위의 옅은 표시
  '#2A303C', '#ECEEF3', '#C9CED8',
  // 자산 종류의 노선 색 열 가지(종류 번호 1~10 차례). 흰 글자와 4.5:1 이상(test/category-line.test.ts)
  '#7B4FD6', '#C2408F', '#657A10', '#9B2C4A', '#2156C9', '#0B7C7C', '#B85E06', '#1877B0', '#4B50C8', '#5B6472',
  // 읽지 않은 알림 수(빨강 하나, 수와 글자를 함께 씀)
  '#D92D3A',
  // 로그인 화면 왼쪽 칸의 밤색 바탕(와이어플로우 "증권사 1 로그인", D-LIVE-26)
  '#101935',
];
/** 반복해도 되는 둘(자료가 실제로 바뀌는 동안만 돎)과 한 바퀴 길이 */
const LOOPS: Record<string, number> = { 'ppr-sweep': 1200, 'ppr-breathe': 1100 };
const MAX_MS = 240;

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return name.endsWith('.css') ? [p] : [];
  });
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

type Rule = { file: string; selector: string; context: string[]; decls: [string, string][] };

/** 아주 작은 CSS 읽개: 블록마다 머리(선택자나 @규칙)와 감싸는 머리들, 선언 목록 */
function parse(file: string, src: string): Rule[] {
  const out: Rule[] = [];
  const stack: { prelude: string; body: string }[] = [];
  let buf = '';
  for (const ch of stripComments(src)) {
    if (ch === '{') {
      stack.push({ prelude: buf.trim(), body: '' });
      buf = '';
    } else if (ch === '}') {
      const top = stack.pop();
      if (!top) throw new Error(`${file}: 닫는 괄호가 남음`);
      top.body += buf;
      buf = '';
      const decls = top.body.split(';').map((d) => d.trim()).filter((d) => d.includes(':')).map((d) => {
        const i = d.indexOf(':');
        return [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()] as [string, string];
      });
      out.push({ file, selector: top.prelude, context: stack.map((s) => s.prelude), decls });
    } else if (ch === ';') {
      if (stack.length > 0) stack[stack.length - 1]!.body += buf + ';';
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (stack.length > 0) throw new Error(`${file}: 닫히지 않은 괄호`);
  return out;
}

const files = cssFiles(stylesDir);
const sources = files.map((f) => ({ file: relative(stylesDir, f), src: readFileSync(f, 'utf8') }));
const rules = sources.flatMap(({ file, src }) => parse(file, src));
const tokensSrc = sources.find((s) => s.file === 'tokens.css')?.src ?? '';
const tokenRules = rules.filter((r) => r.file === 'tokens.css' && r.selector === ':root' && r.context.length === 0);
const tokens = new Map(tokenRules.flatMap((r) => r.decls.filter(([p]) => p.startsWith('--'))));

/** 값 안의 시간을 ms로(토큰 var(--dur-…)는 tokens.css의 값으로 풂) */
function durationsMs(value: string): number[] {
  const resolved = value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) => tokens.get(name) ?? whole);
  return [...resolved.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => Number(m[1]) * (m[2] === 's' ? 1000 : 1));
}

const isReduced = (r: Rule) => r.context.some((c) => /prefers-reduced-motion:\s*reduce/.test(c));
const ANIM_PROPS = new Set(['animation', 'animation-name']);
const animNames = (value: string) => value.split(',').map((part) => part.trim().split(/\s+/).find((w) => /^[a-z][\w-]*$/i.test(w) && !/^(ease|ease-in|ease-out|ease-in-out|linear|infinite|both|forwards|backwards|none|alternate|reverse|normal|running|paused)$/.test(w) && !w.startsWith('cubic-bezier') && !w.startsWith('steps') && !w.startsWith('var'))).filter((n): n is string => !!n);

describe('디자인 토큰(D Task 1, DR-25)', () => {
  it('옛 legacy.css가 없고 layout.tsx도 들여오지 않는다(D Task 9)', () => {
    expect(existsSync(join(stylesDir, 'legacy.css'))).toBe(false);
    expect(readFileSync(join(here, '..', 'app', 'layout.tsx'), 'utf8')).not.toMatch(/import\s+['"][^'"]*legacy/);
  });

  it('styles/에 토큰·바탕·틀·공용 파일이 있다', () => {
    for (const f of ['tokens.css', 'base.css', 'shell.css', 'ui.css']) expect(sources.map((s) => s.file), f).toContain(f);
  });

  it('hex 색은 tokens.css의 :root 안에만', () => {
    const hits: string[] = [];
    for (const r of rules) {
      const inRoot = r.file === 'tokens.css' && r.selector === ':root' && r.context.length === 0;
      if (inRoot) continue;
      for (const [p, v] of r.decls) for (const m of v.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) hits.push(`${r.file} ${r.selector} ${p}: ${m[0]}`);
    }
    // 선언 밖(선택자·@규칙 머리)에도 없음
    for (const r of rules) if (/#[0-9a-fA-F]{3,8}\b/.test(r.selector)) hits.push(`${r.file} 머리: ${r.selector}`);
    expect(hits).toEqual([]);
  });

  it('팔레트는 정한 값뿐(먹색 주 단추, 종류마다 노선 색 하나, 알림 수의 빨강 하나)', () => {
    expect(tokensSrc.length).toBeGreaterThan(0);
    const found = new Set([...stripComments(tokensSrc).matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toUpperCase()));
    expect([...found].sort()).toEqual([...PALETTE].sort());
  });

  it('정한 토큰이 있다(색·반투명·글자·모서리·크기·움직임·층)', () => {
    const want: Record<string, string> = {
      '--canvas': '#F4F5F7', '--surface': '#FFFFFF', '--paper': '#FBFAF6', '--ink': '#141820', '--ink-2': '#474E5B', '--ink-3': '#646C7A',
      '--line': '#DEE1E6', '--line-2': '#C3C8D0', '--accent': '#141820', '--accent-press': '#0C0F15', '--accent-hover': '#2A303C',
      '--accent-soft': '#E7EAF1', '--accent-soft-hover': '#DEE2EB', '--accent-soft-press': '#DADFE9', '--accent-line': '#6F7C96',
      '--line-hover': '#F7F8FA', '--row-hover': '#FAFBFC', '--option-on': '#FAFBFD', '--disabled': '#C8CDD5', '--seg': '#D3D7DD',
      '--ink-a06': 'rgba(20,24,32,.06)', '--ink-a05': 'rgba(20,24,32,.05)', '--topbar-bg': 'rgba(244,245,247,.86)',
      '--r-s': '10px', '--r-m': '16px', '--r-l': '22px', '--r-btn': '15px', '--r-btn-sm': '12px', '--r-option': '18px', '--r-sheet': '26px', '--r-cell': '6px',
      '--h-btn': '54px', '--h-btn-sm': '44px', '--h-icon': '44px', '--h-option': '72px', '--h-row': '68px', '--h-fact': '48px', '--h-summary': '58px',
      '--topbar-h': '64px', '--mock-h': '42px',
      '--ease-out': 'cubic-bezier(.23,1,.32,1)', '--ease-io': 'cubic-bezier(.77,0,.175,1)', '--ease-drawer': 'cubic-bezier(.32,.72,0,1)',
      '--dur-press': '140ms', '--dur-fast': '160ms', '--dur-chevron': '200ms', '--dur-step': '240ms', '--dur-sheet': '240ms', '--dur-reduced': '160ms',
      '--z-top': '10', '--z-dock': '20', '--z-sheet': '40', '--z-mock': '60',
      '--t-hero': '30px', '--t-question': '26px', '--t-record': '26px', '--t-receipt': '30px', '--t-sheet': '21px', '--t-h2': '19px', '--t-h3': '17px',
      '--t-button': '16.5px', '--t-sub': '14px', '--t-small': '13px', '--t-caption': '12.5px',
      '--brand': '#141820', '--brand-press': '#2A303C', '--brand-fill': '#141820', '--brand-soft': '#ECEEF3', '--brand-on-ink': '#C9CED8',
      '--rail': '#ECEEF3', '--alert': '#D92D3A', '--night': '#101935',
      '--cat-1': '#7B4FD6', '--cat-2': '#C2408F', '--cat-3': '#657A10', '--cat-4': '#9B2C4A', '--cat-5': '#2156C9',
      '--cat-6': '#0B7C7C', '--cat-7': '#B85E06', '--cat-8': '#1877B0', '--cat-9': '#4B50C8', '--cat-10': '#5B6472',
    };
    const norm = (v: string) => v.replace(/\s+/g, '').toUpperCase();
    for (const [k, v] of Object.entries(want)) expect(norm(tokens.get(k) ?? '(없음)'), k).toBe(norm(v));
    expect(tokens.get('--font-sans')).toMatch(/^"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif$/);
  });
});

describe('움직임(계획 Global Constraints "움직임", PF-D9)', () => {
  it('전환은 240ms 이하', () => {
    const over: string[] = [];
    for (const r of rules) {
      for (const [p, v] of r.decls) {
        if (p !== 'transition' && p !== 'transition-duration') continue;
        for (const ms of durationsMs(v)) if (ms > MAX_MS) over.push(`${r.file} ${r.selector} ${p}: ${v}`);
      }
    }
    expect(over).toEqual([]);
  });

  it('움직임 이름은 ppr- 접두어, 반복하는 둘만 240ms를 넘는다', () => {
    const bad: string[] = [];
    for (const r of rules) {
      if (r.selector.startsWith('@keyframes') && !/^@keyframes\s+ppr-[\w-]+$/.test(r.selector)) bad.push(`${r.file} ${r.selector}`);
      for (const [p, v] of r.decls) {
        if (!ANIM_PROPS.has(p) || v === 'none') continue;
        for (const name of animNames(v)) {
          if (!name.startsWith('ppr-')) bad.push(`${r.file} ${r.selector}: 이름 ${name}`);
          const limit = LOOPS[name] ?? MAX_MS;
          if (p === 'animation') for (const ms of durationsMs(v)) if (ms > limit) bad.push(`${r.file} ${r.selector}: ${name} ${ms}ms`);
          if (/infinite/.test(v) && !(name in LOOPS)) bad.push(`${r.file} ${r.selector}: ${name}은 반복하면 안 됨`);
        }
      }
      for (const [p, v] of r.decls) if (p === 'animation-duration') for (const ms of durationsMs(v)) if (ms > MAX_MS) bad.push(`${r.file} ${r.selector}: animation-duration ${v}`);
    }
    expect(bad).toEqual([]);
  });

  it('첫 화면 움직임 없음: animation을 쓰는 규칙의 선택자에 상태 속성 [data-가 있다', () => {
    const bad = rules
      .filter((r) => r.decls.some(([p, v]) => ANIM_PROPS.has(p) && v !== 'none'))
      .filter((r) => !r.selector.includes('[data-'))
      .map((r) => `${r.file} ${r.selector}`);
    expect(bad).toEqual([]);
  });

  it('줄이기 설정: 누름 줄어듦을 끄고, 반복 움직임을 멈춘다', () => {
    const reduced = rules.filter(isReduced);
    expect(reduced.length, '@media (prefers-reduced-motion: reduce) 블록').toBeGreaterThan(0);
    const press = reduced.find((r) => r.selector.split(',').some((s) => s.trim() === '.btn:active'));
    expect(press, '.btn:active').toBeTruthy();
    expect(press!.decls.some(([p, v]) => p === 'transform' && /^none(\s*!important)?$/.test(v))).toBe(true);
    // ppr-sweep·ppr-breathe를 쓰는 선택자마다, 줄이기 블록에 같은 선택자의 animation: none이 있다
    const loopers = rules.filter((r) => !isReduced(r) && r.decls.some(([p, v]) => ANIM_PROPS.has(p) && animNames(v).some((n) => n in LOOPS)));
    // 빈 통과 막기(D Task 2): 띠 훑기(ppr-sweep)와 거래 단계의 지금 점(ppr-breathe)을 실제로 쓰는 규칙이 있다
    const used = new Set(loopers.flatMap((r) => r.decls.filter(([p]) => ANIM_PROPS.has(p)).flatMap(([, v]) => animNames(v))));
    expect([...used].filter((n) => n in LOOPS).sort(), '반복 움직임을 쓰는 규칙').toEqual(['ppr-breathe', 'ppr-sweep']);
    for (const r of loopers) {
      const stops = reduced.some((x) => x.selector.split(',').map((s) => s.trim()).some((s) => r.selector.split(',').map((t) => t.trim()).includes(s))
        && x.decls.some(([p, v]) => p === 'animation' && /^none(\s*!important)?$/.test(v)));
      expect(stops, `${r.file} ${r.selector}`).toBe(true);
    }
  });
});

describe('움직임을 거는 상태 속성(D Task 2 리뷰 반영, D-180)', () => {
  /**
   * animation을 거는 선택자의 [data-이름='값']을 화면 코드가 상수로 박으면 "첫 화면 움직임 없음"이 이름뿐이 됨.
   * components/·app/의 .tsx에 data-이름="값" 꼴의 글자 그대로가 없어야 함(값은 상태에서 옴).
   * 빼는 것: 시트의 data-open="true"(DR-02 갈고리. Sheet는 open일 때만 그려지고 open은 사람이 연 단추를 눌러야 켜짐, useSheet)
   */
  const EXEMPT = new Set(['Sheet.tsx data-open="true"']);
  it('animation 선택자의 상태 속성 값을 .tsx가 상수로 쓰지 않음', () => {
    const pairs = new Set<string>();
    for (const r of rules) {
      if (!r.decls.some(([p, v]) => ANIM_PROPS.has(p) && v !== 'none')) continue;
      for (const m of r.selector.matchAll(/\[data-([\w-]+)=['"]?([\w-]+)['"]?\]/g)) pairs.add(`data-${m[1]}="${m[2]}"`);
    }
    expect([...pairs]).toEqual(expect.arrayContaining(['data-printed="true"', 'data-scanning="true"', 'data-open="true"']));
    const webRoot = join(here, '..');
    const tsx: string[] = [];
    const walk = (d: string) => {
      if (!existsSync(d)) return;
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith('.tsx')) tsx.push(p);
      }
    };
    walk(join(webRoot, 'components'));
    walk(join(webRoot, 'app'));
    const hits: string[] = [];
    for (const f of tsx) {
      // 주석은 뺌(설명에 선택자를 적을 수 있음)
      const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      for (const pair of pairs) {
        const key = `${f.split('/').pop()} ${pair}`;
        if (src.includes(pair) && !EXEMPT.has(key)) hits.push(key);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('층(계획 Global Constraints "층")', () => {
  it('모든 z-index는 var(--z-…)이고 --z-mock이 가장 크다', () => {
    const bad = rules.flatMap((r) => r.decls.filter(([p, v]) => p === 'z-index' && !/^var\(--z-[\w-]+\)$/.test(v)).map(([, v]) => `${r.file} ${r.selector}: ${v}`));
    expect(bad).toEqual([]);
    const z = [...tokens].filter(([k]) => k.startsWith('--z-')).map(([k, v]) => [k, Number(v)] as const);
    const mock = z.find(([k]) => k === '--z-mock')?.[1];
    expect(mock).toBeDefined();
    for (const [k, v] of z) if (k !== '--z-mock') expect(v, k).toBeLessThan(mock!);
  });
});

// 정의되지 않은 변수(var(--이름))를 쓰면 그 값이 통째로 무시됨: 빈 역이 검게, 모서리가 각지게 보였음(D-LIVE-33에서 잡음)
describe('쓰는 변수는 모두 어딘가에서 정의돼 있다', () => {
  it('styles 아래의 var(--이름)은 스타일 파일의 선언(--이름:)이나 화면 코드가 넣는 값에 있다', () => {
    const all = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    const declared = new Set([...all.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!));
    // 화면 코드가 style로 넣는 것: 자산 종류의 노선 색(lib/category-line.ts lineStyle)
    for (const name of ['--c']) declared.add(name);
    const missing = new Set<string>();
    // 대신 쓸 값이 있는 것(var(--이름, 값))은 정의가 없어도 됨
    for (const m of all.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) if (!declared.has(m[1]!)) missing.add(m[1]!);
    expect([...missing].sort()).toEqual([]);
  });
});
