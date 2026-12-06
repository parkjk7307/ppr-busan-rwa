'use client';
// 고르기 카드(D 단계 Task 2, 시안 2의 .opt). <fieldset role="radiogroup">, 카드마다 <label> + 진짜 radio(계획 Global Constraints "시험").
// - radio는 카드 전체를 덮고 opacity 0(display: none·1px 잘라내기 금지): e2e가 check()·choose()로 고름, 키보드 화살표도 그대로
// - 높이 72px, 고르면 안쪽 2px --accent 테두리와 --option-on 바탕, 오른쪽 둥근 표시. 상태는 테두리 + 둥근 표시 모양(색만이 아님)
// - legend는 눈에서만 숨김(단계 흐름의 질문이 같은 말을 크게 보임)
import type { ReactNode } from 'react';

export type Option = {
  value: string;
  title: string;
  /** 작은 글. 줄인 주소처럼 글자 검사에서 뺄 요소를 넣을 수 있게 요소도 받음(D Task 6) */
  sub?: ReactNode;
  pill?: string;
  disabled?: boolean;
  testId?: string;
  data?: Record<string, string>;
};

export function OptionCards({ name, testId, legend, options, value, onChange }: {
  name: string;
  testId: string;
  legend: string;
  options: Option[];
  value: string | null;
  onChange(v: string): void;
}) {
  return (
    <fieldset className="options" data-testid={testId} role="radiogroup">
      <legend className="visually-hidden">{legend}</legend>
      {options.map((o) => {
        const data = Object.fromEntries(Object.entries(o.data ?? {}).map(([k, v]) => [`data-${k}`, v]));
        const checked = value === o.value;
        return (
          <label key={o.value} className="option" data-testid={o.testId} data-checked={checked ? 'true' : 'false'} data-disabled={o.disabled ? 'true' : undefined} {...data}>
            <input
              className="option-input"
              type="radio"
              name={name}
              value={o.value}
              checked={checked}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            <span className="option-text">
              <span className="option-title">
                {o.title}
                {o.pill && <span className="option-pill">{o.pill}</span>}
              </span>
              {o.sub && <span className="option-sub">{o.sub}</span>}
            </span>
            <span className="option-mark" aria-hidden="true" />
          </label>
        );
      })}
    </fieldset>
  );
}
