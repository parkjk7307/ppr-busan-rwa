'use client';
// SCR-06 전달함에 올리기(4번 SCR-06, 7-1번 14.4절, P4-19·P4-23, D Task 8 DR-23). 수락했고 요청에 열쇠가 있는 카드 안에만 놓임(부르는 쪽이 정함).
// 카드 안의 작은 단계 흐름 handoff-upload(StepFlow inline): 파일 → 확인 → 올리기.
// ① 카드를 열 때 요청에 든 열쇠의 서명 검사(맞지 않거나 확인할 수 없으면 파일 단계에서 멈추고 고르기 칸도 그리지 않음)
// ② 파일 단계: 꾸러미를 고르면 한도(P4-19)를 넘는지 보고 읽어 다른 자산의 건수를 셈 → 확인 단계로
// ③ 확인 단계: 다른 자산의 건이 있으면 "계속"을 먼저, 그다음 받을 지갑과 되돌릴 수 없다는 글, 주 동작 "확인하고 올리기"
// ④ 올리기 단계: 잠그기·감싸기 → API-04 → 목록 다시 읽기. 실패하면 파일 단계로 돌아가 그 글을 보임
// - 잠그지 않은 꾸러미는 서버로 보내지 않음(sealForRequest를 거친 것만 올림). 고른 꾸러미는 이 컴포넌트의 ref에만 둠.
// - 2판 M2: 이메일 계정 표로 올림(api = lib/handoff-api.ts). 꾸러미 여러 개를 고르면 하나로 묶음(mergeBundlesV2, 2판 꾸러미만).
//   열쇠 서명은 요청한 증권사 계정의 서명 열쇠로 검사(requesterSigner, D-S3-5).
// - 화면을 잠그지 않음: 흐름은 이 카드 안에서만 움직이고 다른 카드는 그대로 쓸 수 있음.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Address } from '@solana/kit';
import { BundleError, mergeBundlesV2 } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import type { ContactRequestRow } from '../lib/api';
import type { HandoffApi } from '../lib/handoff-api';
import { requesterSigner } from '../lib/contact';
import { uiErrorText } from '../lib/errors';
import { bundleErrorText } from '../lib/bundle-verify';
import { fromBase64 } from '../lib/base64';
import {
  EncKeySigError, HandoffTooLargeError, SigCheckUnavailableError, handoffTooLarge, otherAssetCount, sealForRequest, verifyEncKeySig,
} from '../lib/handoff';
import { Addr } from './Addr';
import { Button } from './ui/Button';
import { DropZone } from './ui/DropZone';
import { StepFlow } from './ui/StepFlow';

type Step = 'file' | 'check' | 'send';
const STEPS: Step[] = ['file', 'check', 'send'];
type Sig = 'checking' | 'ok' | 'mismatch' | 'unavailable';
type Picked = { total: number; other: number; confirm: boolean };

export function HandoffUpload({ row, api, onUploaded }: { row: ContactRequestRow; api: HandoffApi; onUploaded(): Promise<void> }) {
  const signer = requesterSigner(row);
  const [sig, setSig] = useState<Sig>('checking');
  const [step, setStep] = useState<Step>('file');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  const [working, setWorking] = useState<'sealing' | 'uploading' | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bundle = useRef<Uint8Array | null>(null);

  // ① 열쇠 서명 검사: 카드를 열 때 바로(맞지 않으면 꾸러미를 고르기 전에 멈춤)
  useEffect(() => {
    let alive = true;
    const spki = row.encPubkey ? fromBase64(row.encPubkey) : null;
    const s = row.encPubkeySig ? fromBase64(row.encPubkeySig) : null;
    void (spki && s ? verifyEncKeySig(signer as Address, spki, s) : Promise.resolve(false)).then(
      (ok) => { if (alive) setSig(ok ? 'ok' : 'mismatch'); },
      // 이 브라우저가 검사할 수 없음: 서명이 틀렸다고 말하지 않고 따로 알림
      () => { if (alive) setSig('unavailable'); },
    );
    return () => { alive = false; };
  }, [row.encPubkey, row.encPubkeySig, signer]);

  const backToFile = () => {
    bundle.current = null;
    setPicked(null);
    setStep('file');
  };

  const pick = async (list: FileList | null) => {
    const fs = list ? Array.from(list) : [];
    if (fs.length === 0) return;
    setError(null);
    setDone(false);
    setTooLarge(false);
    bundle.current = null;
    setPicked(null);
    // 한도(P4-19)는 파일 크기로 읽기 전에: 넘으면 읽지도 잠그지도 않음(큰 파일로 화면이 멈추지 않게)
    if (handoffTooLarge(fs.reduce((n, f) => n + f.size, 0))) return setTooLarge(true);
    let parts: Uint8Array[];
    try {
      parts = await Promise.all(fs.map(async (f) => new Uint8Array(await f.arrayBuffer())));
    } catch {
      return setError(COPY.verify.readFailed);
    }
    try {
      // 여러 개면 하나로 묶음(같은 문서가 겹치면 하나만). 하나면 그대로
      const bytes = parts.length === 1 ? parts[0]! : mergeBundlesV2(parts);
      if (handoffTooLarge(bytes.length)) return setTooLarge(true);
      const { total, other } = otherAssetCount(bytes, row.asset);
      bundle.current = bytes;
      setPicked({ total, other, confirm: other === 0 });
      setStep('check');
    } catch (e) {
      setError(e instanceof BundleError ? bundleErrorText(e) : COPY.verify.readFailed);
    }
  };

  const upload = async () => {
    const b = bundle.current;
    if (!b || !picked?.confirm || working) return;
    setError(null);
    setDone(false);
    setStep('send');
    setWorking('sealing');
    try {
      const { blob, wrappedKey } = await sealForRequest(row, b);
      setWorking('uploading');
      await api.upload(row.id, blob, wrappedKey);
      bundle.current = null;
      setDone(true);
      setWorking(null);
      await onUploaded();
    } catch (e) {
      bundle.current = null;
      setPicked(null);
      setWorking(null);
      setStep('file');
      if (e instanceof EncKeySigError) return setSig('mismatch');
      if (e instanceof SigCheckUnavailableError) return setSig('unavailable');
      if (e instanceof HandoffTooLargeError) return setTooLarge(true);
      setError(uiErrorText(e));
    }
  };

  const label: Record<Step, string> = { file: COPY.handoff.stepFile, check: COPY.handoff.stepCheck, send: COPY.handoff.stepSend };
  const steps = STEPS.map((id) => ({ id, label: label[id] }));
  const errorLine = error && <p className="error-line" role="alert">{error}</p>;

  let body: ReactNode;
  switch (step) {
    case 'file':
      body = (
        <>
          <StepFlow.Question title={COPY.handoff.qFile} sub={sig === 'ok' ? COPY.handoff.uploadHint : undefined} />
          <div className="handoff-body">
            {sig === 'checking' && <p className="handoff-status" role="status">{COPY.handoff.sigChecking}</p>}
            {sig === 'mismatch' && <p className="error-line" role="alert" data-testid="handoff-sig-mismatch">{COPY.handoff.sigMismatch}</p>}
            {sig === 'unavailable' && <p className="error-line" role="alert" data-testid="handoff-sig-unavailable">{COPY.handoff.sigUnavailable}</p>}
            {sig === 'ok' && (
              <DropZone
                testId="handoff-upload-file" accept=".zip,application/zip" multiple title={COPY.handoff.uploadFileLabel} sub={COPY.inbox.filesSub}
                onChange={(e) => {
                  const input = e.currentTarget;
                  void pick(input.files).finally(() => { input.value = ''; });
                }}
              />
            )}
            {tooLarge && <p className="error-line" role="alert" data-testid="handoff-too-large">{COPY.errors.TOO_LARGE}</p>}
            {done && <p className="handoff-status" role="status" data-testid="handoff-upload-done">{COPY.handoff.uploadDone}</p>}
            {errorLine}
          </div>
          <StepFlow.Primary label={COPY.ui.next} disabled={!picked} hint={!picked && sig === 'ok' ? COPY.handoff.pickFirst : undefined} onClick={() => setStep('check')} />
        </>
      );
      break;
    case 'check':
      body = (
        <>
          <StepFlow.Question title={COPY.handoff.qCheck} />
          <div className="handoff-body">
            {picked && (
              <p className="handoff-status" data-testid="handoff-other-asset" data-count={picked.other}>
                {t(COPY.handoff.bundleCount, { total: picked.total, count: picked.other })}
              </p>
            )}
            {picked && !picked.confirm && (
              <div className="handoff-ask">
                <p>{COPY.handoff.otherAssetAsk}</p>
                <div className="req-actions">
                  <Button variant="line" size="sm" data-testid="handoff-continue" onClick={() => setPicked({ ...picked, confirm: true })}>
                    {COPY.handoff.continue}
                  </Button>
                  <Button variant="quiet" size="sm" onClick={backToFile}>{COPY.handoff.cancel}</Button>
                </div>
              </div>
            )}
            {picked?.confirm && (
              <div className="handoff-confirm" role="status" data-testid="handoff-upload-confirm">
                <p className="handoff-recipient" data-testid="handoff-recipient" data-wallet={signer}>
                  <span className="handoff-recipient-label">{COPY.handoff.recipientLabel}</span>
                  {row.requesterCompany ? <span data-user-text="">{row.requesterCompany}</span> : null} <Addr value={signer} />
                </p>
                <p className="handoff-irreversible">{COPY.handoff.irreversible}</p>
              </div>
            )}
          </div>
          <StepFlow.Primary
            label={COPY.handoff.uploadButton} testId="handoff-upload-button" disabled={!picked?.confirm} onClick={() => { void upload(); }}
          />
        </>
      );
      break;
    case 'send':
      body = (
        <>
          <StepFlow.Question title={done ? COPY.handoff.qSent : COPY.handoff.qSending} />
          <div className="handoff-body">
            {working && (
              <p className="handoff-status" role="status" data-testid="handoff-progress" data-stage={working}>
                {working === 'sealing' ? COPY.handoff.sealing : COPY.handoff.uploading}
              </p>
            )}
            {done && <p className="handoff-status" role="status" data-testid="handoff-upload-done">{COPY.handoff.uploadDone}</p>}
          </div>
          <StepFlow.Primary label={COPY.handoff.uploadAgain} disabled={!!working} onClick={backToFile} />
        </>
      );
      break;
  }

  return (
    <div className="handoff-area" data-testid="handoff-upload">
      <StepFlow
        name="handoff-upload" variant="inline" title={COPY.handoff.uploadTitle} steps={steps} current={step}
        onStep={(id) => setStep(id as Step)}
        hideBack={step === 'send'}
      >
        {body}
      </StepFlow>
    </div>
  );
}
