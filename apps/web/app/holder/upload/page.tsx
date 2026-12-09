'use client';
// 문서 올리기 다섯 단계(2판 M1, 캔버스 Upload-Step1~4·Done·Fail, 설계서 6.3절). HolderShell 안.
// 1 자산·문서 고르기(+ 직접 입력 이름, 어느 기간 문서인가요) → 2 파일(이 기기에서 지문만, 서버로 보내지 않음. 같은 파일이면 Fail ③)
// → 3 확인(공개 장부에 남는 것·남지 않는 것, 꾸러미 사본 저장해야 보낼 수 있음) → 4 서명·보내기(세 단계, 화면 잠그지 않음) → 5 끝(지문·기록번호·한국 시각·Solana 링크).
// - 순번(이 문서의 몇 번째)은 3단계에 들어설 때 문서 카운터에서 읽음. 그사이 다른 창에서 같은 문서가 먼저 올라가면(순번 경쟁)
//   중계 서버가 보내기 전에 거부하고(수수료 없음) 이 화면은 순번을 다시 읽어 3단계로 돌아감: 꾸러미를 새로 저장한 뒤 다시 서명.
// - 안 됐을 때(Fail): 서명 취소 → 다시 서명하기·처음부터, 보내지 못함 → 새로 보내기(새 요청)·나중에 하기, 같은 파일 → 그 기록 보기·다른 파일 고르기.
// - 고쳐 올리기(?fix=<기록 주소>, 올린 문서의 줄에서): 자산·문서·순번은 그 기록, 고치는 까닭을 고르고, 정정 순번은 체인에서 새로 읽음(B2 규칙, 3건까지).
// - 원본 파일과 꾸러미는 이 기기 밖으로 나가지 않음. 중계 서버로는 거래와 기간 표시만. 직접 입력 문서 이름은 서버의 이름표(체인에는 번호만).
// - 배치는 와이어플로우 "고객사 나~라"(D-LIVE-28): 제목 + 단계 줄, 1단계는 왼쪽 자산 / 오른쪽 문서 목록·문서 기간·다음,
//   2단계는 요약 카드 + 놓는 칸 / 오른쪽 안내 카드, 3단계는 남는 것·남지 않는 것 두 칸 + 꾸러미 사본 줄, 끝은 세 단계 줄 + 결과 카드(왼쪽 값, 오른쪽 노선과 다음 할 일)
// - 이름표: upload-steps, upload-asset-option(data-asset), upload-doc-option(data-doc), upload-custom-name, upload-period, upload-next-file,
//   upload-file, upload-fp(data-value), upload-next-confirm, confirm-values, upload-seq(data-seq), upload-bundle-save, upload-bundle-saved, sign-button,
//   tx-progress, upload-fail(data-kind), upload-resign, upload-resend, upload-restart, upload-later, upload-pick-other, upload-same-record,
//   upload-race(data-seq), upload-result(data-record, data-fp), upload-solana, upload-another, upload-see-list, upload-fix-target, upload-reason
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import type { Address } from '@solana/kit';
import Check from '@neaticons/react/sharp-stroke/check';
import { formatKst, newSalt, requiredDocs, toHex } from '@ppr/core';
import { sampleDocFile } from '../../../lib/demo-sample';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { readChainNow, webRpc } from '../../../lib/chain';
import { explorerUrl, shortAddr } from '../../../lib/format';
import { loadHolderAssets, toHolderAssetView, uploadRows, docName, type HolderAsset } from '../../../lib/holder';
import { RelayClient } from '../../../lib/api';
import {
  CorrectionLimitError, NoOriginalError, UploadedFiles, nextCorrection, nextSeq, prepareUpload, readCurrentSchema, readRecordCreatedAt, saveFile,
  settleSendError, submitUpload,
  type MultiRpc, type PreparedUpload, type UploadedFile,
} from '../../../lib/upload';
import { UPLOAD_STEPS, fileSizeText, periodLabel, periodOptions, type FailureKind, type UploadStep } from '../../../lib/upload-view';
import { HolderShell, type HolderCtx } from '../../../components/holder/HolderShell';
import { useAccount } from '../../../components/AccountProvider';
import { TxProgress, useTxProgress } from '../../../components/TxProgress';
import { fill } from '../../../components/ui/fill';
import { Button, buttonClass } from '../../../components/ui/Button';
import { DropZone } from '../../../components/ui/DropZone';
import { LineBadge, StationLine, StationMonths } from '../../../components/market/LineMark';
import { lineStyle } from '../../../lib/category-line';

export default function UploadPage() {
  return <HolderShell current="upload">{(ctx) => <Upload ctx={ctx} />}</HolderShell>;
}

type DocPick = number | 'custom' | null;
type Fix = { record: string; asset: string; docType: number; seq: number; schema: string; correction: number | null };
type Done = { record: Address; createdAt: number | null; docHash: string };
type Fail = { kind: FailureKind | 'sameFile'; text: string; same?: UploadedFile };

const STEP_LABEL: Record<UploadStep, string> = {
  pick: COPY.holder.stepPick, file: COPY.holder.stepFile, confirm: COPY.holder.stepConfirm, sign: COPY.holder.stepSign, done: COPY.holder.stepDone,
};

function Upload({ ctx }: { ctx: HolderCtx }) {
  const { client } = useAccount();
  const relay = useMemo(() => new RelayClient(WEB_CONFIG.relayUrl, () => null), []);
  const uploaded = useMemo(() => new UploadedFiles(ctx.signer.address), [ctx.signer.address]);
  const [assets, setAssets] = useState<HolderAsset[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [chainNow, setChainNow] = useState<number | null>(null);
  const [step, setStep] = useState<UploadStep>('pick');
  const [asset, setAsset] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocPick>(null);
  const [customName, setCustomName] = useState('');
  const [docType, setDocType] = useState<number | null>(null);
  const [period, setPeriod] = useState('');
  const [fix, setFix] = useState<Fix | null>(null);
  const [reason, setReason] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [salt, setSalt] = useState<Uint8Array | null>(null);
  const [seq, setSeq] = useState<number | null>(null);
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null);
  const [packSaved, setPackSaved] = useState<string | null>(null);
  const [race, setRace] = useState<number | null>(null);
  const [fail, setFail] = useState<Fail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [progress, onStage, resetProgress] = useTxProgress();
  const sending = useRef(false);

  const load = useCallback(async () => {
    readChainNow(webRpc()).then((c) => setChainNow(c.now), () => {});
    try {
      setAssets(await loadHolderAssets(ctx.signer.address));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [ctx.signer.address]);
  useEffect(() => { void load(); }, [load]);

  // 주소의 ?asset=&doc=(내 자산의 "올리기"), ?fix=<기록>(올린 문서의 "고쳐 올리기"). 처음 한 번만
  const fromQuery = useRef(false);
  useEffect(() => {
    if (!assets || fromQuery.current) return;
    fromQuery.current = true;
    const q = new URLSearchParams(window.location.search);
    const fixRecord = q.get('fix');
    if (fixRecord) {
      const row = uploadRows(assets).find((r) => r.record === fixRecord && r.correction === 0);
      if (row) {
        setFix({ record: row.record, asset: row.asset, docType: row.docType, seq: row.seq, schema: row.schema, correction: null });
        setAsset(row.asset);
        setDocType(row.docType);
        return;
      }
    }
    const a = q.get('asset');
    if (a && assets.some((x) => x.result.asset === a)) setAsset(a);
    else if (assets.length > 0) setAsset(assets[0]!.result.asset);
    const d = Number(q.get('doc'));
    if (Number.isInteger(d) && d > 0) setDoc(d);
  }, [assets]);

  const cur = assets?.find((x) => x.result.asset === asset) ?? null;
  const curView = useMemo(() => (cur ? toHolderAssetView(cur) : null), [cur]);
  const labeled = useMemo(() => (cur ? [...cur.labels.entries()].sort((a, b) => a[0] - b[0]) : []), [cur]);
  const docText = (dt: number | null) => (dt === null ? '' : docName(dt, cur?.labels));
  const pickedDocText = fix ? docText(fix.docType) : doc === 'custom' ? (customName.trim() || COPY.holder.summaryCustom) : docText(typeof doc === 'number' ? doc : null);
  const docLine = period ? `${pickedDocText} · ${periodLabel(period)}` : pickedDocText;

  const restart = () => {
    if (sending.current) return;
    setStep('pick');
    setFix(null);
    setDoc(null);
    setDocType(null);
    setCustomName('');
    setPeriod('');
    setFile(null);
    setSalt(null);
    setSeq(null);
    setPrepared(null);
    setPackSaved(null);
    setRace(null);
    setFail(null);
    setError(null);
    setDone(null);
    resetProgress();
  };

  // 1 → 2: 직접 입력이면 서버에서 문서 번호를 받음(이름은 서버에만), 고쳐 올리기면 정정 순번을 체인에서 읽음
  const toFile = async () => {
    if (busy || !cur) return;
    setError(null);
    setBusy(true);
    try {
      if (fix) {
        try {
          const n = await nextCorrection(webRpc() as unknown as MultiRpc, WEB_CONFIG.addresses, {
            asset: fix.asset as Address, holder: ctx.signer.address, docType: fix.docType, seq: fix.seq, schema: fix.schema as Address,
          });
          setFix({ ...fix, correction: n.correction });
        } catch (e) {
          setError(e instanceof CorrectionLimitError ? COPY.holder.fixLimit : e instanceof NoOriginalError ? COPY.holder.fixNoOriginal : COPY.errors.CHAIN_UNAVAILABLE);
          return;
        }
      } else if (doc === 'custom') {
        if (customName.trim() === '') { setError(COPY.holder.customNeed); return; }
        try {
          const r = await client.request<{ docType: number }>('POST', '/api/doc-labels', { asset: cur.result.asset, name: customName.trim() });
          setDocType(r.docType);
          cur.labels.set(r.docType, customName.trim());
        } catch {
          setError(COPY.holder.customFailed);
          return;
        }
      } else if (typeof doc === 'number') {
        setDocType(doc);
      } else {
        return;
      }
      setStep('file');
    } finally {
      setBusy(false);
    }
  };

  // 2: 파일을 고르면 소금을 한 번 만들고 지문을 만듦. 이 기기에서 이미 올린 같은 파일이면 Fail ③
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    await acceptFile(f.name, new Uint8Array(await f.arrayBuffer()));
  };
  /** 고른 파일(또는 샘플 파일)을 받음: 같은 파일을 이미 올렸는지 보고, 소금을 새로 */
  const acceptFile = async (name: string, bytes: Uint8Array): Promise<boolean> => {
    setFail(null);
    setPrepared(null);
    setPackSaved(null);
    const same = await uploaded.find(bytes);
    setFile({ name, bytes });
    setSalt(newSalt());
    if (same) setFail({ kind: 'sameFile', text: COPY.holder.failSameText, same });
    return !same;
  };
  // 샘플 파일로 해 보기(데모 모드, D-LIVE-20): 샘플을 만들어 받고, 지문이 준비되면 바로 3단계로
  const [autoNext, setAutoNext] = useState(false);
  const pickSample = async () => {
    const f = sampleDocFile({ asset: cur?.name ?? '', doc: pickedDocText, period: period ? periodLabel(period) : '', at: Math.floor(Date.now() / 1000) });
    if (await acceptFile(f.name, f.bytes)) setAutoNext(true);
  };
  const fp = useMemo(() => (file && salt && asset && docType !== null ? prepareUpload({
    asset: asset as Address, holder: ctx.signer.address, docType, seq: 0, file, now: 0, salt,
  }).docHash : null), [file, salt, asset, docType, ctx.signer.address]);

  /** 3단계 준비: 순번(원본은 문서 카운터, 고쳐 올리기는 그 기록의 순번)을 읽고 꾸러미를 만듦 */
  const prepare = async (): Promise<number | null> => {
    if (!file || !salt || !asset || docType === null) return null;
    let s: number;
    try {
      s = fix ? fix.seq : await nextSeq(webRpc(), asset as Address, docType, WEB_CONFIG.addresses.program);
    } catch {
      setError(COPY.errors.CHAIN_UNAVAILABLE);
      return null;
    }
    let now = chainNow ?? 0;
    try { now = (await readChainNow(webRpc())).now; } catch { /* 앞서 읽은 체인 시계 */ }
    setSeq(s);
    setPrepared(prepareUpload({
      asset: asset as Address, holder: ctx.signer.address, docType, seq: s, correction: fix?.correction ?? 0, file, now, salt, period,
    }));
    setPackSaved(null);
    return s;
  };
  const toConfirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if ((await prepare()) !== null) setStep('confirm');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!autoNext || !file || !salt || busy) return;
    setAutoNext(false);
    void toConfirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNext, file, salt, busy]);

  const savePack = () => {
    if (!prepared) return;
    saveFile(prepared.bundle, prepared.fileName);
    setPackSaved(prepared.fileName);
  };

  // 4: 서명하고 보내기. 누를 때마다 새 거래(같은 순번이면 같은 기록 주소라 두 번 남지 않음)
  const send = async () => {
    if (sending.current || !prepared || !asset || docType === null || seq === null || !file) return;
    sending.current = true;
    setBusy(true);
    setFail(null);
    setRace(null);
    resetProgress();
    setStep('sign');
    const correction = fix && fix.correction ? fix.correction : 0;
    // 새 원본의 양식은 보내기 직전 체인 설정에서(최종 검토 Minor 4). 정정은 원본의 양식(fix.schema)
    const addresses = correction ? WEB_CONFIG.addresses : { ...WEB_CONFIG.addresses, schema: await readCurrentSchema(webRpc(), WEB_CONFIG.addresses) };
    const finish = async (record: Address, createdAt: number | null) => {
      await uploaded.add(file.bytes, { record, asset: asset as Address, docType, createdAt: createdAt ?? 0, docHash: toHex(prepared.docHash) });
      setDone({ record, createdAt, docHash: toHex(prepared.docHash) });
      setStep('done');
      void load();
    };
    try {
      const r = await submitUpload({ rpc: webRpc(), addresses }, relay, ctx.signer, {
        asset: asset as Address, docType, seq, docHash: prepared.docHash, period: period || undefined,
        ...(correction ? { correction, reason, schema: fix!.schema as Address } : {}),
      }, onStage);
      await finish(r.attestation, await readRecordCreatedAt(webRpc(), r.attestation));
    } catch (e) {
      // 정말 안 올라갔는지 그 기록 주소를 읽어 봄(최종 검토 I-2): 내 지문이 있으면 올라간 것(끝 화면), 남의 지문이면 순번 경쟁
      const f = await settleSendError(e, {
        rpc: webRpc(), addresses, docHash: prepared.docHash,
        p: { asset: asset as Address, holder: ctx.signer.address, docType, seq, correction, ...(correction ? { schema: fix!.schema as Address } : {}) },
      });
      if (f.kind === 'landed') {
        await finish(f.record, f.createdAt);
      } else if (f.kind === 'seqRace' && !fix) {
        // 순번 경쟁: 순번을 다시 읽고 확인 단계로(꾸러미를 새로 저장해야 보낼 수 있음)
        const s = await prepare();
        setRace(s);
        setStep('confirm');
      } else {
        setFail(f);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const at = UPLOAD_STEPS.indexOf(step);
  const doneReq = curView && done ? curView : null;
  const opts = chainNow !== null ? periodOptions(chainNow) : [];

  if (loadFailed) return <p className="error-line" role="alert">{COPY.holder.loadFailed}</p>;
  if (!assets) return <p className="muted-line" role="status">{COPY.common.loading}</p>;
  if (assets.length === 0) {
    return (
      <section className="hv-panel" data-testid="holder-assets-empty" aria-labelledby="hv-empty-h">
        <h1 id="hv-empty-h" className="hv-title">{COPY.holder.navUpload}</h1>
        <p>{COPY.holder.assetsEmpty}</p>
        <Link href="/holder/assets" className={buttonClass('primary')}>{COPY.holder.navAssets}</Link>
      </section>
    );
  }

  return (
    <>
      <h1 className="hv-title up-title">{COPY.holder.navUpload}</h1>
      <ol className="hv-steps" aria-label={COPY.holder.stepsLabel} data-testid="upload-steps" data-step={step}>
        {UPLOAD_STEPS.map((s, i) => (
          <li key={s} data-state={i < at || step === 'done' ? 'done' : i === at ? 'current' : 'todo'} aria-current={i === at ? 'step' : undefined}>
            <span className="hv-n">{i < at || step === 'done' ? <Check width={14} height={14} aria-hidden="true" /> : i + 1}</span>{STEP_LABEL[s]}
          </li>
        ))}
      </ol>

      {step === 'pick' && (
        <div className="up-pick">
          {/* 왼쪽: 어느 자산의 문서인가요? */}
          <fieldset className="up-assets" data-testid="upload-asset" disabled={!!fix}>
            <legend>{COPY.holder.assetLegend}</legend>
            {assets.filter((a) => !fix || a.result.asset === fix.asset).map((a) => {
              const v = toHolderAssetView(a);
              return (
                <label key={a.result.asset} className="up-asset" style={lineStyle(v.category)}>
                  <input type="radio" name="asset" data-testid="upload-asset-option" data-asset={a.result.asset}
                    checked={asset === a.result.asset} onChange={() => { setAsset(a.result.asset); setDoc(null); }} />
                  <LineBadge category={v.category} />
                  <span className="hv-choice-body">
                    <strong data-user-text="">{a.name}</strong>
                    <span className="hv-sub hv-num">{fill(t(COPY.holder.assetSub, { total: v.reqTotal, done: v.reqDone }), { code: <span className="hv-mono">{v.code}</span> })}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          {/* 오른쪽: 어떤 문서인가요? + 문서 기간 + 다음 */}
          <section className="hv-panel up-docs" aria-labelledby="up-docs-h" style={curView ? lineStyle(curView.category) : undefined}>
            {fix ? (
              <div className="up-fix" data-testid="upload-fix-target">
                <h2 id="up-docs-h" className="hv-h2-sm">{t(COPY.holder.fixTarget, { doc: docText(fix.docType), seq: fix.seq + 1 })}</h2>
                <fieldset className="up-reason" data-testid="upload-reason">
                  <legend>{COPY.holder.reasonLegend}</legend>
                  <div className="hv-choices">
                    {([1, 2, 3] as const).map((n) => (
                      <label key={n} className="hv-choice">
                        <input type="radio" name="reason" checked={reason === n} onChange={() => setReason(n)} />
                        <span className="hv-choice-body"><strong>{COPY.holder[`reason${n}`]}</strong></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Button variant="quiet" size="sm" onClick={restart}>{COPY.holder.fixCancel}</Button>
              </div>
            ) : (
              <>
                <h2 id="up-docs-h" className="hv-h2-sm">{COPY.holder.docLegend}</h2>
                {cur && curView && (
                  <div className="up-doc-list" data-testid="upload-doc" role="radiogroup" aria-labelledby="up-docs-h">
                    {requiredDocs(cur.result.assetType).map((d) => {
                      const last = curView.lastByDoc.get(d);
                      return (
                        <label key={d} className="up-doc" data-has={last ? 'true' : 'false'}>
                          <input type="radio" name="doc" data-testid="upload-doc-option" data-doc={d} checked={doc === d} onChange={() => setDoc(d)} />
                          <span className="up-dot" aria-hidden="true" />
                          <strong>{docText(d)}</strong>
                          <span className="hv-sub hv-num">{last ? t(COPY.holder.docLast, { ym: formatKst(last).slice(0, 7) }) : COPY.holder.docMissing}</span>
                          <span className="up-picked">{doc === d ? COPY.holder.docPicked : ''}</span>
                        </label>
                      );
                    })}
                    {labeled.map(([d, name]) => (
                      <label key={d} className="up-doc" data-has="true">
                        <input type="radio" name="doc" data-testid="upload-doc-option" data-doc={d} checked={doc === d} onChange={() => setDoc(d)} />
                        <span className="up-dot" aria-hidden="true" />
                        <strong data-user-text="">{name}</strong>
                        <span className="hv-sub">{COPY.holder.docLabeled}</span>
                        <span className="up-picked">{doc === d ? COPY.holder.docPicked : ''}</span>
                      </label>
                    ))}
                    <label className="up-doc" data-has="false">
                      <input type="radio" name="doc" data-testid="upload-doc-option" data-doc="custom" checked={doc === 'custom'} onChange={() => setDoc('custom')} />
                      <span className="up-dot" aria-hidden="true" />
                      <strong>{COPY.holder.docCustom}</strong>
                      <span className="hv-sub">{COPY.holder.docCustomSub}</span>
                      <span className="up-picked">{doc === 'custom' ? COPY.holder.docPicked : ''}</span>
                    </label>
                  </div>
                )}
                {doc === 'custom' && (
                  <div className="hv-field">
                    <label htmlFor="cname">{COPY.holder.customLabel}</label>
                    <input id="cname" className="hv-input" data-testid="upload-custom-name" maxLength={50} placeholder={COPY.holder.customPlaceholder}
                      value={customName} onChange={(e) => setCustomName(e.target.value)} />
                    <span className="hv-sub">{COPY.holder.customHint}</span>
                  </div>
                )}
              </>
            )}
            {error && <p className="error-line" role="alert">{error}</p>}
            <div className="up-foot">
              <label htmlFor="period" className="hv-sub">{COPY.holder.periodShort}</label>
              <select id="period" className="hv-input" data-testid="upload-period" value={period} onChange={(e) => setPeriod(e.target.value)}>
                {opts.map((o) => <option key={o.value || 'none'} value={o.value}>{o.label}</option>)}
                {opts.length === 0 && <option value="">{COPY.holder.periodNone}</option>}
              </select>
              <Button data-testid="upload-next-file" disabled={busy || !cur || (!fix && doc === null)} onClick={() => { void toFile(); }}>{COPY.holder.nextFile}</Button>
            </div>
          </section>
        </div>
      )}

      {step === 'file' && (
        <div className="up-file">
          <div className="up-file-main">
            {cur && curView && (
              <section className="hv-panel up-sum" style={lineStyle(curView.category)}>
                <LineBadge category={curView.category} />
                <span className="hv-choice-body">
                  <strong data-user-text="">{cur.name}</strong>
                  <span className="hv-sub hv-num">{fill(t(COPY.holder.assetSub, { total: curView.reqTotal, done: curView.reqDone }), { code: <span className="hv-mono">{curView.code}</span> })}</span>
                </span>
                <span className="up-chip" data-user-text="">{docLine}</span>
                <button type="button" className="hv-link up-change" onClick={() => setStep('pick')}>{COPY.holder.change}</button>
              </section>
            )}
            <div className="up-drop" data-sample={WEB_CONFIG.demoLogin ? 'true' : undefined}>
              <DropZone testId="upload-file" title={COPY.holder.dropText} sub={COPY.holder.dropSub} onChange={(e) => { void onFile(e); }} />
              {WEB_CONFIG.demoLogin && (
                <Button variant="line" data-testid="upload-sample" disabled={busy} onClick={() => { void pickSample(); }}>{COPY.holder.sampleButton}</Button>
              )}
            </div>
            {WEB_CONFIG.demoLogin && <p className="hv-sub">{COPY.holder.sampleNote}</p>}
            {file && (
              <section className="hv-panel up-picked-file" aria-labelledby="file-h">
                <h2 id="file-h" className="hv-h2-sm" data-user-text="">{file.name}</h2>
                <span className="hv-sub hv-num">{t(COPY.holder.fileOnDevice, { size: fileSizeText(file.bytes.length) })}</span>
                {fp && (
                  <span className="hv-sub">{COPY.holder.fpMade}{' '}
                    <span className="hv-mono" data-testid="upload-fp" data-value={toHex(fp)}>{shortAddr(toHex(fp))}</span>
                  </span>
                )}
              </section>
            )}
            {fail?.kind === 'sameFile' && <FailCard fail={fail} docText={docText} onPickOther={() => { setFail(null); setFile(null); }} />}
            {error && <p className="error-line" role="alert">{error}</p>}
            <div className="hv-bar">
              <Button variant="line" onClick={() => setStep('pick')}>{COPY.holder.prev}</Button>
              <Button data-testid="upload-next-confirm" disabled={busy || !file || fail?.kind === 'sameFile'} onClick={() => { void toConfirm(); }}>{COPY.holder.nextConfirm}</Button>
            </div>
          </div>
          <aside className="hv-panel up-info">
            <h2 className="hv-h2-sm">{COPY.holder.localTitle}</h2>
            <p className="hv-sub">{COPY.holder.localText}</p>
          </aside>
        </div>
      )}

      {step === 'confirm' && prepared && cur && seq !== null && (
        <>
          {race !== null && (
            <section className="hv-fail" data-testid="upload-race" data-seq={race} role="alert">
              <h2>{COPY.holder.failRaceTitle}</h2>
              <p>{COPY.holder.failRaceText}</p>
              <p className="hv-sub">{t(COPY.holder.failRaceSeq, { n: race + 1 })}</p>
            </section>
          )}
          <div className="up-confirm">
            <section className="hv-panel" aria-labelledby="yes-h">
              <h2 id="yes-h" className="hv-h2-sm">{COPY.holder.yesTitle}</h2>
              <dl className="up-rows" data-testid="confirm-values">
                <div><dt>{COPY.holder.yesFp}</dt><dd className="hv-mono" data-value={toHex(prepared.docHash)}>{shortAddr(toHex(prepared.docHash))}</dd></div>
                <div><dt>{COPY.holder.yesDoc}</dt><dd data-user-text="">{docLine}</dd></div>
                <div>
                  <dt>{COPY.holder.yesSeq}</dt>
                  <dd data-testid="upload-seq" data-seq={seq}>
                    {t(COPY.holder.seqValue, { n: seq + 1 })}{fix?.correction ? ` · ${t(COPY.holder.fixBadge, { n: fix.correction })}` : ''}
                  </dd>
                </div>
                <div><dt>{COPY.holder.yesAsset}</dt><dd className="hv-mono">{shortAddr(cur.result.asset)}</dd></div>
                <div><dt>{COPY.holder.yesTime}</dt><dd>{COPY.holder.yesTimeValue}</dd></div>
                <div><dt>{COPY.holder.yesWho}</dt><dd data-user-text="">{t(COPY.holder.yesWhoValue, { company: ctx.account.company ?? '' })}</dd></div>
              </dl>
              <p className="hv-sub">{COPY.holder.yesNote}</p>
            </section>
            <section className="up-no" aria-labelledby="no-h">
              <h2 id="no-h" className="hv-h2-sm">{COPY.holder.noTitle}</h2>
              <dl className="up-rows">
                <div><dt>{COPY.holder.noRowContent}</dt><dd>{COPY.holder.noValue}</dd></div>
                <div><dt>{COPY.holder.noRowCompany}</dt><dd>{COPY.holder.noValue}</dd></div>
                <div><dt>{COPY.holder.noRowMoney}</dt><dd>{COPY.holder.noValue}</dd></div>
                <div><dt data-user-text="">{t(COPY.holder.noName, { name: file?.name ?? '' })}</dt><dd>{COPY.holder.noValue}</dd></div>
              </dl>
              <p className="hv-sub">{COPY.holder.noFile}</p>
            </section>
          </div>
          <section className="up-pack" aria-labelledby="pack-h" data-saved={packSaved ? 'true' : 'false'}>
            <span className="up-pack-mark" aria-hidden="true">{packSaved && <Check width={14} height={14} />}</span>
            <div className="up-pack-body">
              <h2 id="pack-h" className="hv-h2-sm">{COPY.holder.packTitle}</h2>
              <p className="hv-sub">{COPY.holder.packLead}</p>
              {packSaved && <span className="hv-sub hv-num" data-testid="upload-bundle-saved" role="status">{t(COPY.holder.packSaved, { name: packSaved })}</span>}
            </div>
            <Button variant="line" data-testid="upload-bundle-save" onClick={savePack}>{COPY.holder.packSave}</Button>
          </section>
          <div className="hv-bar">
            <Button variant="line" onClick={() => setStep('file')}>{COPY.holder.prev}</Button>
            <span className="hv-bar-end">
              {!packSaved && <span className="hv-sub">{COPY.holder.packNeed}</span>}
              <Button data-testid="sign-button" disabled={!packSaved || busy} onClick={() => { void send(); }}>{COPY.holder.signSend}</Button>
            </span>
          </div>
        </>
      )}

      {step === 'sign' && (
        <>
          {progress && <div className="up-stages"><TxProgress stage={progress.stage} text={fail ? undefined : progress.text} reached={progress.reached} signature={progress.signature} /></div>}
          <section className="hv-panel up-wait">
            <h2 className="hv-q">
              {progress?.stage === 'failed' ? COPY.holder.failOtherTitle
                : progress?.stage === 'sent' ? COPY.holder.q4Sent : progress?.stage === 'confirmed' ? COPY.holder.q4Confirmed
                : ctx.signer.kind === 'browser' ? COPY.holder.q4WaitBrowser : COPY.holder.q4Wait}
            </h2>
            <p className="hv-sub" data-user-text="">{docLine} · {COPY.holder.doneFp} <span className="hv-mono">{prepared ? shortAddr(toHex(prepared.docHash)) : ''}</span></p>
            <p className="hv-sub">{ctx.signer.kind === 'browser' ? COPY.holder.browserKeyNote : COPY.holder.walletNote}</p>
            <p className="hv-sub">{COPY.holder.notLocked}<Link href="/holder/uploads" className="hv-link">{COPY.holder.notLockedLink}</Link></p>
          </section>
          {fail && (
            <FailCard
              fail={fail} docText={docText} docLine={docLine} fileName={file?.name ?? ''}
              onResign={() => { void send(); }} onRestart={restart}
            />
          )}
        </>
      )}

      {step === 'done' && done && cur && (
        <>
          {progress && <div className="up-stages"><TxProgress stage={progress.stage} reached={progress.reached} signature={progress.signature} /></div>}
          <section className="hv-panel up-done" aria-labelledby="done-h" data-testid="upload-result" data-record={done.record} data-fp={done.docHash}>
            <div className="up-done-main">
              <h2 id="done-h" className="hv-title">{COPY.holder.doneTitle}</h2>
              <p className="hv-sub">{COPY.holder.doneLead}</p>
              <dl className="up-rows">
                <div><dt>{COPY.holder.doneDoc}</dt><dd data-user-text="">{docLine}</dd></div>
                <div><dt>{COPY.holder.doneAsset}</dt><dd data-user-text="">{cur.name}</dd></div>
                <div><dt>{COPY.holder.doneFp}</dt><dd className="hv-mono" title={done.docHash}>{shortAddr(done.docHash)}</dd></div>
                <div><dt>{COPY.holder.doneNo}</dt><dd className="hv-mono" title={done.record} data-testid="upload-record-no">{shortAddr(done.record)}</dd></div>
                <div><dt>{COPY.holder.doneTime}</dt><dd className="hv-num" data-testid="upload-time">{done.createdAt !== null ? formatKst(done.createdAt) : COPY.common.loading}</dd></div>
              </dl>
              <div className="hv-row">
                <a className="hv-sol" data-testid="upload-solana" href={explorerUrl('address', done.record, WEB_CONFIG.addresses.cluster, WEB_CONFIG.rpcUrl)}
                  target="_blank" rel="noopener noreferrer" aria-label={t(COPY.holder.solanaAria, { doc: pickedDocText })}>
                  {COPY.holder.solana} <span aria-hidden="true">↗</span>
                </a>
                <span className="hv-sub"><strong>{COPY.holder.solanaStrong}</strong>{COPY.holder.solanaNote} {WEB_CONFIG.addresses.cluster === 'devnet' ? COPY.holder.solanaDevnet : COPY.holder.solanaLocal}</span>
              </div>
            </div>
            <div className="up-done-side" style={doneReq ? lineStyle(doneReq.category) : undefined}>
              {doneReq && (
                <>
                  <p className="ha-h hv-num" data-user-text="">
                    {t(COPY.holder.doneReq, { name: cur.name, total: doneReq.reqTotal, done: doneReq.reqDone })}
                  </p>
                  <StationLine category={doneReq.category} strip={doneReq.line} big />
                  <StationMonths strip={doneReq.line} />
                  {doneReq.missing.length > 0 && <p className="hv-sub" data-user-text="">{t(COPY.holder.doneMissing, { docs: doneReq.missing.map((m) => m.label).join(', ') }).replace(/^ · /, '')}</p>}
                </>
              )}
              <p className="hv-sub">{COPY.holder.doneWeekNote}</p>
              <div className="up-done-acts">
                <Link href="/holder/uploads" className={buttonClass('primary')} data-testid="upload-see-list">{COPY.holder.seeList}</Link>
                <Button variant="line" data-testid="upload-another" onClick={restart}>{COPY.holder.another}</Button>
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}

function FailCard({ fail, docText, docLine, fileName, onResign, onRestart, onPickOther }: {
  fail: Fail; docText(d: number): string; docLine?: string; fileName?: string;
  onResign?(): void; onRestart?(): void; onPickOther?(): void;
}) {
  if (fail.kind === 'sameFile' && fail.same) {
    const s = fail.same;
    return (
      <section className="hv-fail" data-testid="upload-fail" data-kind="sameFile" role="alert">
        <h2><span className="hv-fail-mark" aria-hidden="true">＝</span>{COPY.holder.failSameTitle}</h2>
        <p>{COPY.holder.failSameText}</p>
        <p className="hv-sub hv-num">{fill(t(COPY.holder.failSameAt, { doc: docText(s.docType), time: s.createdAt ? formatKst(s.createdAt) : '' }), { fp: <span className="hv-mono">{shortAddr(s.docHash)}</span> })}</p>
        <div className="hv-actions">
          <a className={buttonClass('line')} data-testid="upload-same-record" href={explorerUrl('address', s.record, WEB_CONFIG.addresses.cluster, WEB_CONFIG.rpcUrl)} target="_blank" rel="noopener noreferrer">{COPY.holder.seeRecord}</a>
          <Button variant="line" data-testid="upload-pick-other" onClick={onPickOther}>{COPY.holder.pickOther}</Button>
        </div>
      </section>
    );
  }
  const picked = (
    <p className="hv-sub" data-user-text="">{t(COPY.holder.failPicked, { doc: docLine ?? '' })}<br />{t(COPY.holder.failFile, { name: fileName ?? '' })}</p>
  );
  if (fail.kind === 'cancelled') {
    return (
      <section className="hv-fail" data-testid="upload-fail" data-kind="cancelled" role="alert">
        <h2>{COPY.holder.failCancelTitle}</h2>
        <p>{COPY.holder.failCancelText}</p>
        {picked}
        <div className="hv-actions">
          <Button data-testid="upload-resign" onClick={onResign}>{COPY.holder.resign}</Button>
          <Button variant="line" data-testid="upload-restart" onClick={onRestart}>{COPY.holder.restart}</Button>
        </div>
      </section>
    );
  }
  if (fail.kind === 'sendFailed') {
    return (
      <section className="hv-fail" data-testid="upload-fail" data-kind="sendFailed" role="alert">
        <h2>{COPY.holder.failSendTitle}</h2>
        <p>{COPY.holder.failSendText}</p>
        <p className="hv-sub">{COPY.holder.failSendSub}</p>
        <div className="hv-actions">
          <Button data-testid="upload-resend" onClick={onResign}>{COPY.holder.resend}</Button>
          <Link href="/holder/assets" className={buttonClass('line')} data-testid="upload-later">{COPY.holder.later}</Link>
        </div>
      </section>
    );
  }
  return (
    <section className="hv-fail" data-testid="upload-fail" data-kind={fail.kind} role="alert">
      <h2>{fail.kind === 'limit' ? COPY.holder.failLimitTitle : COPY.holder.failOtherTitle}</h2>
      <p>{fail.text}</p>
      {picked}
      <div className="hv-actions">
        <Button variant="line" data-testid="upload-restart" onClick={onRestart}>{COPY.holder.restart}</Button>
      </div>
    </section>
  );
}
