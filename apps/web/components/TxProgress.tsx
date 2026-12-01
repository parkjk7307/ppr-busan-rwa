"use client";
// 7-1번 탭 9.2절 components/TxProgress: 체인에 쓰는 동작의 세 단계 "서명 기다림, 전송함, 확정됨" (4번 탭 3.5절).
// 확정까지 화면을 잠그지 않는다: 창을 덮지 않고, 그 동작의 단추만 겹쳐 누르지 못하게 한다.
// 단계가 바뀔 때의 움직임(잇는 선이 차오름, 완료 표시가 톡 튐)은 CSS만으로 한다(globals.css, DESIGN.md 8절). 상태 바뀜을 기다리게 하지 않는다.
import { useCallback, useRef, useState } from "react";
import type { Address } from "@solana/kit";
import { Addr } from "./Addr";
import { ErrorText } from "./ServerDown";
import { ApiError, ServerUnreachable, txErrorText } from "@/lib/api";
import { accountBytes, blockTimeOf, creationSignature, waitConfirmed } from "@/lib/chain";
import { ERR } from "@/lib/messages";
import { assertSignedBy, sendDirect, sendViaRelay } from "@/lib/tx";
import type { WalletApi } from "@/lib/wallet";
import { Time } from "./Time";
import { CheckCircleSolid, CloseCircle, Hourglass, Ico } from "./Icon";

export type TxStep = "idle" | "signing" | "sent" | "confirmed" | "error";
export interface TxState {
  step: TxStep;
  signature?: string;
  blockTime?: number | null;
  error?: string;
  /** 오류가 난 단계 */
  failedAt?: "signing" | "sent";
}

const STEPS: { key: Exclude<TxStep, "idle" | "error">; label: string }[] = [
  { key: "signing", label: "서명 기다림" },
  { key: "sent", label: "전송함" },
  { key: "confirmed", label: "확정됨" },
];

export type TxKind = "record" | "asset" | "issuer" | "revoke" | "commitment";

export interface RunOptions {
  wallet: WalletApi;
  /** relay: 중계 서버(API-01)로 보냄. direct: 관리 열쇠 지갑이 직접 보냄(S-05) */
  via: "relay" | "direct";
  kind: TxKind;
  /** 서명 자리가 빈 거래를 만듦. target은 이 거래가 만드는 계정(서버 응답을 받지 못했을 때 체인에서 확인하는 데 씀) */
  build: () => Promise<{ wire: Uint8Array; target?: Address }>;
  /** 만든 계정이 이미 있으면 확정으로 볼지 (계정을 만드는 거래만 true) */
  targetCreates?: boolean;
  /** 계정을 만들지 않는 거래(약속 변경)에서, 서버의 답을 받지 못했을 때 체인에 반영됐는지 직접 확인하는 함수 */
  confirmCheck?: () => Promise<boolean>;
}

export function useTx() {
  const [state, setState] = useState<TxState>({ step: "idle" });
  const busy = useRef(false);

  const run = useCallback(async (o: RunOptions): Promise<TxState> => {
    if (busy.current) return { step: "error", error: "이전 거래를 처리하는 중입니다." };
    busy.current = true;
    const done = (s: TxState) => { setState(s); busy.current = false; return s; };
    let target: Address | undefined;
    let signed: Uint8Array;
    try {
      setState({ step: "signing" });
      const built = await o.build();
      target = built.target;
      signed = await o.wallet.signTransaction(built.wire);
      assertSignedBy(signed, o.wallet.address);
    } catch (e) {
      return done({ step: "error", failedAt: "signing", error: txErrorText(e, o.kind) });
    }

    let signature: string | undefined;
    try {
      setState({ step: "sent" });
      if (o.via === "relay") {
        signature = await sendViaRelay(signed);
      } else {
        signature = await sendDirect(signed);
        setState({ step: "sent", signature });
        const r = await waitConfirmed(signature);
        if (r === null) return done({ step: "error", failedAt: "sent", signature, error: ERR.notConfirmed(signature) });
        if (!r.ok) return done({ step: "error", failedAt: "sent", signature, error: txErrorText({ message: JSON.stringify(r.err) }, o.kind) });
      }
    } catch (e) {
      // 서버의 답을 받지 못했거나 확정을 기다리다 시간이 다 됨: 체인에서 그 계정이 생겼는지 직접 확인 (같은 고유 번호라 두 번 올라가지 않음)
      const unknown = e instanceof ServerUnreachable || (e instanceof ApiError && e.code === "NOT_CONFIRMED");
      if (unknown && o.targetCreates && target && (await accountBytes(target).catch(() => null))) {
        signature = (e instanceof ApiError && typeof e.body.signature === "string" ? e.body.signature : null)
          ?? (await creationSignature(target).catch(() => null)) ?? undefined;
      } else if (unknown && o.confirmCheck && (await o.confirmCheck().catch(() => false))) {
        signature = e instanceof ApiError && typeof e.body.signature === "string" ? e.body.signature : undefined;
      } else {
        return done({ step: "error", failedAt: "sent", error: txErrorText(e, o.kind) });
      }
    }
    const blockTime = signature ? await blockTimeOf(signature).catch(() => null) : null;
    return done({ step: "confirmed", signature, blockTime });
  }, []);

  const reset = useCallback(() => { if (!busy.current) setState({ step: "idle" }); }, []);
  return { state, run, reset, busy: state.step === "signing" || state.step === "sent" };
}

export function TxProgress({ state }: { state: TxState }) {
  if (state.step === "idle") return null;
  const at = state.step === "error" ? (state.failedAt ?? "signing") : state.step;
  const reached = STEPS.findIndex((s) => s.key === at);
  return (
    <div className="tx-progress" data-testid="tx-progress" data-step={state.step} aria-live="polite">
      <ol className="tx-steps">
        {STEPS.map((s, i) => {
          const failed = state.step === "error" && i === reached;
          const status = failed ? "failed" : i < reached || (i === reached && s.key === "confirmed") ? "done" : i === reached ? "now" : "todo";
          // 단계의 모양: 끝남(채운 원 + 확인), 진행 중(모래시계), 멈춤(엑스), 아직(빈 원). 글자와 "(진행 중)", "(여기서 멈춤)"을 늘 함께 씀
          const mark = status === "done" ? <Ico icon={CheckCircleSolid} /> : status === "now" ? <Ico icon={Hourglass} /> : status === "failed" ? <Ico icon={CloseCircle} /> : <span className="tx-dot" aria-hidden />;
          return (
            <li key={s.key} className={`tx-step tx-${status}`} data-step-key={s.key} data-state={status}>
              <span className="tx-mark" aria-hidden>{mark}</span>{s.label}
              {status === "now" && <span className="muted"> (진행 중)</span>}
              {status === "failed" && <span> (여기서 멈춤)</span>}
            </li>
          );
        })}
      </ol>
      {state.signature && (
        <p className="tx-sig">거래 번호 <Addr value={state.signature} kind="tx" /></p>
      )}
      {state.step === "confirmed" && state.blockTime != null && (
        <p className="tx-sig">확정된 시각 <Time sec={state.blockTime} /></p>
      )}
      <ErrorText text={state.error ?? null} testId="tx-error" />
    </div>
  );
}
