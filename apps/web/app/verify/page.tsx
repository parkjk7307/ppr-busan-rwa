'use client';
// 공개 대조(2판 M2, 캔버스 Verify, 설계서 6.3절). 로그인 없이 누구나: 파일·증빙 꾸러미를 넣으면 문서마다 공개 장부의 지문과 견줌 → 결과 → 대조 확인서.
// - 대조는 이 브라우저가 공개 장부를 직접 읽어서 함(서버를 부르지 않음, 직접 입력 문서의 이름만 서버에서 읽음). 파일은 어디로도 보내지 않음.
// - 꾸러미(2판)는 건마다 고유 번호로 기록을 찾아 견줌(lib/bundle-verify.ts verifyBundleV2, 자산을 몰라도 됨).
// - 꾸러미가 아닌 파일 하나는 지문에 대조 코드(소금)가 들어가 파일만으로는 찾을 수 없음: 줄에 그 안내를 보이고(다름으로 세지 않음),
//   접힌 곳 "파일 하나와 대조 코드로 맞춰 보기"에서 대조 코드와 함께 넣으면 지문으로 공개 장부를 걸러 읽어 찾음(findRecordByFile).
// - 결과: 요약(＝ 모두 같음 / ≠ N건 중 M건) + "일치" 안내 문장(늘) + 문서별 줄 + 대조 확인서 받기(인쇄물에 모의 표시).
// - 이름표: bundle-verify-file, verify-summary(data-result), verify-caveat, check-row, check-file-note(data-kind), certificate-button,
//   verify-file, verify-salt, verify-button, verify-result(data-result)
import { useState } from 'react';
import type { Address } from '@solana/kit';
import { BundleError, docHash, formatKst, toHex } from '@ppr/core';
import Lock from '@neaticons/react/sharp-stroke/lock';
import Printer from '@neaticons/react/sharp-stroke/printer';
import { COPY, t } from '../../lib/copy';
import { WEB_CONFIG } from '../../lib/config';
import { webRpc } from '../../lib/chain';
import { bundleErrorText, emptyTotals, findRecordByFile, parseSaltHex, verifyBundleV2, type BundleRow, type VerifyResult } from '../../lib/bundle-verify';
import { checkSummary, periodText, rowDocName } from '../../lib/check-view';
import { CheckRows, SolanaNote, type LabelMap } from '../../components/CheckRows';
import { LedgerTrace } from '../../components/LedgerTrace';
import { Certificate, useCertificatePrint } from '../../components/Certificate';
import { Disclosure } from '../../components/ui/Disclosure';
import { DropZone } from '../../components/ui/DropZone';
import { EqMark } from '../../components/ui/EqMark';
import { Button } from '../../components/ui/Button';

type FileNote = { fileName: string; kind: 'needCode' | 'unreadable'; text: string };
type Outcome = { files: number; rows: BundleRow[]; notes: FileNote[]; totals: Record<VerifyResult, number>; chainNow: { now: number; slot: number } | null };

/** 직접 입력 문서의 이름(서버의 공개 길 GET /api/doc-labels). 못 읽으면 비움 */
async function readLabels(assets: string[]): Promise<LabelMap> {
  const out: LabelMap = {};
  await Promise.all(assets.map(async (a) => {
    try {
      const res = await fetch(`${WEB_CONFIG.relayUrl.replace(/\/+$/, '')}/api/doc-labels/${encodeURIComponent(a)}`);
      if (!res.ok) return;
      const j = (await res.json()) as { labels: { docType: number; name: string }[] };
      out[a] = Object.fromEntries(j.labels.map((x) => [x.docType, x.name]));
    } catch {
      // 서버가 꺼져 있으면 플랫폼 이름만
    }
  }));
  return out;
}

export default function VerifyPage() {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [labels, setLabels] = useState<LabelMap>({});
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [saltText, setSaltText] = useState('');
  const [single, setSingle] = useState<VerifyResult | null>(null);
  const cert = useCertificatePrint();

  const finish = async (o: Outcome) => {
    setOutcome(o);
    setLabels(await readLabels([...new Set(o.rows.map((r) => r.asset).filter(Boolean))]));
  };

  const checkFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    setError(null);
    setSingle(null);
    cert.clear();
    const o: Outcome = { files: list.length, rows: [], notes: [], totals: emptyTotals(), chainNow: null };
    try {
      for (const f of Array.from(list)) {
        let bytes: Uint8Array;
        try { bytes = new Uint8Array(await f.arrayBuffer()); } catch { o.notes.push({ fileName: f.name, kind: 'unreadable', text: COPY.verify.readFailed }); continue; }
        try {
          const r = await verifyBundleV2(webRpc(), WEB_CONFIG.addresses, bytes);
          o.rows.push(...r.rows);
          for (const k of Object.keys(o.totals) as VerifyResult[]) o.totals[k] += r.totals[k];
          o.chainNow = r.chainNow ?? o.chainNow;
        } catch (e) {
          if (e instanceof BundleError && e.reason === 'not-zip') o.notes.push({ fileName: f.name, kind: 'needCode', text: COPY.check.rowNeedCode });
          else if (e instanceof BundleError) o.notes.push({ fileName: f.name, kind: 'unreadable', text: bundleErrorText(e) });
          else throw e;
        }
      }
      await finish(o);
    } catch {
      setError(COPY.errors.CHAIN_UNAVAILABLE);
    } finally {
      setBusy(false);
    }
  };

  const checkPair = async () => {
    const salt = parseSaltHex(saltText);
    if (!file || saltText.trim() === '') return setError(COPY.verify.needInput);
    if (!salt) return setError(COPY.verify.badSalt);
    setBusy(true);
    setError(null);
    cert.clear();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hit = await findRecordByFile(webRpc(), WEB_CONFIG.addresses, salt, bytes);
      const computed = hit?.computedHash ?? toHex(docHash(salt, bytes));
      const row: BundleRow = hit
        ? { asset: hit.asset, docType: hit.docType, seq: hit.seq, correction: hit.correction, period: '', fileName: file.name, computedHash: computed, record: hit.record, recordedHash: computed, createdAt: hit.createdAt, corrected: false, flags: [], result: 'match' }
        : { asset: '' as Address, docType: 0, seq: 0, correction: 0, period: '', fileName: file.name, computedHash: computed, record: null, recordedHash: null, createdAt: null, corrected: false, flags: [], result: 'notOnChain' };
      setSingle(row.result);
      const totals = emptyTotals();
      totals[row.result]++;
      await finish({ files: 1, rows: [row], notes: [], totals, chainNow: null });
    } catch {
      setError(COPY.verify.readFailed);
    } finally {
      setBusy(false);
    }
  };

  const summary = outcome ? checkSummary(outcome.totals) : null;
  return (
    <div className="market-page ck-page vf-page">
      <section className="ck-head" aria-labelledby="ck-h">
        <div className="ck-tags">
          <span className="mk-pill"><i aria-hidden="true" />{COPY.check.tag}</span>
          <span className="mk-sub">{COPY.check.tagSub}</span>
        </div>
        <h1 id="ck-h" className="ck-h1">{COPY.check.title}</h1>
        <p className="mk-sub">{COPY.check.lead}</p>
      </section>

      <section className="mk-panel ck-top">
        <DropZone
          testId="bundle-verify-file" multiple busy={busy} title={busy ? COPY.check.checking : COPY.check.dropTitle} sub={COPY.check.dropSub}
          onChange={(e) => { const input = e.currentTarget; void checkFiles(input.files).finally(() => { input.value = ''; }); }}
        />
        <p className="lock-note"><Lock size={16} aria-hidden="true" />{COPY.check.lockNote}</p>
        <Disclosure name="verify-split" summary={COPY.check.splitTitle} className="verify-split">
          {() => (
            <div className="verify-fields">
              <p className="mk-sub">{COPY.check.splitLead}</p>
              <DropZone
                size="sm" testId="verify-file" title={COPY.scr03.fileLabel}
                sub={file ? <span data-user-text="">{file.name}</span> : undefined}
                onChange={(e) => { setSingle(null); setFile(e.target.files?.[0] ?? null); }}
              />
              <label className="field">
                <span className="field-label">{COPY.scr03.saltLabel}</span>
                <input
                  type="text" data-testid="verify-salt" value={saltText} autoComplete="off" spellCheck={false} className="verify-salt"
                  placeholder={COPY.scr03.saltPlaceholder} onChange={(e) => { setSingle(null); setSaltText(e.target.value); }}
                />
              </label>
              <Button variant="soft" block data-testid="verify-button" onClick={() => { void checkPair(); }} disabled={busy}>{COPY.check.splitButton}</Button>
              {single && (
                <p className="ck-wait-line" data-testid="verify-result" data-result={single}>
                  <EqMark same={single === 'match'} />{single === 'match' ? COPY.verify.match : COPY.verify.mismatch}
                </p>
              )}
            </div>
          )}
        </Disclosure>
        {error && <p className="error-line" role="alert">{error}</p>}
      </section>

      {/* Solana 공개 장부와 맞춰 본 과정(D-LIVE-39): 맞춰 본 줄이 있을 때만 */}
      {outcome && outcome.rows.length > 0 && <LedgerTrace result={outcome} asset={null} />}

      {outcome && (
        <section className="mk-panel ck-list" aria-live="polite" aria-labelledby="ck-res-h">
          <p className="num mk-sub">
            {t(COPY.check.source, { count: outcome.files })}
            {outcome.chainNow && ` · ${t(COPY.check.checkedAt, { time: formatKst(outcome.chainNow.now) })}`}
          </p>
          <div data-testid="verify-summary" data-result={summary ? (summary.same ? 'all-same' : 'differ') : 'none'}>
            <h2 id="ck-res-h" className="ck-summary-line">
              {summary && <EqMark same={summary.same} />}
              {summary ? summary.text : COPY.check.noneChecked}
            </h2>
            {summary && <p className="verify-caveat ck-caveat" data-testid="verify-caveat">{COPY.check.caveat}</p>}
          </div>
          <CheckRows rows={outcome.rows} labels={labels} variant="check" />
          {outcome.notes.length > 0 && (
            <ul className="ck-rows">
              {outcome.notes.map((n, i) => (
                <li key={`${n.fileName}:${i}`} className="ck-row" data-testid="check-file-note" data-kind={n.kind}>
                  <EqMark same={null} />
                  <div className="ck-row-main">
                    <span className="ck-row-title" data-user-text="">{n.fileName}</span>
                    <span className="ck-row-sub">{n.kind === 'unreadable' ? `${COPY.check.rowUnreadable} · ${n.text}` : n.text}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {summary && (
            <div className="ck-acts">
              <button type="button" className="mk-main-btn" data-testid="certificate-button" onClick={cert.print}>
                <Printer size={18} aria-hidden="true" />{COPY.check.certificate}
              </button>
              <p className="mk-sub">{COPY.check.certNote}</p>
            </div>
          )}
          <SolanaNote />
        </section>
      )}

      {outcome && summary && cert.localNow !== null && (
        <Certificate
          asset={new Set(outcome.rows.map((r) => r.asset)).size === 1 ? outcome.rows[0]!.asset || null : null}
          rows={outcome.rows.map((r, i) => ({
            key: `${i}`, record: r.record, doc: r.record ? rowDocName(r.docType, labels[r.asset]) : COPY.certificate.none, period: periodText(r.period),
            createdAt: r.createdAt, fileName: r.fileName, computedHash: r.computedHash, result: r.result,
          }))}
          totals={outcome.totals}
          chainNow={outcome.chainNow}
          localNow={cert.localNow}
          cluster={WEB_CONFIG.addresses.cluster}
          rpcUrl={WEB_CONFIG.rpcUrl}
        />
      )}
    </div>
  );
}
