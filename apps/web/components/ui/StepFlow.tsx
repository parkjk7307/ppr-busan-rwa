'use client';
// 단계 흐름(D 단계 Task 2, 설계서 5절·10.3, 계획 DR-02, 판정 PF-D7). 한 화면에 질문 하나. 지금 단계의 내용만 children으로 받음(DR-02).
// - 뿌리 [data-flow={name}][data-step={current}][data-steps="<단계 차례, 빈칸으로>"]. 뒤로 [data-flow-back], 앞으로 [data-flow-next](e2e stepTo가 누름)
// - page: 폰은 위에 뒤로(첫 단계는 onClose가 있으면 닫기) + 4px 진행 막대(aria-valuenow), 데스크톱은 왼쪽 280px 단계 목록
//   (번호 칸: 끝남 = 채움, 지금 = 테두리 2px, 남음 = 옅은 테두리, 끝난 단계는 답을 작게) + 가운데 520px.
//   흐름 제목은 h1(데스크톱은 단계 목록 머리, 폰은 눈에서만 숨김), 질문은 h2. 아래 고정 자리는 .dock[data-sticky-action](모의 띠 바로 위)
// - inline: 카드 안의 작은 흐름(DR-23). 머리에 흐름 제목 h3 + "N단계 중 M단계", 뒤로·다음은 아래(고정 아님), 질문은 h4(제목 단계를 건너뛰지 않음)
// - StepFlow.Primary: 그 단계의 주 동작. 단계 안 어디에 두든 아래 자리에 그림(없으면 "다음"이 nextId로). 단추에 data-flow-next.
//   효과(effect)에서 흐름에 등록함(그리는 중에 바꾸지 않음). 한 단계에 둘이면 처음 것만 쓰고 개발 중에는 경고. href가 있어도 disabled면 꺼진 단추
// - 단계가 바뀌면 그 단계의 질문(StepFlow.Question, tabIndex -1)에, 질문이 없으면 단계 칸(.flow-step, tabIndex -1)에 초점
//   (읽개가 바뀐 단계를 읽음). 처음 그릴 때는 초점도 움직임도 없음
// - 단계 전환: 밀기 24px + 흐리기 240ms(앞으로 오른쪽에서, 뒤로 왼쪽에서), 줄이기 설정이면 흐리기 160ms만(styles/ui.css)
// - 화면을 잠그지 않음: 메뉴·뒤로 가기는 늘 열려 있음
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import ArrowLeft from '@neaticons/react/sharp-stroke/arrow-left';
import Check from '@neaticons/react/sharp-stroke/check';
import Close from '@neaticons/react/sharp-stroke/close';
import { COPY, t } from '../../lib/copy';
import { nextId, prevId, progress } from '../../lib/stepflow';
import { buttonClass } from './Button';

type Variant = 'page' | 'inline';
type PrimaryMeta = { label: string; disabled?: boolean; hint?: string; testId?: string; href?: string };
type PrimaryProps = PrimaryMeta & { onClick?(): void };
type FlowCtx = {
  variant: Variant;
  /** 주 동작 자리를 차지함. 이미 다른 Primary가 있으면 false(처음 것만 씀) */
  claim(id: string): boolean;
  /** 차지한 Primary의 모양을 알림(null = 내려놓음) */
  setPrimary(id: string, meta: PrimaryMeta | null): void;
  primaryClick: { current: (() => void) | undefined };
};

const Ctx = createContext<FlowCtx | null>(null);

function useFlow(part: string): FlowCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error(`StepFlow.${part} must be inside StepFlow`);
  return ctx;
}

/** answer: 끝난 단계에 작게 보이는 고른 답. 줄인 주소처럼 글자 검사에서 뺄 요소를 넣을 수 있게 요소도 받음(D Task 6) */
type Step = { id: string; label: string; answer?: ReactNode };

export function StepFlow({ name, title, steps, current, onStep, onClose, variant = 'page', hideBack = false, children }: {
  name: string;
  title: string;
  steps: Step[];
  current: string;
  onStep(id: string): void;
  /** 첫 단계의 닫기(page). 없으면 첫 단계에는 뒤로 단추가 없음 */
  onClose?(): void;
  variant?: Variant;
  /** 뒤로 단추를 그리지 않음(예: 기록을 남기는 중, D Task 6). 메뉴·브라우저 뒤로 가기는 그대로 열림 */
  hideBack?: boolean;
  /** 지금 단계의 내용만 */
  children: ReactNode;
}) {
  const ids = steps.map((s) => s.id);
  const { n, of } = progress(ids, current);
  const next = nextId(ids, current);
  const prev = prevId(ids, current);

  // 단계가 바뀐 방향(처음 그림은 없음 → 움직임 없음)
  const [shown, setShown] = useState(current);
  const [dir, setDir] = useState<'fwd' | 'back' | null>(null);
  if (shown !== current) {
    setShown(current);
    setDir(ids.indexOf(current) > ids.indexOf(shown) ? 'fwd' : 'back');
  }

  const [primary, setPrimaryState] = useState<PrimaryMeta | null>(null);
  const primaryClick = useRef<(() => void) | undefined>(undefined);
  const owner = useRef<string | null>(null);
  const warned = useRef(false);
  const root = useRef<HTMLDivElement | null>(null);
  const stepRef = useRef<HTMLDivElement | null>(null);

  const claim = useCallback((id: string) => {
    if (owner.current === null || owner.current === id) {
      owner.current = id;
      return true;
    }
    if (process.env.NODE_ENV !== 'production' && !warned.current) {
      warned.current = true;
      console.warn(`StepFlow ${name}: two StepFlow.Primary in one step; using the first`);
    }
    return false;
  }, [name]);
  const setPrimary = useCallback((id: string, meta: PrimaryMeta | null) => {
    if (owner.current !== id) return;
    if (meta === null) {
      owner.current = null;
      primaryClick.current = undefined;
    }
    setPrimaryState(meta);
  }, []);

  // 단계가 바뀌면: 질문(없으면 단계 칸)에 초점, 흐름 머리가 화면 위로 지나가 있을 때만 흐름 처음으로(움직임 없이)
  useEffect(() => {
    if (dir === null) return;
    const step = stepRef.current;
    (step?.querySelector<HTMLElement>('.flow-q') ?? step)?.focus({ preventScroll: true });
    const top = root.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) window.scrollBy({ top, behavior: 'instant' });
  }, [current, dir]);

  const ctx: FlowCtx = { variant, claim, setPrimary, primaryClick };
  const back = hideBack ? undefined : prev ? () => onStep(prev) : onClose;
  const backLabel = prev ? COPY.ui.back : COPY.ui.close;

  const action = primary ? (
    primary.href && !primary.disabled ? (
      <Link href={primary.href} className={buttonClass('primary', variant === 'inline' ? 'sm' : 'md', variant === 'page')} data-flow-next="" data-testid={primary.testId}>
        {primary.label}
      </Link>
    ) : (
      <button
        type="button"
        className={buttonClass('primary', variant === 'inline' ? 'sm' : 'md', variant === 'page')}
        data-flow-next=""
        data-testid={primary.testId}
        disabled={primary.disabled}
        onClick={() => primaryClick.current?.()}
      >
        {primary.label}
      </button>
    )
  ) : (
    <button
      type="button"
      className={buttonClass('primary', variant === 'inline' ? 'sm' : 'md', variant === 'page')}
      data-flow-next=""
      disabled={next === null}
      onClick={() => next && onStep(next)}
    >
      {COPY.ui.next}
    </button>
  );
  const hint = primary?.hint ? <p className="flow-hint">{primary.hint}</p> : null;

  const stepBody = (
    <div key={current} ref={stepRef} className="flow-step" tabIndex={-1} data-dir={dir ?? undefined}>
      {children}
    </div>
  );

  if (variant === 'inline') {
    return (
      <Ctx.Provider value={ctx}>
        <div ref={root} className="flow flow-inline" data-flow={name} data-step={current} data-steps={ids.join(' ')}>
          <div className="flow-inline-head">
            <h3 className="flow-inline-title">{title}</h3>
            <span className="flow-count num">{t(COPY.ui.stepOf, { n, of })}</span>
          </div>
          {stepBody}
          <div className="flow-actions">
            {back && (
              <button type="button" className={buttonClass('quiet', 'sm')} data-flow-back="" onClick={back}>
                {backLabel}
              </button>
            )}
            <div className="flow-actions-main">
              {action}
              {hint}
            </div>
          </div>
        </div>
      </Ctx.Provider>
    );
  }

  return (
    <Ctx.Provider value={ctx}>
      <div ref={root} className="flow flow-page" data-flow={name} data-step={current} data-steps={ids.join(' ')}>
        <h1 className="flow-title">{title}</h1>
        <nav className="flow-rail" aria-label={COPY.ui.steps}>
          <ol>
            {steps.map((s, i) => {
              const state = i < n - 1 ? 'done' : i === n - 1 ? 'current' : 'pending';
              return (
                <li key={s.id} className="flow-rail-step" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className="flow-rail-n num" aria-hidden="true">
                    {state === 'done' ? <Check size={14} /> : i + 1}
                  </span>
                  <span className="flow-rail-text">
                    {s.label}
                    {state === 'done' && s.answer && <span className="flow-rail-answer">{s.answer}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="flow-top">
          {back && (
            <button type="button" className="flow-back" data-flow-back="" aria-label={backLabel} onClick={back}>
              {prev ? <ArrowLeft size={20} aria-hidden="true" /> : <Close size={20} aria-hidden="true" />}
              <span className="flow-back-label" aria-hidden="true">{backLabel}</span>
            </button>
          )}
          <div className="flow-progress" role="progressbar" aria-label={COPY.ui.progressLabel} aria-valuemin={1} aria-valuemax={of} aria-valuenow={n}>
            <i style={{ transform: `scaleX(${n / of})` }} />
          </div>
        </div>
        <div className="flow-body">{stepBody}</div>
        <div className="dock flow-dock" data-sticky-action="">
          {action}
          {hint}
        </div>
      </div>
    </Ctx.Provider>
  );
}

/** 그 단계의 주 동작(아래 자리에 그림). 단계 안 어디에 두든 됨. onClick은 누를 때의 것을 부름 */
function Primary({ label, onClick, disabled, hint, testId, href }: PrimaryProps) {
  const { claim, setPrimary, primaryClick } = useFlow('Primary');
  const id = useId();
  // 누를 때 부를 것: 그릴 때마다 새 함수일 수 있어 매번 효과에서 옮겨 둠(차지한 것만)
  useLayoutEffect(() => {
    if (claim(id)) primaryClick.current = onClick;
  });
  useLayoutEffect(() => {
    if (claim(id)) setPrimary(id, { label, disabled, hint, testId, href });
  }, [claim, setPrimary, id, label, disabled, hint, testId, href]);
  useLayoutEffect(() => () => setPrimary(id, null), [setPrimary, id]);
  return null;
}

/** 그 단계의 질문. page는 h2, inline은 h4. 단계가 바뀌면 흐름이 이 제목에 초점을 줌 */
function Question({ title, sub }: { title: string; sub?: string }) {
  const { variant } = useFlow('Question');
  const Tag = variant === 'inline' ? 'h4' : 'h2';
  return (
    <div className="flow-question">
      <Tag tabIndex={-1} className="flow-q">{title}</Tag>
      {sub && <p className="flow-q-sub">{sub}</p>}
    </div>
  );
}

StepFlow.Primary = Primary;
StepFlow.Question = Question;
