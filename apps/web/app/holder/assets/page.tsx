'use client';
// 내 자산(2판 M1, 캔버스 Upload). 승인된 고객사(보유자) 계정 + 이 기기의 서명 열쇠 + 체인에 등록된 열쇠일 때(HolderShell).
// - 머리: h1 "내 자산", 한 줄, 주 동작 "문서 올리기", 그 옆 "자산 등록하기"(옛 SCR-04 흐름을 2판으로: 종류 → 이름과 지역 → 식별값 → 확인 → 등록).
// - 자산 카드(holder-asset): 기록번호(자산 주소 줄임)·자산 종류·이름·기록한 날·올린 문서 수·최근 올림, "필수 문서 N개 중 M개 올라옴".
//   빠진 문서가 있으면 필수 문서마다 칸(빠진 칸은 점선 + "아직 없어요" + 올리기 링크), 모두 있으면 이름만 한 줄. 상태는 글자 + 칸 모양(색만으로 나누지 않음).
// - 최근에 올린 문서 셋과 "모두 보기"(올린 문서).
// - 식별값은 이 기기 밖으로 나가지 않음(지문만 거래에). 이름·지역은 서버(자산 소개 칸)에만, 체인에는 없음.
// - 자산 등록 거래는 세 단계를 보이고 화면을 잠그지 않음. 누를 때마다 새 거래(PF-14).
// - 소개 고치기(2판 M2, 제어자 판정·docs W16): 자산 카드의 "소개 고치기"가 작은 시트를 엶(이름·지역·어떻게 돈이 되나요). 서버 소개 칸만 고침(체인에 없음).
// - 이름표: holder-asset(data-asset), holder-req(data-doc, data-has), holder-recent-row, asset-register-*(start, type, name, region, how, id, idhash, existing, button, result, meta-retry),
//   intro-edit(data-asset), intro-name, intro-region, intro-how, intro-save, intro-saved
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { Address } from '@solana/kit';
import Check from '@neaticons/react/sharp-stroke/check';
import { ASSET_CATEGORY, idHash } from '@ppr/core';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { webRpc } from '../../../lib/chain';
import { formatKst, shortAddr } from '../../../lib/format';
import { loadHolderAssets, toHolderAssetView, uploadRows, type HolderAsset } from '../../../lib/holder';
import { categoryLabel } from '../../../lib/market-view';
import { findExistingAsset, idHashHexOf, submitRegisterAsset } from '../../../lib/register';
import { RelayClient } from '../../../lib/api';
import { HolderShell, type HolderCtx } from '../../../components/holder/HolderShell';
import { useAccount } from '../../../components/AccountProvider';
import { TxProgress, useTxProgress } from '../../../components/TxProgress';
import { Button, buttonClass } from '../../../components/ui/Button';
import { Sheet, useSheet } from '../../../components/ui/Sheet';

export default function MyAssetsPage() {
  return <HolderShell current="assets">{(ctx) => <MyAssets ctx={ctx} />}</HolderShell>;
}

function MyAssets({ ctx }: { ctx: HolderCtx }) {
  const [assets, setAssets] = useState<HolderAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [registering, setRegistering] = useState(false);
  const load = useCallback(async () => {
    try {
      setAssets(await loadHolderAssets(ctx.signer.address));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [ctx.signer.address]);
  useEffect(() => { void load(); }, [load]);

  const views = useMemo(() => (assets ?? []).map(toHolderAssetView), [assets]);
  const [editing, setEditing] = useState<HolderAsset | null>(null);
  const recent = useMemo(() => uploadRows(assets ?? []).slice(0, 3), [assets]);
  // 카드는 최근 올림 순(없으면 등록 순 뒤로). 기록 많은 순은 쓰지 않음
  const ordered = useMemo(() => [...views].sort((a, b) => (Math.max(0, ...b.lastByDoc.values()) - Math.max(0, ...a.lastByDoc.values()))), [views]);

  return (
    <>
      <div className="hv-head">
        <div>
          <h1>{COPY.holder.assetsTitle}</h1>
          <p className="hv-lead">{COPY.holder.assetsLead}</p>
        </div>
        <div className="hv-actions">
          <Button variant="line" data-testid="asset-register-start" aria-expanded={registering} onClick={() => setRegistering((x) => !x)}>{COPY.holder.registerStart}</Button>
          <Link href="/holder/upload" className={buttonClass('primary')} data-testid="holder-upload-cta">{COPY.holder.uploadCta}</Link>
        </div>
      </div>

      {registering && <RegisterAsset ctx={ctx} onDone={() => { void load(); }} onClose={() => setRegistering(false)} />}

      {failed && <p className="error-line" role="alert">{COPY.holder.loadFailed}</p>}
      {!assets && !failed && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {assets && assets.length === 0 && <p className="hv-panel" data-testid="holder-assets-empty">{COPY.holder.assetsEmpty}</p>}

      {ordered.map((v) => (
        <section key={v.asset} className="hv-panel" aria-labelledby={`a-${v.asset}`} data-testid="holder-asset" data-asset={v.asset}>
          <div className="hv-row">
            <span className="mk-pill" title={v.asset}><i aria-hidden="true" /><span className="mk-mono">{t(COPY.market.code, { code: v.code })}</span></span>
            <span className="mk-tagx">{v.categoryLabel}</span>
          </div>
          <div className="hv-between">
            <h2 id={`a-${v.asset}`}><Link href={`/asset/${v.asset}`} data-user-text="">{v.name}</Link></h2>
            <span className="hv-num hv-sub">{v.metaText}</span>
          </div>
          <div className="hv-row">
            <Button
              variant="quiet" size="sm" data-testid="intro-edit" data-asset={v.asset}
              onClick={() => setEditing(assets?.find((x) => x.result.asset === v.asset) ?? null)}
            >
              {COPY.holder.introEdit}
            </Button>
          </div>
          <p className="hv-req-line hv-num" data-testid="holder-req-line">
            {t(COPY.holder.reqLine, { total: v.reqTotal, done: v.reqDone })}
            {v.missing.length > 0 && <span>{t(COPY.holder.reqMissing, { count: v.missing.length })}</span>}
          </p>
          {v.missing.length > 0 ? (
            <ul className="hv-req">
              {v.required.map((r) => (
                <li key={r.docType} data-testid="holder-req" data-doc={r.docType} data-has={r.has ? 'true' : 'false'}>
                  {r.has
                    ? <span className="hv-mk-on" aria-hidden="true"><Check width={14} height={14} /></span>
                    : <span className="hv-mk-off" aria-hidden="true" />}
                  <span className="hv-req-body">
                    <strong>{r.label}</strong>
                    <span className="hv-sub hv-num">
                      {r.has ? t(r.count > 1 ? COPY.holder.reqHasLatest : COPY.holder.reqHas, { date: formatKst(r.lastAt!).slice(0, 10) }) : COPY.holder.reqNone}
                    </span>
                  </span>
                  {!r.has && (
                    <Link href={`/holder/upload?asset=${v.asset}&doc=${r.docType}`} className="hv-link" aria-label={t(COPY.holder.reqUploadAria, { doc: r.label })}>
                      {COPY.holder.reqUpload}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hv-sub">{v.required.map((r) => r.label).join(COPY.holder.reqAllJoin)}</p>
          )}
        </section>
      ))}

      <IntroSheet target={editing} onClose={() => setEditing(null)} onSaved={() => { void load(); }} />

      {assets && assets.length > 0 && (
        <section className="hv-panel" aria-labelledby="recent-h">
          <div className="hv-between">
            <h2 id="recent-h" className="hv-h2-sm">{COPY.holder.recentTitle}</h2>
            <Link href="/holder/uploads" className="hv-link">{COPY.holder.recentAll}</Link>
          </div>
          {recent.length === 0 ? <p className="hv-sub">{COPY.holder.recentEmpty}</p> : (
            <ul className="hv-list">
              {recent.map((r) => (
                <li key={r.record} data-testid="holder-recent-row" data-record={r.record}>
                  <span className="hv-list-main">
                    <span className="hv-list-doc">
                      <span data-user-text="">{r.doc}</span>
                      {r.period && <span>{` · ${r.period}`}</span>}
                      <span data-user-text="">{t(COPY.holder.rowAsset, { asset: r.assetName })}</span>
                    </span>
                    <span className="hv-mono hv-sub">{t(COPY.holder.rowFp, { fp: r.fp })}</span>
                  </span>
                  <span className="hv-num hv-sub">{r.time}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

// ── 소개 고치기(2판 M2, docs W16) ─────────────────────────────────────────

function IntroSheet({ target, onClose, onSaved }: { target: HolderAsset | null; onClose(): void; onSaved(): void }) {
  const { client } = useAccount();
  const sheet = useSheet('intro-edit');
  const [name, setName] = useState('');
  const [region, setRegion] = useState('');
  const [how, setHow] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { show, hide } = sheet;
  useEffect(() => {
    if (!target) { hide(); return; }
    setName(target.meta?.name ?? '');
    setRegion(target.meta?.region ?? '');
    setHow(target.meta?.howItEarns ?? '');
    setNote(null);
    show();
  }, [target, show, hide]);

  const save = async () => {
    if (!target || busy) return;
    if (name.trim() === '' || region.trim() === '') return setNote({ ok: false, text: COPY.holder.introNeed });
    setBusy(true);
    try {
      await client.request('PUT', `/api/assets/${encodeURIComponent(target.result.asset)}/intro`, {
        intro: '', isPublic: true, name: name.trim(), region: region.trim(), category: target.result.assetType, howItEarns: how.trim(),
      });
      setNote({ ok: true, text: COPY.holder.introSaved });
      onSaved();
    } catch {
      setNote({ ok: false, text: COPY.holder.introFailed });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet name="intro-edit" open={sheet.open} onClose={() => { hide(); onClose(); }} title={COPY.holder.introTitle}>
      <div className="hv-fieldset" data-asset={target?.result.asset ?? ''}>
        <p className="hv-sub">{COPY.holder.introLead}</p>
        <div className="hv-field">
          <label htmlFor="intro-name">{COPY.holder.nameLabel}</label>
          <input id="intro-name" className="hv-input" data-testid="intro-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="hv-field">
          <label htmlFor="intro-region">{COPY.holder.regionLabel}</label>
          <input id="intro-region" className="hv-input" data-testid="intro-region" value={region} maxLength={20} onChange={(e) => setRegion(e.target.value)} />
        </div>
        <div className="hv-field">
          <label htmlFor="intro-how">{COPY.holder.howLabel} <span>{COPY.holder.optional}</span></label>
          <textarea id="intro-how" className="hv-input" data-testid="intro-how" rows={3} value={how} maxLength={200} onChange={(e) => setHow(e.target.value)} />
        </div>
        {note && <p className={note.ok ? 'mk-note' : 'error-line'} role={note.ok ? 'status' : 'alert'} data-testid={note.ok ? 'intro-saved' : undefined}>{note.text}</p>}
        <Button block data-testid="intro-save" disabled={busy} onClick={() => { void save(); }}>{COPY.holder.introSave}</Button>
      </div>
    </Sheet>
  );
}

// ── 자산 등록(옛 SCR-04 흐름을 2판으로) ──────────────────────────────────

type RegStep = 'type' | 'name' | 'id' | 'confirm' | 'progress';
const REG_STEPS: RegStep[] = ['type', 'name', 'id', 'confirm', 'progress'];

function RegisterAsset({ ctx, onDone, onClose }: { ctx: HolderCtx; onDone(): void; onClose(): void }) {
  const { client } = useAccount();
  const relay = useMemo(() => new RelayClient(WEB_CONFIG.relayUrl, () => null), []);
  const [step, setStep] = useState<RegStep>('type');
  const [category, setCategory] = useState<number>(ASSET_CATEGORY[0]!.code);
  const [name, setName] = useState('');
  const [region, setRegion] = useState('');
  const [how, setHow] = useState('');
  const [rawId, setRawId] = useState('');
  const [existing, setExisting] = useState<Address | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Address | null>(null);
  const [meta, setMeta] = useState<'saved' | 'failed' | null>(null);
  const [progress, onStage, resetProgress] = useTxProgress();
  const hex = useMemo(() => idHashHexOf(category, rawId), [category, rawId]);
  const labels: Record<RegStep, string> = {
    type: COPY.scr04.stepType, name: COPY.holder.stepName, id: COPY.scr04.stepId, confirm: COPY.scr04.stepConfirm, progress: COPY.scr04.stepProgress,
  };
  const at = REG_STEPS.indexOf(step);

  const checkId = async () => {
    setError(null);
    setExisting(null);
    if (!hex) return;
    try {
      const found = await findExistingAsset(webRpc(), WEB_CONFIG.addresses, ctx.signer.address, idHash(category, rawId));
      if (found) return setExisting(found);
      setStep('confirm');
    } catch {
      setError(COPY.errors.CHAIN_UNAVAILABLE);
    }
  };

  const saveMeta = async (asset: Address) => {
    try {
      await client.request('PUT', `/api/assets/${encodeURIComponent(asset)}/intro`, {
        intro: '', isPublic: true, name: name.trim(), region: region.trim(), category, howItEarns: how.trim(),
      });
      setMeta('saved');
    } catch {
      setMeta('failed');
    }
  };

  const submit = async () => {
    if (busy || !hex) return;
    setBusy(true);
    setError(null);
    resetProgress();
    setStep('progress');
    try {
      const r = await submitRegisterAsset({ rpc: webRpc(), addresses: WEB_CONFIG.addresses }, relay, ctx.signer, { assetType: category, rawId }, onStage);
      setResult(r.asset);
      await saveMeta(r.asset);
      onDone();
    } catch {
      // 실패의 글은 TxProgress가 보임(다시 누르면 새 거래)
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hv-panel" aria-labelledby="reg-h" data-testid="asset-register" data-step={step}>
      <div className="hv-between">
        <h2 id="reg-h">{COPY.holder.registerStart}</h2>
        <Button variant="quiet" size="sm" onClick={onClose} disabled={busy}>{COPY.ui.close}</Button>
      </div>
      <ol className="hv-steps" aria-label={COPY.ui.steps}>
        {REG_STEPS.map((s, i) => (
          <li key={s} data-state={i < at ? 'done' : i === at ? 'current' : 'todo'} aria-current={i === at ? 'step' : undefined}>
            <span className="hv-n">{i + 1}</span>{labels[s]}
          </li>
        ))}
      </ol>

      {step === 'type' && (
        <fieldset className="hv-fieldset" data-testid="asset-register-type">
          <legend>{COPY.scr04.qType}</legend>
          <p className="hv-sub">{COPY.holder.subType}</p>
          <div className="hv-choices">
            {ASSET_CATEGORY.map((c) => (
              <label key={c.code} className="hv-choice">
                <input type="radio" name="reg-type" value={c.code} checked={category === c.code} onChange={() => { setCategory(c.code); setExisting(null); }} />
                <span className="hv-choice-body"><strong>{categoryLabel(c.code)}</strong></span>
              </label>
            ))}
          </div>
          <div className="hv-bar"><span /><Button data-testid="asset-register-next" onClick={() => setStep('name')}>{COPY.ui.next}</Button></div>
        </fieldset>
      )}

      {step === 'name' && (
        <fieldset className="hv-fieldset">
          <legend>{COPY.holder.qName}</legend>
          <p className="hv-sub">{COPY.holder.subName}</p>
          <div className="hv-field">
            <label htmlFor="reg-name">{COPY.holder.nameLabel}</label>
            <input id="reg-name" className="hv-input" data-testid="asset-register-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="hv-field">
            <label htmlFor="reg-region">{COPY.holder.regionLabel}</label>
            <input id="reg-region" className="hv-input" data-testid="asset-register-region" value={region} maxLength={20} onChange={(e) => setRegion(e.target.value)} />
          </div>
          <div className="hv-field">
            <label htmlFor="reg-how">{COPY.holder.howLabel} <span>{COPY.holder.optional}</span></label>
            <input id="reg-how" className="hv-input" data-testid="asset-register-how" value={how} maxLength={200} onChange={(e) => setHow(e.target.value)} />
          </div>
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="hv-bar">
            <Button variant="line" onClick={() => setStep('type')}>{COPY.holder.prev}</Button>
            <Button data-testid="asset-register-next" onClick={() => {
              if (name.trim() === '' || region.trim() === '') return setError(COPY.holder.nameNeed);
              setError(null);
              setStep('id');
            }}>{COPY.ui.next}</Button>
          </div>
        </fieldset>
      )}

      {step === 'id' && (
        <fieldset className="hv-fieldset">
          <legend>{COPY.scr04.qId}</legend>
          <p className="hv-sub">{COPY.scr04.subId}</p>
          <div className="hv-field">
            <label htmlFor="reg-id">{COPY.scr04.idLabel}</label>
            <input
              id="reg-id" className="hv-input" data-testid="asset-register-id" value={rawId} autoComplete="off" spellCheck={false}
              onChange={(e) => { setRawId(e.target.value); setExisting(null); setError(null); }}
            />
          </div>
          <p className="hv-sub">
            {COPY.scr04.idHashLabel}{' '}
            <span className="hv-mono" data-testid="asset-register-idhash" data-value={hex ?? ''}>{hex ? shortAddr(hex) : COPY.scr04.idHashEmpty}</span>
            {' · '}{COPY.scr04.idHashNotice}
          </p>
          {existing && (
            <div className="notice-box" role="alert" data-testid="asset-register-existing">
              <p>{COPY.scr04.alreadyRegistered}</p>
              <Link href={`/asset/${existing}`} className="hv-link">{COPY.scr04.goExisting}</Link>
            </div>
          )}
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="hv-bar">
            <Button variant="line" onClick={() => setStep('name')}>{COPY.holder.prev}</Button>
            <Button data-testid="asset-register-next" disabled={!hex} onClick={() => { void checkId(); }}>{COPY.ui.next}</Button>
          </div>
        </fieldset>
      )}

      {(step === 'confirm' || step === 'progress') && (
        <div className="hv-fieldset">
          <dl className="hv-dl">
            <dt>{COPY.scr04.reviewType}</dt><dd>{categoryLabel(category)}</dd>
            <dt>{COPY.holder.reviewName}</dt><dd data-user-text="">{name.trim()}</dd>
            <dt>{COPY.holder.reviewRegion}</dt><dd data-user-text="">{region.trim()}</dd>
            <dt>{COPY.scr04.reviewIdHash}</dt><dd className="hv-mono">{hex ? shortAddr(hex) : ''}</dd>
          </dl>
          <p className="hv-sub">{COPY.holder.subConfirm}</p>
          <p className="hv-sub">{COPY.scr04.storageCost}</p>
          {progress && <TxProgress stage={progress.stage} text={progress.text} reached={progress.reached} signature={progress.signature} />}
          {result && progress?.stage === 'confirmed' && (
            <div data-testid="asset-register-result" data-asset={result}>
              <p className="hv-sub">{COPY.scr04.qDone} · <span className="hv-mono">{t(COPY.market.code, { code: shortAddr(result) })}</span></p>
              {meta === 'saved' && <p className="hv-sub" role="status">{COPY.holder.metaSaved}</p>}
              {meta === 'failed' && (
                <>
                  <p className="error-line" role="alert">{COPY.holder.metaFailed}</p>
                  <Button variant="line" size="sm" data-testid="asset-register-meta-retry" onClick={() => { void saveMeta(result); }}>{COPY.holder.metaRetry}</Button>
                </>
              )}
            </div>
          )}
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="hv-bar">
            <Button variant="line" disabled={busy || step === 'progress'} onClick={() => setStep('id')}>{COPY.holder.prev}</Button>
            {!(result && progress?.stage === 'confirmed') && (
              <Button data-testid="asset-register-button" disabled={busy} onClick={() => { void submit(); }}>{COPY.scr04.registerButton}</Button>
            )}
          </div>
          {progress?.stage === 'failed' && <p className="hv-sub">{COPY.scr04.subFailed}</p>}
        </div>
      )}
    </section>
  );
}
