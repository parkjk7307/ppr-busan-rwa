'use client';
// 체인에 쓰는 동작의 세 단계(계획의 공통 규칙 "화면 규칙", 7-3번 4절 tx-progress): 서명을 기다려요 → 보냈어요 → 확정됐어요.
// - 겹쳐 덮는 창을 쓰지 않고 화면을 잠그지 않음. 같은 동작 단추만 부르는 쪽이 진행 중에 끔.
// - 모양(D 단계 Task 2, 시안 2의 .steps3, 계획 DR-11): 세로 세 줄, 점 28px + 잇는 선 2px.
//   끝남 = 채운 점 + 체크, 지금 = 테두리 점 + 가운데 점(서명을 기다리거나 보낸 동안만 ppr-breathe, 줄이기 설정이면 멈춤),
//   남음 = 옅은 테두리 점, 실패 = 테두리 점 + ×와 "실패했어요". 상태는 글자 + 점 모양. 색만으로 나누지 않음.
// - data-stage = awaitingSignature | sent | confirmed | failed. 실패면 실패한 단계에 "실패"와 글(무엇·왜·이제 무엇)을 보임.
// - 확정을 확인하지 못한 실패(거래가 나갔을 수 있음)면 전체 거래 번호를 Addr(누르면 복사, 옆 단추로 탐색기)로 함께 보임(M-2).
import { useCallback, useState } from 'react';
import Check from '@neaticons/react/sharp-stroke/check';
import Close from '@neaticons/react/sharp-stroke/close';
import { COPY } from '../lib/copy';
import type { OnStage, TxStage } from '../lib/tx';
import { Addr } from './Addr';

const STEPS = ['awaitingSignature', 'sent', 'confirmed'] as const;
type Step = (typeof STEPS)[number];
type StepState = 'done' | 'current' | 'pending' | 'failed';

export type TxProgressState = { stage: TxStage; text?: string; reached: Step; signature?: string };

/** sendViaRelay·sendDirect의 onStage를 받아 TxProgress에 넘길 상태로 모음. reset은 새 시도 전에 부름 */
export function useTxProgress(): [TxProgressState | null, OnStage, () => void] {
  const [state, setState] = useState<TxProgressState | null>(null);
  const onStage = useCallback<OnStage>((stage, text, signature) => {
    setState((prev) => ({ stage, text, signature, reached: stage === 'failed' ? (prev?.reached ?? 'awaitingSignature') : stage }));
  }, []);
  const reset = useCallback(() => setState(null), []);
  return [state, onStage, reset];
}

function stepState(step: Step, stage: TxStage, reached: Step): StepState {
  const i = STEPS.indexOf(step);
  if (stage === 'confirmed') return 'done';
  const at = STEPS.indexOf(stage === 'failed' ? reached : stage);
  if (i < at) return 'done';
  if (i > at) return 'pending';
  return stage === 'failed' ? 'failed' : 'current';
}

export function TxProgress({ stage, text, reached, signature }: { stage: TxStage; text?: string; reached?: Step; signature?: string }) {
  const last: Step = reached ?? (stage === 'failed' ? 'awaitingSignature' : stage);
  return (
    <div className="tx-progress" data-testid="tx-progress" data-stage={stage} role="status" aria-live="polite">
      <ol className="tx-steps">
        {STEPS.map((s) => {
          const st = stepState(s, stage, last);
          return (
            <li key={s} className="tx-step" data-state={st} aria-current={st === 'current' || st === 'failed' ? 'step' : undefined}>
              <span className="tx-dot" aria-hidden="true">
                {st === 'done' && <Check size={14} />}
                {st === 'failed' && <Close size={14} />}
              </span>
              <span className="tx-label">
                {COPY.tx.stages[s]}
                {st === 'failed' && <span className="tx-failed-label">{COPY.tx.stages.failed}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {text && <p className={stage === 'failed' ? 'tx-text tx-text-error' : 'tx-text'}>{text}</p>}
      {stage === 'failed' && signature && (
        <p className="tx-text tx-signature">
          <span>{COPY.tx.signatureLabel}</span> <Addr value={signature} kind="tx" />
        </p>
      )}
    </div>
  );
}
