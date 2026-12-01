"use client";
// SCR-05 기록 올리기 (4번 탭 SCR-05, 7-1번 탭 9.3절 "SCR-05 올리기", 5.3절, 15.2절).
// 순서는 4번 탭 표 그대로: 자산과 항목 → 주기 → 원본(없어도 됨, 증빙 묶음 내려받기) → 확인과 서명 → 결과.
// 단계 번호는 화면에 적지 않는다(4번 탭은 1, 2, 4, 5, 6으로 3이 비어 있음. 점검 보고서 A-21, 보고서 참고).
// 증빙 묶음은 서명 "전에" 내려받아야 다음 단계로 넘어간다(3번 탭 REC-05 ③, 점검 보고서 B-2). 원본과 묶음은 서버로 보내지 않는다.
// 그 아래에 "내가 올린 기록"과 "묶음 합치기"(15.2절)를 둔다(점검 보고서 A-22, 보고서 참고).
// 정정 기록(REC-03, W9-3): "내가 올린 기록"의 줄에서 "정정"을 누르면 시작한다(4번 탭 SCR-05 아래 문단). 자산과 항목, 주기 대신
// "정정할 기록"이 보이고, 원본 단계에 사유 고르기가 더해진다(점검 보고서 A-21: 사유는 원본 단계에 둠, 보고서 참고).
// 정정은 같은 자산·항목·약속 판·주기 번호에 정정 순번만 1 올려 고유 번호를 계산하고 같은 방법으로 올린다. 원래 기록은 그대로 남는다.
// 정정할 수 있는 줄은 그 주기에서 정정 순번이 가장 큰 기록뿐이다(같은 순번의 정정이 이미 있으면 체인이 거부함, 3번 탭 REC-03).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Address } from "@solana/kit";
import {
  BundleError, CORRECTION_REASON_LABEL, EMPTY_HASH, ITEM_LABEL, RECORD_EXPIRY, buildBundle, bundleFileName, docHash, encodeRecordData, mergeBundles, newSalt, parseBundle,
  periodEnd, periodStart, toHex,
  type AssetAccount, type BundleEntryMeta, type ConfigAccount,
} from "@ppr/core";
import { loadRecordAccounts, type RecordRow } from "@ppr/judge";
import { addrBytes, chainNow, getConfig, listAssets, openPeriods, recordAddress, rpc } from "@/lib/chain";
import { RELAY_FEE_PAYER, buildRecordTx } from "@/lib/tx";
import { downloadBytes } from "@/lib/download";
import { formatBytes, formatKst, formatPeriodSec } from "@/lib/format";
import { BUNDLE_NOTICE, ERR, say } from "@/lib/messages";
import { Addr } from "@/components/Addr";
import { ErrorText } from "@/components/ServerDown";
import { Time } from "@/components/Time";
import { TxProgress, useTx } from "@/components/TxProgress";
import { useWallet } from "@/components/WalletProvider";
import { Download, Edit, Ico, Upload } from "@/components/Icon";

/** 주기 목록은 최근 것부터 이만큼만 확인함 (끝난 주기가 아주 많은 자산에서 조회가 끝없이 늘지 않게. 보고서 참고) */
const PERIOD_LIMIT = 100;

interface Prepared {
  /** 원본이 있으면 */
  original: { fileName: string; size: number; salt: Uint8Array; bundle: Uint8Array; bundleName: string; meta: BundleEntryMeta } | null;
  docHash: Uint8Array;
}

interface Result { attestation: Address; signature?: string; blockTime?: number | null; bundle?: { bytes: Uint8Array; name: string } }

export function HolderUpload() {
  const { wallet, roles } = useWallet();
  const [config, setConfig] = useState<ConfigAccount | null>(null);
  const [assets, setAssets] = useState<{ address: Address; asset: AssetAccount }[] | null>(null);
  const [assetAddr, setAssetAddr] = useState<string>("");
  const [item, setItem] = useState<string>("");
  const [periods, setPeriods] = useState<{ periods: number[]; ended: number; truncated: boolean } | null>(null);
  const [period, setPeriod] = useState<string>("");
  const [noOriginal, setNoOriginal] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [tick, setTick] = useState(0);
  /** 파일 칸을 비우기 위한 열쇠 (단계를 비울 때 파일 칸도 새로 그림) */
  const [fileKey, setFileKey] = useState(0);
  /** 정정 중이면 정정할 기록과 고른 사유 (REC-03) */
  const [correction, setCorrection] = useState<{ row: Omit<RecordRow, "createdAt">; reason: string } | null>(null);
  const tx = useTx();

  const selected = assets?.find((a) => a.address === assetAddr) ?? null;
  const version = selected ? selected.asset.versions.length - 1 : 0;
  const current = selected?.asset.versions[version];
  const itemDef = current?.items.find((i) => String(i.code) === item);
  /** 올릴 기록의 고유 번호 재료. 새 기록이면 고른 항목·지금 판·주기, 정정이면 정정할 기록의 것에 정정 순번 + 1 */
  const target = useMemo(() => {
    if (correction) {
      const r = correction.row;
      return { item: r.item, version: r.version, period: r.period, correction: r.correction + 1, reason: Number(correction.reason || 0) };
    }
    if (!itemDef || period === "") return null;
    return { item: itemDef.code, version, period: Number(period), correction: 0, reason: 0 };
  }, [correction, itemDef, period, version]);

  useEffect(() => { getConfig().then(setConfig).catch(() => setError(say("화면을 준비하지 못했습니다.", "체인의 설정 계정을 읽을 수 없습니다.", "잠시 뒤 새로 고치세요."))); }, []);

  // ① 연결한 지갑이 보유자인 자산의 목록 (주소를 직접 넣는 칸은 없음, 4번 탭 ⑧)
  useEffect(() => {
    if (!wallet) { setAssets(null); return; }
    let live = true;
    listAssets({ holder: wallet.address })
      .then((a) => { if (live) setAssets(a.sort((x, y) => x.asset.registeredAt - y.asset.registeredAt)); })
      .catch(() => { if (live) setAssets([]); });
    return () => { live = false; };
  }, [wallet]);

  // 고른 것이 바뀌면 그 뒤 단계를 비움 (고유 번호가 바뀌므로 묶음도 다시 만들어야 함)
  const resetFrom = useCallback((stage: "asset" | "item" | "period" | "file") => {
    if (stage === "asset") setItem("");
    if (stage === "asset" || stage === "item") { setPeriods(null); setPeriod(""); }
    setPrepared(null); setDownloaded(false); setError(null);
    if (stage !== "file") { setNoOriginal(false); setFileKey((k) => k + 1); }
  }, []);

  // ② 끝난 주기 가운데 아직 기록이 없는 주기. 방금 끝난 주기가 기본
  useEffect(() => {
    if (!config || !wallet || !selected || !current || !itemDef) return;
    let live = true;
    (async () => {
      const { now } = await chainNow();
      const r = await openPeriods({
        config, asset: selected.address, holder: wallet.address, version, startsAt: current.startsAt,
        periodSec: itemDef.periodSec, item: itemDef.code, now, limit: PERIOD_LIMIT,
      });
      if (!live) return;
      setPeriods(r);
      setPeriod((p) => (p && r.periods.includes(Number(p)) ? p : r.periods.length ? String(r.periods[0]) : ""));
    })().catch(() => { if (live) setError(say("주기 목록을 만들지 못했습니다.", "체인을 읽을 수 없습니다.", "잠시 뒤 다시 고르세요.")); });
    return () => { live = false; };
  }, [config, wallet, selected, current, itemDef, version, tick]);

  // ③ 원본 파일 → 소금, 원본 해시, 고유 번호 → 한 건짜리 증빙 묶음 (15.2절)
  const onFile = async (f: File | undefined) => {
    resetFrom("file");
    if (!f || !config || !wallet || !selected || !target) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes.length === 0) {
      setError(say("원본으로 쓰지 않았습니다.", "파일 크기가 0이라 지문을 만들 수 없습니다.", "내용이 있는 파일을 고르세요."));
      return;
    }
    const salt = newSalt();
    const h = docHash(salt, bytes);
    const { nonce } = await recordAddress(config, selected.address, target.item, target.version, target.period, target.correction, wallet.address);
    const meta: BundleEntryMeta = {
      asset: selected.address, item: target.item, commitmentVersion: target.version, period: target.period, amendSeq: target.correction, signer: wallet.address,
      nonce: toHex(nonce), salt: toHex(salt), fileName: f.name, fileSize: bytes.length, docHash: toHex(h),
    };
    try {
      const bundle = buildBundle([{ meta, bytes }]);
      setPrepared({ original: { fileName: f.name, size: bytes.length, salt, bundle, bundleName: bundleFileName(selected.address, new Date()), meta }, docHash: h });
    } catch (e) {
      setError(say("증빙 묶음을 만들지 못했습니다.", String((e as Error).message), "파일을 다시 고르세요."));
    }
  };

  useEffect(() => {
    if (noOriginal) { setPrepared({ original: null, docHash: EMPTY_HASH }); setDownloaded(false); }
    else setPrepared((p) => (p && !p.original ? null : p));
  }, [noOriginal]);

  // 확인 단계로 넘어갈 수 있는가: 원본이 없거나, 원본의 묶음을 내려받았거나
  // 정정이면 사유를 골라야 함
  const ready = !!prepared && (!prepared.original || downloaded) && !!target && (!correction || correction.reason !== "");

  const preview = useMemo(() => {
    if (!ready || !config || !wallet || !selected || !target || !prepared) return null;
    return target;
  }, [ready, config, wallet, selected, target, prepared]);

  // ④의 값을 그대로 만든 거래 (서명할 때 다시 만들지만 값은 같음)
  const [built, setBuilt] = useState<{ attestation: Address; nonce: Uint8Array; data: Uint8Array } | null>(null);
  useEffect(() => {
    setBuilt(null);
    if (!preview || !config || !wallet || !selected || !prepared) return;
    let live = true;
    (async () => {
      const { address, nonce } = await recordAddress(config, selected.address, preview.item, preview.version, preview.period, preview.correction, wallet.address);
      const data = encodeRecordData({ asset: addrBytes(selected.address), version: preview.version, period: preview.period, correction: preview.correction, docHash: prepared.docHash, reason: preview.reason });
      if (live) setBuilt({ attestation: address, nonce, data });
    })();
    return () => { live = false; };
  }, [preview, config, wallet, selected, prepared]);

  const sign = async () => {
    if (!wallet || !config || !selected || !prepared || !preview) return;
    setResult(null);
    const bundle = prepared.original ? { bytes: prepared.original.bundle, name: prepared.original.bundleName } : undefined;
    let attestation: Address | null = null;
    const s = await tx.run({
      wallet, via: "relay", kind: "record", targetCreates: true,
      build: async () => {
        const b = await buildRecordTx({
          config, holder: wallet.address, asset: selected.address, item: preview.item, version: preview.version, period: preview.period,
          correction: preview.correction, docHash: prepared.docHash, reason: preview.reason,
        });
        attestation = b.attestation;
        return { wire: b.wire, target: b.attestation };
      },
    });
    if (s.step === "confirmed" && attestation) {
      setResult({ attestation, signature: s.signature, blockTime: s.blockTime, bundle });
      setPrepared(null); setDownloaded(false); setNoOriginal(false); setFileKey((k) => k + 1);
      setCorrection(null);
      setTick((t) => t + 1);
    }
  };

  if (!wallet) {
    return (<><h1>기록 올리기</h1><p className="alert alert-warn" role="alert">기록을 올리려면 지갑이 필요합니다. 지금은 지갑이 연결돼 있지 않습니다. 위쪽의 "지갑 연결"을 누르세요.</p></>);
  }
  if (roles === null) return (<><h1>기록 올리기</h1><p className="muted">이 지갑이 서명자 목록에 있는지 체인에서 확인하는 중…</p></>);
  if (!roles.holder) {
    // 4번 탭 SCR-05: 서명자 목록에 없으면 화면 대신 이 문구 (3.5절 표의 글자, 점검 보고서 B-14)
    return (<><h1>기록 올리기</h1><p className="alert alert-error" role="alert" data-testid="upload-not-registered">{ERR.notRegistered}</p></>);
  }

  const stepClass = (on: boolean, locked = false) => `step${on ? " active" : ""}${locked ? " locked" : ""}`;
  return (
    <>
      <h1>기록 올리기</h1>
      <ErrorText text={error} testId="upload-error" />

      {correction && selected && (
        <section className="panel reveal" aria-label="정정할 기록" data-testid="correction-panel" data-record={correction.row.address}>
          <div className="step active">
            <h2>정정할 기록</h2>
            <p className="small">원래 기록은 지우지 않고 그대로 남습니다. 같은 자산·항목·약속 판·주기에 정정 순번만 1 올린 기록을 새로 올립니다. 화면은 정정 기록의 값을 보이고 "정정됨"을 붙입니다.</p>
            <dl className="kv small">
              <dt>원래 기록</dt><dd><Addr value={correction.row.address} /> <Link href={`/record/${correction.row.address}`}>기록 상세</Link></dd>
              <dt>항목</dt><dd>{ITEM_LABEL[correction.row.item] ?? correction.row.item}</dd>
              <dt>주기</dt><dd>약속 {correction.row.version + 1}판 · 주기 {correction.row.period}</dd>
              <dt>원래 원본 해시</dt><dd>{correction.row.docHash.some((b) => b !== 0) ? <Addr value={toHex(correction.row.docHash)} kind="hash" /> : <span className="muted">없음</span>}</dd>
              <dt>정정 순번</dt><dd>{correction.row.correction} → <strong>{correction.row.correction + 1}</strong></dd>
            </dl>
            <button type="button" className="btn btn-small btn-ghost" data-testid="correction-cancel" onClick={() => { setCorrection(null); resetFrom("period"); }}>정정 그만두기</button>
          </div>
        </section>
      )}

      {!correction && <section className="panel" aria-label="자산과 항목">
        <div className={stepClass(!itemDef)}>
          <h2>자산과 항목</h2>
          {assets === null ? <p className="muted">내 자산을 읽는 중…</p> : assets.length === 0 ? (
            <p>이 지갑으로 등록한 자산이 없습니다. <Link href="/holder/assets">자산 등록</Link>에서 먼저 등록하세요.</p>
          ) : (
            <div className="row">
              <label className="field">
                자산
                <select value={assetAddr} data-testid="upload-asset-select" onChange={(e) => { setAssetAddr(e.target.value); resetFrom("asset"); }}>
                  <option value="">자산 고르기</option>
                  {assets.map((a) => (
                    <option key={a.address} value={a.address} data-testid="upload-asset-option">
                      {a.address.slice(0, 4)}…{a.address.slice(-4)} (등록 {formatKst(a.asset.registeredAt)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                항목 (지금 약속의 항목)
                <select value={item} data-testid="upload-item-select" disabled={!current} onChange={(e) => { setItem(e.target.value); resetFrom("item"); }}>
                  <option value="">항목 고르기</option>
                  {current?.items.map((i) => (
                    <option key={i.code} value={String(i.code)}>{ITEM_LABEL[i.code] ?? i.code} ({formatPeriodSec(i.periodSec)})</option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      </section>}

      {!correction && <section className="panel" aria-label="주기">
        <div className={stepClass(!!itemDef && period === "", !itemDef)}>
          <h2>주기</h2>
          {!itemDef ? <p className="muted">자산과 항목을 먼저 고르세요.</p> : periods === null ? <p className="muted">주기를 확인하는 중…</p> : (
            <>
              <p className="muted small">이미 끝난 주기 가운데 아직 기록이 없는 주기만 보입니다. 끝나지 않은 주기와 이미 기록이 있는 주기는 없습니다.
                {periods.truncated && ` 최근 ${PERIOD_LIMIT}개 주기만 확인했습니다.`}</p>
              {periods.periods.length === 0 ? <p>올릴 수 있는 주기가 없습니다. 다음 주기가 끝난 뒤 다시 오세요.</p> : (
                <label className="field">
                  주기
                  <select value={period} data-testid="upload-period-select" onChange={(e) => { setPeriod(e.target.value); resetFrom("period"); }}>
                    {periods.periods.map((k) => (
                      <option key={k} value={String(k)} data-testid="period-option" data-period={k}>
                        주기 {k} ({formatKst(periodStart(current!.startsAt, itemDef.periodSec, k))} ~ {formatKst(periodEnd(current!.startsAt, itemDef.periodSec, k))}){k === periods.ended - 1 ? " · 방금 끝난 주기" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
      </section>}

      <section className="panel" aria-label="원본">
        <div className={stepClass(!!target && !ready, !target)}>
          <h2>{correction ? "새 원본과 정정 사유" : "원본 (없어도 됨)"}</h2>
          {!target ? <p className="muted">주기를 먼저 고르세요.</p> : (
            <>
              {correction && (
                <label className="field" style={{ marginBottom: 8 }}>
                  정정 사유
                  <select value={correction.reason} data-testid="correction-reason-select" onChange={(e) => setCorrection({ ...correction, reason: e.target.value })}>
                    <option value="">사유 고르기</option>
                    {Object.entries(CORRECTION_REASON_LABEL).filter(([k]) => k !== "0").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
              )}
              <div className="row">
                <label className="field">
                  원본 파일
                  <input key={fileKey} type="file" data-testid="upload-file" disabled={noOriginal} onChange={(e) => void onFile(e.target.files?.[0])} />
                </label>
                <label className="row small">
                  <input type="checkbox" checked={noOriginal} onChange={(e) => setNoOriginal(e.target.checked)} data-testid="upload-no-original" />
                  원본 없이 올리기 (원본 해시 칸을 0으로 채움)
                </label>
              </div>
              <p className="muted small">파일을 넣으면 이 브라우저가 소금(무작위 값 32바이트)을 만들어 지문(해시)을 계산합니다. 파일은 서버로 가지 않습니다.</p>
              {prepared?.original && (
                <div className="alert alert-warn" data-testid="bundle-step">
                  <p><strong>증빙 묶음을 내 컴퓨터에 내려받아야 다음 단계로 넘어갑니다.</strong> 묶음에는 원본 파일, 소금, 어느 기록의 것인지가 들어 있습니다.</p>
                  <dl className="kv small">
                    <dt>원본</dt><dd>{prepared.original.fileName} ({formatBytes(prepared.original.size)})</dd>
                    <dt>소금</dt><dd><span data-testid="bundle-salt" data-value={prepared.original.meta.salt}><Addr value={prepared.original.meta.salt} kind="hash" /></span></dd>
                    <dt>고유 번호</dt><dd><span data-testid="bundle-nonce" data-value={prepared.original.meta.nonce}><Addr value={prepared.original.meta.nonce} kind="hash" /></span></dd>
                    <dt>원본 해시</dt><dd><Addr value={prepared.original.meta.docHash} kind="hash" /></dd>
                    <dt>파일 이름</dt><dd><code>{prepared.original.bundleName}</code></dd>
                  </dl>
                  <div className="row">
                    <button type="button" className="btn" data-testid="bundle-download"
                      onClick={() => { downloadBytes(prepared.original!.bundle, prepared.original!.bundleName); setDownloaded(true); }}>
                      <Ico icon={Download} />증빙 묶음 내려받기
                    </button>
                    <strong>{BUNDLE_NOTICE}</strong>
                  </div>
                  {downloaded && <p className="small" data-testid="bundle-downloaded">내려받기를 눌렀습니다. 브라우저가 저장한 곳에 파일이 있는지 확인하세요.</p>}
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <section className="panel" aria-label="확인과 서명">
        <div className={stepClass(ready, !ready)}>
          <h2>확인과 서명</h2>
          {!ready || !built || !selected || !preview || !wallet || !config || !prepared ? (
            <p className="muted">{prepared?.original && !downloaded ? "증빙 묶음을 내려받으면 체인에 올라갈 값이 보입니다." : "앞 단계를 마치면 체인에 올라갈 값이 보입니다."}</p>
          ) : (
            <>
              <p>체인에 올라갈 값 전체입니다. 이 값에 서명합니다.</p>
              <table className="list values" data-testid="confirm-values">
                <tbody>
                  <tr><th>자산</th><td>{selected.address}</td></tr>
                  <tr><th>항목 (양식)</th><td>{ITEM_LABEL[preview.item]} · {config.schemas[preview.item - 1]}</td></tr>
                  <tr><th>약속 판</th><td>{preview.version}</td></tr>
                  <tr><th>주기 번호</th><td>{preview.period}</td></tr>
                  <tr><th>정정 순번</th><td data-testid="confirm-correction">{preview.correction}</td></tr>
                  <tr><th>원본 해시</th><td data-testid="confirm-dochash">{toHex(prepared.docHash)}{prepared.original ? "" : " (원본 없음)"}</td></tr>
                  <tr><th>정정 사유</th><td>{preview.reason ? `${preview.reason} (${CORRECTION_REASON_LABEL[preview.reason] ?? ""})` : "0 (정정 아님)"}</td></tr>
                  <tr><th>자료 71바이트</th><td>{toHex(built.data)}</td></tr>
                  <tr><th>고유 번호</th><td>{toHex(built.nonce)}</td></tr>
                  <tr><th>기록 주소</th><td>{built.attestation}</td></tr>
                  <tr><th>발급 권한</th><td>{config.credential}</td></tr>
                  <tr><th>서명자 (나)</th><td>{wallet.address}</td></tr>
                  <tr><th>만료</th><td>{RECORD_EXPIRY}{RECORD_EXPIRY === 0 ? " (없음)" : ` (${formatKst(RECORD_EXPIRY)})`}</td></tr>
                  <tr><th>수수료 납부자</th><td>{RELAY_FEE_PAYER || "(설정되지 않음)"} (서버. 수수료와 계정 비용만 냄)</td></tr>
                </tbody>
              </table>
              <p className="muted small">올라간 시각은 체인이 거래를 담은 블록의 시각으로 정하고, 여기서 적어 넣지 않습니다.</p>
            </>
          )}
          <button type="button" className="btn" data-testid="upload-sign" onClick={sign} disabled={!ready || !built || tx.busy}><Ico icon={Upload} />서명하고 올리기</button>
        </div>
        <TxProgress state={tx.state} />
      </section>

      {result && (
        <section className="panel result-in" aria-label="결과" data-testid="upload-result" data-record={result.attestation} data-signature={result.signature ?? ""}>
          <h2>결과</h2>
          <dl className="kv">
            <dt>기록 주소</dt><dd><Addr value={result.attestation} testId="upload-result-record" /> <Link href={`/record/${result.attestation}`}>기록 상세</Link></dd>
            <dt>거래 번호</dt><dd>{result.signature ? <Addr value={result.signature} kind="tx" testId="upload-result-signature" /> : <span className="muted">서버가 번호를 주지 않음(체인에서 기록을 확인함)</span>}</dd>
            <dt>올라간 시각</dt><dd><Time sec={result.blockTime} testId="upload-result-time" /></dd>
          </dl>
          {result.bundle && (
            <p className="row">
              <button type="button" className="btn btn-ghost" data-testid="bundle-redownload" onClick={() => downloadBytes(result.bundle!.bytes, result.bundle!.name)}>
                <Ico icon={Download} />증빙 묶음 다시 내려받기
              </button>
              <span className="small">{BUNDLE_NOTICE} (이 화면을 떠나면 다시 내려받을 수 없습니다)</span>
            </p>
          )}
        </section>
      )}

      <MyRecords config={config} asset={selected?.address ?? null} signer={wallet.address} tick={tick} correcting={correction?.row.address ?? null}
        onCorrect={(row) => { resetFrom("period"); setResult(null); tx.reset(); setCorrection({ row, reason: "" }); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
    </>
  );
}

/** 내가 올린 기록의 목록과 묶음 합치기 (4번 탭 SCR-05 아래 문단, 7-1번 탭 15.2절) */
function MyRecords({ config, asset, signer, tick, correcting, onCorrect }: {
  config: ConfigAccount | null; asset: string | null; signer: string; tick: number; correcting: string | null;
  onCorrect: (row: Omit<RecordRow, "createdAt">) => void;
}) {
  const [rows, setRows] = useState<Omit<RecordRow, "createdAt">[] | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeNote, setMergeNote] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    if (!config || !asset) return;
    let live = true;
    loadRecordAccounts(rpc, config, asset as Address)
      .then((r) => {
        if (!live) return;
        setRows(r.filter((x) => x.signer === signer).sort((a, b) => a.item - b.item || b.version - a.version || b.period - a.period || b.correction - a.correction));
      })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [config, asset, signer, tick]);

  const merge = async (files: FileList | null) => {
    setMergeError(null); setMergeNote(null);
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const bytes = await Promise.all(list.map(async (f) => new Uint8Array(await f.arrayBuffer())));
    try {
      const merged = mergeBundles(bytes);
      const parsed = parseBundle(merged);
      const first = parsed.manifest.entries[0];
      const name = bundleFileName(first ? first.asset : "merged", new Date());
      downloadBytes(merged, name);
      setMergeNote(`묶음 ${list.length}개를 합쳐 ${parsed.manifest.entries.length}건이 든 파일 ${name}을 내려받게 했습니다. ${BUNDLE_NOTICE}`);
    } catch (e) {
      const idx = e instanceof BundleError && e.index !== undefined ? e.index : -1;
      const fname = idx >= 0 ? list[idx]?.name : null;
      setMergeError(fname
        ? say("묶음을 합치지 않았습니다.", `${fname}은(는) 증빙 묶음으로 읽을 수 없습니다(${(e as Error).message}).`, "그 파일을 빼고 다시 고르세요.")
        : say("묶음을 합치지 않았습니다.", String((e as Error).message), "파일을 확인하고 다시 고르세요."));
    }
  };

  return (
    <section className="panel" aria-label="내가 올린 기록">
      <div className="spread">
        <h2>내가 올린 기록</h2>
        <label className="field small">
          묶음 합치기: 내려받아 둔 묶음 파일 여러 개를 고르면 파일 하나로 합칩니다
          <input type="file" multiple accept=".zip,application/zip" data-testid="bundle-merge-input" onChange={(e) => { void merge(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {mergeNote && <p className="alert alert-ok" role="status" data-testid="bundle-merge-result">{mergeNote}</p>}
      <ErrorText text={mergeError} testId="bundle-merge-error" />
      {!asset ? <p className="muted">자산을 고르면 그 자산에 이 지갑이 올린 기록이 보입니다.</p> : rows === null ? <p className="muted">읽는 중…</p> : rows.length === 0 ? <p className="muted">아직 올린 기록이 없습니다.</p> : (
        <table className="list">
          <thead><tr><th>항목</th><th>주기</th><th>정정 순번</th><th>원본</th><th>기록</th><th>정정</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.address} data-testid="my-record-row" data-record={r.address} data-period={r.period} data-correction={r.correction}>
                <td>{ITEM_LABEL[r.item] ?? r.item}</td>
                <td>약속 {r.version + 1}판 · 주기 {r.period}</td>
                <td>{r.correction}</td>
                <td>{r.docHash.some((b) => b !== 0) ? "있음" : "없음"}</td>
                <td><Addr value={r.address} /> <Link href={`/record/${r.address}`}>기록 상세</Link></td>
                <td>
                  {/* 그 주기에서 정정 순번이 가장 큰 기록만 정정할 수 있음. 앞의 기록은 "정정됨"으로 남음 */}
                  {rows.some((x) => x.item === r.item && x.version === r.version && x.period === r.period && x.correction > r.correction)
                    ? <span className="muted small">정정됨</span>
                    : <button type="button" className="btn btn-small btn-ghost" data-testid="correction-button" data-record={r.address}
                        disabled={correcting === r.address} onClick={() => onCorrect(r)}><Ico icon={Edit} />정정</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
