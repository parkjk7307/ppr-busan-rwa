'use client';
// 받은 꾸러미(2판 M2, 캔버스 Receive, 설계서 6.3절). 내 소싱 · 연락 중의 "받은 꾸러미 열기"로 옴(?id=<연락 요청 번호>). 승인된 증권사만.
// - 전달함에 꾸러미가 올라와 있으면 열자마자: 받기(API-05) → 이 브라우저의 열쇠로 풀기 → 2판 꾸러미인지 확인 → 받았음(API-11) → 이 컴퓨터에 저장
//   → 공개 장부와 자동으로 맞춰 봄(lib/bundle-verify.ts verifyBundleV2, 그 요청의 자산만). 원본은 서버로 가지 않음(대조는 브라우저에서).
// - 이미 받았거나 기한이 지났으면 저장해 둔 꾸러미 파일을 넣어 다시 맞춰 봄(서버를 부르지 않음).
// - 결과: 위 칸 = 요약(＝ 모두 같음 / ≠ N건 중 M건) + "일치" 안내 문장(늘) + 공개 장부 시각 + 대조 확인서 받기,
//   아래 = 문서별 줄(CheckRows), 옆 = 어떻게 맞춰 봤나요? · 다를 때는 이렇게 보여요(보기).
// - 이름표: receive-page, receive-status(data-state), receive-summary(data-result), verify-caveat, certificate-button, receive-save, receive-drop, check-row
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { Address } from '@solana/kit';
import { BundleError, formatKst } from '@ppr/core';
import { BlobFormatError, DecryptError, indexedDbKeyStore } from '@ppr/crypto';
import ChevronLeft from '@neaticons/react/sharp-stroke/chevron-left';
import Printer from '@neaticons/react/sharp-stroke/printer';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { readChainNow, webRpc } from '../../../lib/chain';
import { fetchMarketAsset } from '../../../lib/assets';
import { uiErrorText } from '../../../lib/errors';
import type { ContactRequestRow } from '../../../lib/api';
import { handoffApi, receiveClient } from '../../../lib/handoff-api';
import { NoEncKeyError, handoffFileName, handoffView, receiveHandoff } from '../../../lib/handoff';
import { bundleErrorText, verifyBundleV2, type BundleVerify } from '../../../lib/bundle-verify';
import { receiveSummary, rowDocName, periodText } from '../../../lib/check-view';
import { shortAddr } from '../../../lib/format';
import { saveFile } from '../../../lib/upload';
import { useAccount } from '../../../components/AccountProvider';
import { CheckRows, SolanaNote, type LabelMap } from '../../../components/CheckRows';
import { Certificate, useCertificatePrint } from '../../../components/Certificate';
import { KeyImport } from '../../../components/KeyImport';
import { DropZone } from '../../../components/ui/DropZone';
import { EqMark } from '../../../components/ui/EqMark';

type Stage =
  | { kind: 'loading' }
  | { kind: 'noRequest' }
  | { kind: 'receiving' }
  | { kind: 'needKey'; openFailed: boolean }
  | { kind: 'idle'; view: 'none' | 'received' | 'expired' }
  | { kind: 'checking'; done: number; total: number }
  | { kind: 'done'; result: BundleVerify }
  | { kind: 'error'; text: string };

type Head = { name: string | null; company: string | null };

export default function ReceivePage() {
  return (
    <div className="market-page ck-page" data-testid="receive-page">
      <Suspense fallback={<p className="muted-line" role="status">{COPY.common.loading}</p>}>
        <Gate />
      </Suspense>
    </div>
  );
}

function Gate() {
  const { ready, account, signer } = useAccount();
  const id = Number(useSearchParams()?.get('id') ?? '');
  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  if (!ready) return <p className="muted-line" role="status">{COPY.common.loading}</p>;
  if (!firm) {
    return (
      <div className="mk-panel sg-gate" data-testid="sourcing-gate">
        <p>{COPY.sourcing.firmOnly}</p>
        {!account && <Link href="/login" className="mk-main-btn">{COPY.sourcing.firmOnlyLogin}</Link>}
      </div>
    );
  }
  if (!signer) return <p className="mk-panel ck-note" role="status">{COPY.receive.needSigner}</p>;
  return <Receive id={id} wallet={signer.address} />;
}

function Receive({ id, wallet }: { id: number; wallet: Address }) {
  const { client } = useAccount();
  const api = useRef(handoffApi(client)).current;
  const [row, setRow] = useState<ContactRequestRow | null>(null);
  const [head, setHead] = useState<Head>({ name: null, company: null });
  const [labels, setLabels] = useState<LabelMap>({});
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [bundle, setBundle] = useState<{ bytes: Uint8Array; fileName: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const started = useRef(false);
  const cert = useCertificatePrint();

  const check = useCallback(async (r: ContactRequestRow, bytes: Uint8Array) => {
    setStage({ kind: 'checking', done: 0, total: 0 });
    try {
      const result = await verifyBundleV2(webRpc(), WEB_CONFIG.addresses, bytes, {
        asset: r.asset as Address, onProgress: (done, total) => setStage({ kind: 'checking', done, total }),
      });
      setStage({ kind: 'done', result });
    } catch (e) {
      setStage({ kind: 'error', text: e instanceof BundleError ? bundleErrorText(e) : COPY.receive.verifyFailed });
    }
  }, []);

  const receive = useCallback(async (r: ContactRequestRow) => {
    setStage({ kind: 'receiving' });
    let bytes: Uint8Array;
    try {
      ({ bundle: bytes } = await receiveHandoff({ client: receiveClient(api), store: indexedDbKeyStore(), wallet, row: r }));
    } catch (e) {
      if (e instanceof NoEncKeyError) return setStage({ kind: 'needKey', openFailed: false });
      if (e instanceof DecryptError) return setStage({ kind: 'needKey', openFailed: true });
      if (e instanceof BlobFormatError) return setStage({ kind: 'error', text: COPY.handoff.badFile });
      if (e instanceof BundleError) return setStage({ kind: 'error', text: COPY.handoff.notBundle });
      return setStage({ kind: 'error', text: uiErrorText(e) });
    }
    // 서버의 전달함은 비었으므로 이 컴퓨터에 바로 저장함(이름은 올린 시각, 서버 값)
    const fileName = handoffFileName(r);
    saveFile(bytes, fileName);
    setSaved(true);
    setBundle({ bytes, fileName });
    await check(r, bytes);
  }, [api, wallet, check]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      let rows: ContactRequestRow[];
      try {
        rows = await api.list('viewer');
      } catch (e) {
        return setStage({ kind: 'error', text: uiErrorText(e) });
      }
      const r = rows.find((x) => x.id === id) ?? null;
      if (!r) return setStage({ kind: 'noRequest' });
      setRow(r);
      fetchMarketAsset(r.asset).then((m) => setHead({ name: m?.meta.name ?? null, company: m?.meta.holderName ?? null }), () => {});
      client.request<{ labels: { docType: number; name: string }[] }>('GET', `/api/doc-labels/${encodeURIComponent(r.asset)}`).then(
        (l) => setLabels({ [r.asset]: Object.fromEntries(l.labels.map((x) => [x.docType, x.name])) }), () => {},
      );
      const now = await readChainNow(webRpc()).then((c) => c.now, () => null);
      const view = handoffView(r.handoff, now);
      if (view === 'uploaded') await receive(r);
      else setStage({ kind: 'idle', view });
    })();
  }, [api, client, id, receive]);

  const dropSaved = async (f: File | undefined) => {
    if (!f || !row) return;
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await f.arrayBuffer()); } catch { return setStage({ kind: 'error', text: COPY.verify.readFailed }); }
    setBundle({ bytes, fileName: f.name });
    setSaved(false);
    cert.clear();
    await check(row, bytes);
  };

  const result = stage.kind === 'done' ? stage.result : null;
  const summary = result ? receiveSummary(result.totals) : null;
  const total = result ? result.rows.length : 0;
  const title = head.company ? t(COPY.receive.title, { company: head.company }) : COPY.receive.titleNoName;

  return (
    <>
      <nav aria-label={COPY.receive.back}>
        <Link href="/sourcing" className="ck-back"><ChevronLeft size={16} aria-hidden="true" />{COPY.receive.back}</Link>
      </nav>
      <section aria-labelledby="ck-h" className="ck-head">
        {row && (
          <div className="ck-tags">
            <span className="mk-pill mk-mono" title={row.asset}><i aria-hidden="true" />{t(COPY.market.code, { code: shortAddr(row.asset) })}</span>
            <span className="mk-sub num">
              {[row.handoff ? t(COPY.receive.arrived, { time: formatKst(row.handoff.uploadedAt) }) : null, result ? t(COPY.receive.docCount, { count: total }) : null].filter(Boolean).join(' · ')}
            </span>
          </div>
        )}
        <h1 id="ck-h" className="ck-h1" data-user-text="">{title}</h1>
        <p className="mk-sub">
          {head.name && <span data-user-text="">{head.name} · </span>}
          {COPY.receive.lead}
        </p>
      </section>

      <section aria-live="polite" className="mk-panel ck-top" data-testid="receive-status" data-state={stage.kind}>
        {stage.kind === 'loading' && <p className="muted-line" role="status">{COPY.common.loading}</p>}
        {stage.kind === 'receiving' && <p className="ck-wait-line" role="status"><span className="ck-wait" aria-hidden="true" />{COPY.receive.receiving}</p>}
        {stage.kind === 'checking' && (
          <div className="ck-progress">
            <p className="ck-wait-line" role="status">
              <span className="ck-wait" aria-hidden="true" />{COPY.receive.checking}
              {stage.total > 0 && <span className="num mk-sub">{t(COPY.receive.progress, { total: stage.total, done: stage.done })}</span>}
            </p>
            <progress max={Math.max(stage.total, 1)} value={stage.done} aria-label={COPY.receive.progressLabel} />
          </div>
        )}
        {stage.kind === 'noRequest' && <p className="error-line" role="alert">{COPY.receive.noRequest}</p>}
        {stage.kind === 'error' && <p className="error-line" role="alert">{stage.text}</p>}
        {stage.kind === 'needKey' && (
          <div className="ck-key">
            {stage.openFailed
              ? <p className="error-line" role="alert" data-testid="handoff-open-failed">{COPY.handoff.openFailed}</p>
              : <p data-testid="handoff-no-key">{COPY.receive.needKey}</p>}
            {row && <KeyImport wallet={wallet} onImported={() => { void receive(row); }} />}
          </div>
        )}
        {stage.kind === 'idle' && (
          <div className="ck-key">
            <p>{stage.view === 'none' ? COPY.receive.notReady : stage.view === 'received' ? COPY.receive.receivedBefore : COPY.receive.expired}</p>
          </div>
        )}
        {result && summary && (
          <div className="ck-summary" data-testid="receive-summary" data-result={summary.same ? 'all-same' : 'differ'} data-total={total}>
            <p className="ck-summary-line"><EqMark same={summary.same} />{summary.text}</p>
            <p className="verify-caveat ck-caveat" data-testid="verify-caveat">{COPY.receive.caveat}</p>
            {result.chainNow && <p className="num mk-sub">{t(COPY.receive.checkedAt, { time: formatKst(result.chainNow.now) })}</p>}
            {result.otherAsset.length > 0 && <p className="mk-sub">{t(COPY.receive.otherAsset, { count: result.otherAsset.length })}</p>}
            {saved && <p className="mk-sub" data-testid="receive-saved">{COPY.receive.saved}</p>}
          </div>
        )}
        {(result || (stage.kind === 'error' && bundle)) && (
          <div className="ck-acts">
            {result && (
              <button type="button" className="mk-main-btn" data-testid="certificate-button" onClick={cert.print}>
                <Printer size={18} aria-hidden="true" />{COPY.receive.certificate}
              </button>
            )}
            {bundle && saved && (
              <button type="button" className="mk-line-btn" data-testid="receive-save" onClick={() => saveFile(bundle.bytes, bundle.fileName)}>{COPY.receive.saveAgain}</button>
            )}
            {stage.kind === 'error' && bundle && row && (
              <button type="button" className="mk-line-btn" onClick={() => { void check(row, bundle.bytes); }}>{COPY.receive.retry}</button>
            )}
          </div>
        )}
        {(stage.kind === 'idle' || (stage.kind === 'done' && !saved)) && row && (
          <DropZone
            testId="receive-drop" accept=".zip,application/zip" title={COPY.receive.dropTitle} sub={COPY.receive.dropSub}
            onChange={(e) => { const input = e.currentTarget; void dropSaved(input.files?.[0]).finally(() => { input.value = ''; }); }}
          />
        )}
      </section>

      <div className="ck-cols">
        <section aria-labelledby="ck-list-h" className="mk-panel ck-list">
          <div className="ck-list-head">
            <h2 id="ck-list-h" className="ck-h2">{COPY.receive.listTitle}</h2>
            <span className="mk-sub ck-legend">
              <span><EqMark same />{COPY.receive.same}</span>
              <span><EqMark same={false} />{COPY.receive.diff}</span>
            </span>
          </div>
          {result ? <CheckRows rows={result.rows} labels={labels} variant="receive" /> : <p className="mk-sub">{COPY.common.loading}</p>}
        </section>
        <aside className="ck-side">
          <section aria-labelledby="ck-how-h" className="mk-panel ck-card">
            <h2 id="ck-how-h" className="ck-h3">{COPY.receive.howTitle}</h2>
            <p>{COPY.receive.howText}</p>
            <SolanaNote />
          </section>
          <section aria-labelledby="ck-ex-h" className="mk-panel ck-card">
            <h2 id="ck-ex-h" className="ck-h3">{COPY.receive.exampleTitle} <span className="mk-sub">{COPY.receive.exampleTag}</span></h2>
            <div className="ck-example">
              <EqMark same={false} />
              <div>
                <p className="ck-row-title">{COPY.receive.exampleRow}</p>
                <p className="ck-small">{COPY.receive.diffHelp}</p>
              </div>
            </div>
          </section>
        </aside>
      </div>

      {result && cert.localNow !== null && (
        <Certificate
          asset={row?.asset ?? null}
          rows={result.rows.map((r, i) => ({
            key: `${i}`, record: r.record, doc: rowDocName(r.docType, labels[r.asset]), period: periodText(r.period),
            createdAt: r.createdAt, fileName: r.fileName, computedHash: r.computedHash, result: r.result,
          }))}
          totals={result.totals}
          chainNow={result.chainNow}
          localNow={cert.localNow}
          cluster={WEB_CONFIG.addresses.cluster}
          rpcUrl={WEB_CONFIG.rpcUrl}
        />
      )}
    </>
  );
}
