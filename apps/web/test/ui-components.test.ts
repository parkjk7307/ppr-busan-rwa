/**
 * 공용 컴포넌트의 그린 결과(D Task 2). 브라우저 없이 react-dom/server로 처음 그린 HTML을 봄.
 * 누름·초점·화살표 같은 움직임은 화면 시험(e2e)이 Task 3~8에서 쓰며 확인함. 여기서는 갈고리(DR-02)와 "열 때만 그림"을 본다.
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { JudgeResult } from '@ppr/judge/v1';
import { COPY, t } from '../lib/copy';
import { Sheet } from '../components/ui/Sheet';
import { Disclosure } from '../components/ui/Disclosure';
import { StepFlow } from '../components/ui/StepFlow';
import { OptionCards } from '../components/ui/OptionCards';
import { EqMark } from '../components/ui/EqMark';
import { Receipt } from '../components/ui/Receipt';
import { WhatIsThis } from '../components/ui/WhatIsThis';
import { TxProgress } from '../components/TxProgress';

/** createElement의 children 겹친 형을 피함(시험에서만): 세 번째부터 children */
const h = (type: unknown, props: Record<string, unknown> | null, ...children: ReactNode[]) => createElement(type as never, props as never, ...children);
const html = (node: ReactNode) => renderToStaticMarkup(node as never);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('시트(DR-01·02)', () => {
  it('닫혀 있으면 아무것도 그리지 않는다', () => {
    expect(html(h(Sheet, { name: 'contact', open: false, onClose: () => {}, title: 'x' }, h('p', null, 'body')))).toBe('');
  });

  it('열리면 덮개 없는 대화 상자(aria-modal=false), 제목 h2, 닫기 단추', () => {
    const s = html(h(Sheet, { name: 'contact', open: true, onClose: () => {}, title: 'T' }, h('p', null, 'body')));
    expect(s).toMatch(/<section[^>]*role="dialog"/);
    expect(s).toContain('aria-modal="false"');
    expect(s).toContain('data-sheet="contact"');
    expect(s).toContain('data-open="true"');
    const labelledby = s.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(labelledby).toBeTruthy();
    expect(s).toMatch(new RegExp(`<h2[^>]*id="${labelledby}"[^>]*>T</h2>`));
    expect(s).toContain(`aria-label="${COPY.ui.close}"`);
    expect(s).toContain('<p>body</p>');
    expect(s).not.toMatch(/scrim/);
  });
});

describe('펼쳐 보기(DR-02, PF-D3)', () => {
  it('닫혀 있으면 내용 함수를 부르지 않는다', () => {
    const body = vi.fn(() => h('p', null, 'inside'));
    const s = html(h(Disclosure, { name: 'history', summary: 'S', count: '3', children: body }));
    expect(body).not.toHaveBeenCalled();
    expect(s).toMatch(/^<details[^>]*data-disclosure="history"/);
    expect(s).not.toContain(' open=');
    expect(s).toMatch(/<summary[^>]*>.*S.*3.*<\/summary>/s);
    expect(s).not.toContain('inside');
  });

  it('제목에 요소를 넣고(out-of-rule-title), 바깥 class를 받는다', () => {
    const s = html(h(Disclosure, {
      name: 'out-of-rule', className: 'out-of-rule-area', summaryClassName: 'oor-summary',
      summary: h('span', { className: 'out-of-rule-title' }, 'T'), children: () => null,
    }));
    expect(s).toMatch(/^<details[^>]*class="[^"]*out-of-rule-area/);
    // e2e 갈고리 .out-of-rule-area > summary 와 .out-of-rule-title
    expect(s).toMatch(/<details[^>]*><summary[^>]*class="[^"]*oor-summary[^"]*"[^>]*>.*<span class="out-of-rule-title">T<\/span>.*<\/summary>/s);
  });
});

describe('단계 흐름(DR-02, PF-D7)', () => {
  const steps = [{ id: 'a', label: 'A', answer: 'a1' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }];

  it('page: 뿌리 갈고리, 흐름 제목 h1, 질문 h2(tabIndex -1), 진행 막대, 뒤로, 아래 고정 "다음"', () => {
    const s = html(h(StepFlow, { name: 'upload', title: 'FLOW', steps, current: 'b', onStep: () => {} },
      h(StepFlow.Question, { title: 'Q?', sub: 'sub' })));
    expect(s).toMatch(/data-flow="upload"/);
    expect(s).toMatch(/data-step="b"/);
    expect(count(s, /<h1[\s>]/g)).toBe(1);
    expect(s).toMatch(/<h1[^>]*>FLOW<\/h1>/);
    expect(s).toMatch(/<h2[^>]*tabindex="-1"[^>]*>Q\?<\/h2>/);
    // 질문이 없는 단계도 바뀌면 초점을 받을 자리(단계 칸)
    expect(s).toMatch(/class="flow-step"[^>]*tabindex="-1"|tabindex="-1"[^>]*class="flow-step"/);
    expect(s).toMatch(/role="progressbar"[^>]*aria-valuenow="2"/);
    expect(s).toMatch(/aria-valuemax="3"/);
    expect(s).toContain('data-flow-back');
    expect(s).toMatch(/class="[^"]*dock[^"]*"[^>]*data-sticky-action/);
    expect(s).toMatch(/<button[^>]*data-flow-next[^>]*>/);
    expect(s).toContain(COPY.ui.next);
    // 끝난 단계는 답을 작게, 지금 단계 표시
    expect(s).toContain('a1');
    expect(s).toMatch(/data-state="current"[^>]*>.*B/s);
  });

  it('page: 첫 단계에서 닫기(onClose)가 없으면 뒤로 단추가 없다, 마지막이면 "다음"이 꺼짐', () => {
    const first = html(h(StepFlow, { name: 'f', title: 'T', steps, current: 'a', onStep: () => {} }, h('p', null, 'x')));
    expect(first).not.toContain('data-flow-back');
    const firstClose = html(h(StepFlow, { name: 'f', title: 'T', steps, current: 'a', onStep: () => {}, onClose: () => {} }, h('p', null, 'x')));
    expect(firstClose).toMatch(new RegExp(`data-flow-back[^>]*aria-label="${COPY.ui.close}"|aria-label="${COPY.ui.close}"[^>]*data-flow-back`));
    const last = html(h(StepFlow, { name: 'f', title: 'T', steps, current: 'c', onStep: () => {} }, h('p', null, 'x')));
    expect(last).toMatch(/<button[^>]*data-flow-next[^>]*disabled=""|<button[^>]*disabled=""[^>]*data-flow-next/);
  });

  it('inline: 제목 h3 + "N단계 중 M단계", 아래 고정 없음, 질문은 h4', () => {
    const s = html(h(StepFlow, { name: 'handoff', title: 'IN', steps, current: 'b', onStep: () => {}, variant: 'inline' },
      h(StepFlow.Question, { title: 'Q' })));
    expect(s).toMatch(/<h3[^>]*>IN<\/h3>/);
    expect(s).toContain(t(COPY.ui.stepOf, { n: 2, of: 3 }));
    expect(s).not.toContain('data-sticky-action');
    expect(count(s, /<h1[\s>]/g)).toBe(0);
    expect(s).toMatch(/<h4[^>]*tabindex="-1"[^>]*>Q<\/h4>/);
    expect(s).toContain('data-flow-back');
    expect(s).toContain('data-flow-next');
  });
});

describe('고르기 카드', () => {
  it('fieldset radiogroup 안에 label + 진짜 radio, 고른 값이 checked', () => {
    const s = html(h(OptionCards, {
      name: 'asset', testId: 'upload-asset', legend: 'L', value: 'B', onChange: () => {},
      options: [
        { value: 'A', title: 'TA', sub: 'sa', testId: 'opt-a', data: { asset: 'AAA' } },
        { value: 'B', title: 'TB', pill: 'P' },
        { value: 'C', title: 'TC', disabled: true },
      ],
    }));
    expect(s).toMatch(/<fieldset[^>]*data-testid="upload-asset"[^>]*role="radiogroup"|<fieldset[^>]*role="radiogroup"[^>]*data-testid="upload-asset"/);
    expect(count(s, /<input[^>]*type="radio"/g)).toBe(3);
    expect(s).toMatch(/<label[^>]*data-testid="opt-a"[^>]*data-asset="AAA"/);
    const inputs = s.match(/<input[^>]*>/g) ?? [];
    const input = (v: string) => inputs.find((i) => i.includes(`value="${v}"`)) ?? '';
    expect(input('B')).toContain('checked=""');
    expect(input('A')).not.toContain('checked');
    expect(input('C')).toContain('disabled=""');
    expect(count(s, /name="asset"/g)).toBe(3);
  });
});

describe('같음 표시와 영수증(DR-19)', () => {
  it('EqMark: 같음·다름·모름', () => {
    expect(html(h(EqMark, { same: true }))).toMatch(/aria-hidden="true"[^>]*data-same="true"|data-same="true"[^>]*aria-hidden="true"/);
    expect(html(h(EqMark, { same: false }))).toContain('data-same="false"');
    expect(html(h(EqMark, { same: null }))).toContain('data-same="unknown"');
  });

  it('Receipt: 펼침(data-printed)은 부르는 쪽이 사람이 누른 뒤에만 켬(처음 그림에는 움직임 없음)', () => {
    const base = { top: 'T', lines: [] };
    expect(html(h(Receipt, base))).not.toContain('data-printed');
    expect(html(h(Receipt, { ...base, printed: false }))).not.toContain('data-printed');
    expect(html(h(Receipt, { ...base, printed: true }))).toContain('data-printed="true"');
  });

  it('Receipt: 한 장, 견줌과 줄', () => {
    const s = html(h(Receipt, {
      className: 'verify-outcome-box', top: h('b', null, 'TOP'), caveat: 'CAV',
      compare: { left: { label: 'L', value: 'l1' }, right: { label: 'R', value: 'r1' }, same: true },
      lines: [{ label: 'F', value: 'file.csv', note: 'N' }],
    }));
    expect(s).toMatch(/^<section[^>]*class="[^"]*receipt[^"]*verify-outcome-box|^<section[^>]*class="[^"]*verify-outcome-box[^"]*receipt/);
    expect(s).not.toContain('data-printed');
    expect(s).toContain('TOP');
    expect(s).toContain('CAV');
    expect(s).toMatch(/<dt>F<\/dt><dd>.*file\.csv.*N.*<\/dd>/s);
    expect(s).toContain('l1');
    expect(s).toContain('r1');
  });
});

describe('"이게 뭐예요?"(DR-13)', () => {
  it('닫혀 있으면 단추만, 시트와 글은 없다', () => {
    const s = html(h(WhatIsThis, { entries: [{ title: 'ET', text: 'EX' }] }));
    expect(s).toContain('data-testid="what-open"');
    expect(s).toContain('data-sheet-open="what"');
    expect(s).toContain('aria-expanded="false"');
    expect(s).toContain(COPY.ui.whatIsThis);
    expect(s).not.toContain('data-sheet="what"');
    expect(s).not.toContain('EX');
  });
});

describe('세 단계 표시(DR-11)', () => {
  it('세로 세 줄, data-stage와 이름표 그대로, 실패면 "실패했어요"', () => {
    const sent = html(h(TxProgress, { stage: 'sent', reached: 'sent' }));
    expect(sent).toContain('data-testid="tx-progress"');
    expect(sent).toContain('data-stage="sent"');
    expect(count(sent, /class="tx-step"/g)).toBe(3);
    expect(sent).toMatch(/data-state="done"[^>]*>.*?서명을 기다려요/s);
    expect(sent).toMatch(/data-state="current"[^>]*>.*?보냈어요/s);
    const failed = html(h(TxProgress, { stage: 'failed', reached: 'sent', text: 'why' }));
    expect(failed).toMatch(/data-state="failed"/);
    expect(failed).toContain(COPY.tx.stages.failed);
    expect(failed).toContain('why');
  });
});

describe('시트(M-1): 위쪽 손잡이 없음(끌기로 닫지 않으므로 거짓 신호)', () => {
  it('열린 시트에 sheet-grab이 없다', () => {
    const s = html(h(Sheet, { name: 'contact', open: true, onClose: () => {}, title: 'T' }, h('p', null, 'body')));
    expect(s).not.toContain('sheet-grab');
  });
});
