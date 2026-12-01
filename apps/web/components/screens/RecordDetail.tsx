"use client";
// SCR-03 기록 상세와 원본 검증 (4번 탭 SCR-03, 7-2번 탭 3절, 7-1번 탭 9.3절 "SCR-03 원본 대조").
// 배치(7-2번 탭 V-04): 왼쪽에 기록 내용과 정정 이력, 오른쪽에 원본 대조와 "원본을 아직 받지 못했을 때".
// 기록 내용과 비교할 원본 해시는 서버가 아니라 체인에서 직접 읽는다. 서버가 꺼져 있어도 이 화면은 동작한다(REQ-N-05, TC-VFY-03).
// 서버는 서명자 이름(API-09)에만 쓰고, 이름은 체인의 이름 해시와 같을 때만 보인다(5번 탭 2.3절).
// 원본 파일, 소금, 증빙 묶음은 이 브라우저 안에서만 읽고 어디에도 보내지 않는다(VFY-01).
// "대조 확인서 뽑기"(VFY-03, W15-2)는 결과가 나온 뒤 결과 아래에 보인다(7-1번 탭 9.3절 ⑤, components/Certificate.tsx).
import { useEffect, useState } from "react";
import Link from "next/link";
import { isAddress, type Address } from "@solana/kit";
import { BundleError, ITEM_LABEL, docHash, fromHex, parseBundle, periodEnd, periodStart, toHex, type AssetAccount, type IssuerAccount } from "@ppr/core";
import { checkRecord, signerFlags, type Flag, type Rule } from "@ppr/judge";
import { api } from "@/lib/api";
import {
  attestationFromNonce, chainNow, existing, getConfig, nameMatches, readAsset, readIssuer, readRecord, recordAddress, type ChainRecord,
} from "@/lib/chain";
import { CORRECTION_REASON_LABEL } from "@ppr/core";
import { MATCH_DISCLAIMER, RULE_TEXT, say } from "@/lib/messages";
import { usePathAddress } from "@/lib/usePathAddress";
import { Addr } from "@/components/Addr";
import { CertificateButton } from "@/components/Certificate";
import { ErrorText, ServerDown } from "@/components/ServerDown";
import { FlagBadges, StatusBadge } from "@/components/Status";
import { Time } from "@/components/Time";
import { CheckCircleSolid, CloseCircle, Ico } from "@/components/Icon";

interface Detail {
  rec: ChainRecord;
  asset: AssetAccount | null;
  issuer: IssuerAccount | null;
  status: { kind: "valid" } | { kind: "corrected" } | { kind: "out"; rule: Rule };
  flags: Flag[];
  range: { start: number; end: number } | null;
  prev: Address | null;
  /** 정정 전 기록의 원본 해시 (4번 탭 SCR-02 "누르면 정정 전 값과 사유") */
  prevDocHash: Uint8Array | null;
  next: Address | null;
}

const HEX64 = /^[0-9a-fA-F]{64}$/;

async function loadDetail(address: Address): Promise<Detail | null> {
  const rec = await readRecord(address);
  if (!rec) return null;
  const [config, asset, issuer, clock] = await Promise.all([getConfig(), readAsset(rec.asset), readIssuer(rec.signer as Address), chainNow()]);
  // 상태: 규칙 밖(JDG-01) → 정정됨(이 주기에 정정 기록이 있음) → 유효
  let status: Detail["status"] = { kind: "valid" };
  let range: Detail["range"] = null;
  if (asset) {
    const ja = { address: rec.asset, holder: asset.holder, assetType: asset.assetType, idHash: asset.idHash, registeredAt: asset.registeredAt, versions: asset.versions };
    const v = checkRecord(ja, { ...rec, createdAt: rec.createdAt ?? clock.now }, clock.now);
    if (!v.valid) status = { kind: "out", rule: v.rule };
    const ver = asset.versions[rec.version];
    const it = ver?.items.find((i) => i.code === rec.item);
    if (ver && it) range = { start: periodStart(ver.startsAt, it.periodSec, rec.period), end: periodEnd(ver.startsAt, it.periodSec, rec.period) };
  } else {
    status = { kind: "out", rule: "RULE-03" }; // 자산이 등록돼 있지 않음 (1번 탭 RULE-03)
  }
  // 정정 이력: 같은 자산·항목·판·주기·서명자에서 정정 순번이 하나 작은/큰 기록 (5번 탭 1.2절 "계산으로 찾을 수 있습니다")
  let prev: Address | null = null, next: Address | null = null;
  if (rec.item > 0) {
    const cands: { which: "prev" | "next"; correction: number }[] = [{ which: "next", correction: rec.correction + 1 }];
    if (rec.correction > 0) cands.push({ which: "prev", correction: rec.correction - 1 });
    const addrs = await Promise.all(cands.map(async (c) => (await recordAddress(config, rec.asset, rec.item, rec.version, rec.period, c.correction, rec.signer)).address));
    const ex = await existing(addrs);
    cands.forEach((c, i) => { if (ex[i]) { if (c.which === "prev") prev = addrs[i]; else next = addrs[i]; } });
  }
  if (status.kind === "valid" && (rec.correction > 0 || next)) status = { kind: "corrected" };
  const prevRec = prev ? await readRecord(prev).catch(() => null) : null;
  return { rec, asset, issuer, status, flags: signerFlags(issuer ?? undefined, clock.now), range, prev, prevDocHash: prevRec?.docHash ?? null, next };
}

export function RecordDetail() {
  const address = usePathAddress("record");
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [serverDown, setServerDown] = useState(false);

  useEffect(() => {
    if (!address) return;
    let live = true;
    setD(null); setError(null); setName(null);
    if (!isAddress(address)) { setError(say("기록을 열지 않았습니다.", "주소의 형식이 틀립니다.", "자산 상세에서 기록을 다시 고르세요.")); return; }
    loadDetail(address as Address)
      .then((x) => {
        if (!live) return;
        if (!x) setError(say("기록을 찾지 못했습니다.", "이 주소에는 이 서비스의 기록이 체인에 없습니다(기록 없음).", "주소를 확인하고 자산 상세에서 다시 고르세요."));
        else setD(x);
      })
      .catch((e) => { if (live) setError(say("기록을 읽지 못했습니다.", `체인에 연결할 수 없습니다(${String((e as Error).message).slice(0, 100)}).`, "잠시 뒤 새로 고치세요.")); });
    return () => { live = false; };
  }, [address]);

  // 서명자 이름 (API-09). 서버에 닿지 않으면 공개키만 보임
  useEffect(() => {
    if (!d) return;
    let live = true;
    api.issuers()
      .then((r) => {
        if (!live) return;
        setServerDown(false);
        const n = r.issuers.find((i) => i.pubkey === d.rec.signer)?.name;
        setName(n && nameMatches(n, d.issuer) ? n : null);
      })
      .catch(() => { if (live) setServerDown(true); });
    return () => { live = false; };
  }, [d]);

  if (!address) return <p className="muted">읽는 중…</p>;
  return (
    <>
      {serverDown && <ServerDown />}
      <h1>기록 상세와 원본 검증</h1>
      <ErrorText text={error} testId="record-error" />
      {!d && !error && <p className="muted">체인에서 기록을 읽는 중…</p>}
      {d && (
        <div className="grid2">
          <div className="col">
            <section className="panel" aria-label="기록 내용">
              <h2>기록 내용</h2>
              <dl className="kv">
                <dt>기록 주소</dt><dd><Addr value={d.rec.address} testId="record-address" /></dd>
                <dt>자산</dt><dd><Addr value={d.rec.asset} /> <Link href={`/asset/${d.rec.asset}`}>자산 상세</Link></dd>
                <dt>항목</dt><dd>{ITEM_LABEL[d.rec.item] ?? "설정에 없는 양식"}</dd>
                <dt>주기</dt>
                <dd>
                  약속 {d.rec.version + 1}판 · 주기 {d.rec.period}
                  {d.range && <><br /><span className="small"><Time sec={d.range.start} /> ~ <Time sec={d.range.end} /></span></>}
                </dd>
                <dt>서명자</dt>
                <dd>
                  {name && <><strong data-testid="record-signer-name">{name}</strong><br /></>}
                  <Addr value={d.rec.signer} />
                  {!name && <span className="muted small"> (이름을 확인하지 못해 공개키만 보입니다)</span>}
                </dd>
                <dt>올라간 시각</dt><dd><Time sec={d.rec.createdAt} testId="record-created-at" /></dd>
                <dt>상태</dt>
                <dd data-testid="record-status" data-status={d.status.kind === "out" ? d.status.rule : d.status.kind}>
                  {d.status.kind === "valid" && <StatusBadge text="유효" shape="filled" value="valid" />}
                  {d.status.kind === "corrected" && <StatusBadge text="정정됨" shape="filled" value="corrected" />}
                  {d.status.kind === "out" && <>
                    <StatusBadge text={`규칙 밖 (${d.status.rule})`} shape="dashed" value={d.status.rule} />
                    <span className="small">{RULE_TEXT[d.status.rule]}</span>
                  </>}
                  <FlagBadges flags={d.flags} />
                </dd>
                {d.rec.correction > 0 && <><dt>정정</dt><dd>정정 순번 {d.rec.correction} · 사유: {CORRECTION_REASON_LABEL[d.rec.reason] ?? d.rec.reason}</dd></>}
                <dt>원본 해시</dt>
                <dd><span data-testid="record-dochash" data-value={toHex(d.rec.docHash)}>
                  {d.rec.docHash.some((b) => b !== 0) ? <Addr value={toHex(d.rec.docHash)} kind="hash" /> : <span className="muted">없음</span>}
                </span></dd>
                <dt>거래 번호</dt>
                <dd>{d.rec.signature ? <Addr value={d.rec.signature} kind="tx" explorerTestId="explorer-link" /> : <span className="muted">찾지 못함</span>}</dd>
              </dl>
            </section>
            {(d.prev || d.next) && (
              <section className="panel" aria-label="정정 이력" data-testid="correction-history">
                <h2>정정 이력</h2>
                <ul>
                  {d.prev && (
                    <li data-testid="correction-prev">
                      정정 전 기록: <Addr value={d.prev} /> <Link href={`/record/${d.prev}`}>기록 상세</Link>
                      {d.prevDocHash && <> · 정정 전 원본 해시 {d.prevDocHash.some((b) => b !== 0) ? <Addr value={toHex(d.prevDocHash)} kind="hash" /> : <span className="muted">없음</span>}</>}
                      {" "}· 정정 사유: {CORRECTION_REASON_LABEL[d.rec.reason] ?? d.rec.reason}
                    </li>
                  )}
                  {d.next && <li>이 기록을 정정한 기록: <Addr value={d.next} /> <Link href={`/record/${d.next}`}>기록 상세</Link></li>}
                </ul>
              </section>
            )}
          </div>
          <div className="col">
            {d.rec.docHash.every((b) => b === 0) ? (
              <section className="panel" aria-label="원본" data-testid="no-original">
                <h2>원본 대조</h2>
                <p><strong>이 기록에는 원본이 없습니다.</strong></p>
              </section>
            ) : (
              <>
                <Verify record={d.rec} />
                <section className="panel" aria-label="원본을 아직 받지 못했을 때">
                  <h3>원본을 아직 받지 못했을 때</h3>
                  <p>원본은 보유자에게서 받습니다.</p>
                  <p><Link href={`/asset/${d.rec.asset}#contact`} data-testid="go-contact">자산 상세에서 보유자에게 접촉 요청하기</Link></p>
                  <p className="small">접촉이 승인돼 보유자에게서 증빙 묶음을 받으면 위 칸에 넣거나, <Link href={`/verify?asset=${d.rec.asset}`} data-testid="go-bundle-verify">묶음째로 이 자산의 기록 전체와 한 번에 대조</Link>할 수 있습니다.</p>
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

type Verdict = "일치" | "불일치";

/** 원본 대조 (VFY-01): 파일과 소금, 또는 증빙 묶음 하나. 결과는 "일치", "불일치" 가운데 하나 */
function Verify({ record }: { record: ChainRecord }) {
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [salt, setSalt] = useState("");
  const [result, setResult] = useState<{ verdict: Verdict; computed: string; fileName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bundleNote, setBundleNote] = useState<string | null>(null);

  // 파일과 소금이 모두 있으면 계산 (브라우저 안에서만)
  useEffect(() => {
    setResult(null);
    if (!file || !salt) return;
    if (!HEX64.test(salt.trim())) {
      setError(say("대조하지 않았습니다.", "소금은 16진수 64자여야 합니다.", "증빙 묶음의 manifest.json에 적힌 salt를 그대로 넣으세요."));
      return;
    }
    setError(null);
    const h = docHash(fromHex(salt.trim().toLowerCase()), file.bytes);
    // 32바이트가 모두 같으면 일치 (7-1번 탭 9.3절 ④). 비교하는 값은 체인에서 직접 읽은 원본 해시
    const same = h.length === record.docHash.length && h.every((b, i) => b === record.docHash[i]);
    setResult({ verdict: same ? "일치" : "불일치", computed: toHex(h), fileName: file.name });
  }, [file, salt, record]);

  const onBundle = async (f: File) => {
    setBundleNote(null); setError(null);
    try {
      const parsed = parseBundle(new Uint8Array(await f.arrayBuffer()));
      const config = await getConfig();
      // 건의 nonce로 기록 주소를 계산해 이 기록과 같은 건을 찾음 (7-1번 탭 9.3절 ①)
      for (const e of parsed.manifest.entries) {
        if (e.asset !== record.asset) continue;
        if ((await attestationFromNonce(config, e.item, e.nonce)) === record.address) {
          setFile({ name: e.fileName, bytes: parsed.files.get(e.nonce)! });
          setSalt(e.salt);
          setBundleNote(`묶음 ${f.name}에서 이 기록의 원본(${e.fileName})과 소금을 꺼냈습니다.`);
          return;
        }
      }
      setError(say("대조하지 않았습니다.", "이 묶음에는 이 기록의 원본이 없습니다.", "이 기록을 올릴 때 내려받은 묶음이나 합친 묶음을 넣으세요."));
    } catch (e) {
      setError(e instanceof BundleError
        ? say("대조하지 않았습니다.", `읽을 수 없는 파일입니다(${e.message}).`, "보유자에게서 받은 증빙 묶음(.zip)을 넣으세요.")
        : say("대조하지 않았습니다.", "파일을 읽지 못했습니다.", "다른 파일을 넣으세요."));
    }
  };

  return (
    <section className="panel" aria-label="원본 대조">
      <h2>원본 대조</h2>
      <p className="muted small">파일과 소금은 이 브라우저 안에서만 계산하고 서버로 보내지 않습니다.</p>
      <div className="col" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="field">
          원본 파일
          <input type="file" data-testid="verify-file" onChange={async (e) => {
            const f = e.target.files?.[0];
            setBundleNote(null);
            setFile(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
          }} />
        </label>
        <label className="field">
          소금 (16진수 64자)
          <input type="text" data-testid="verify-salt" value={salt} onChange={(e) => { setBundleNote(null); setSalt(e.target.value); }} autoComplete="off" spellCheck={false} />
        </label>
        <div className="muted small">또는</div>
        <label className="field">
          증빙 묶음 파일 하나 (묶음에서 이 기록의 파일과 소금을 꺼내 씀)
          <input type="file" accept=".zip,application/zip" data-testid="verify-bundle" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onBundle(f); }} />
        </label>
        {bundleNote && <p className="small" role="status">{bundleNote}</p>}
        <ErrorText text={error} testId="verify-error" />
        <div aria-live="polite">
          {result && (
            <div data-testid="verify-result" data-result={result.verdict}>
              {/* key: 새 결과마다 나타나는 움직임(DESIGN.md 8절)을 한 번 돌림. 안내 문장은 움직이지 않고 늘 그 자리에 있음 */}
              <span key={result.computed} className={`verdict ${result.verdict === "일치" ? "verdict-match" : "verdict-mismatch"}`}>
                <Ico icon={result.verdict === "일치" ? CheckCircleSolid : CloseCircle} className="verdict-mark" />{result.verdict}
              </span>
            </div>
          )}
          {/* "일치" 옆에 늘 함께 보이는 문장 (4번 탭 SCR-03, CLAUDE.md 6절). 결과 바로 아래 (7-2번 탭 V-05) */}
          <p className="disclaimer" data-testid="match-disclaimer">{MATCH_DISCLAIMER}</p>
          {result && <p className="small muted" data-testid="verify-computed">계산한 해시 <Addr value={result.computed} kind="hash" /> · 파일 {result.fileName}</p>}
          {/* 대조 확인서 뽑기 (VFY-03): 결과가 있을 때만 (3번 탭 VFY-03 "대조 결과가 없으면 만들 수 없다") */}
          {result && (
            <CertificateButton asset={record.asset} rows={[{
              record: record.address, item: record.item, version: record.version, period: record.period, correction: record.correction,
              createdAt: record.createdAt, fileName: result.fileName, computed: result.computed, verdict: result.verdict,
            }]} />
          )}
        </div>
      </div>
    </section>
  );
}
