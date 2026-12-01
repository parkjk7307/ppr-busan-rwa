"use client";
// SCR-09 묶음 대조와 대조 확인서 (4번 탭 SCR-09, 3번 탭 VFY-02·03, 7-1번 탭 15.3절·15.4절). 권장(W15).
// 시안이 없어 4번 탭 표의 위에서 아래 순서로 놓음: 자산 → 묶음 넣기 → ("일치"의 뜻) 합계·결과 표 → 다른 자산의 것 → 대조 확인서.
// 지갑 없이 쓴다. 체인을 직접 읽고 서버는 부르지 않는다. 묶음도 원본도 서버로 가지 않는다(REQ-N-05, VFY-02 ④).
// 자산을 고른 채로 올 때는 /verify?asset=<자산 주소> (7-1번 탭 9.1절). 정적 내보내기라 주소 줄에서 직접 읽는다.
import { useEffect, useState } from "react";
import { isAddress, type Address } from "@solana/kit";
import { BundleError, parseBundle, type ParsedBundle } from "@ppr/core";
import { checkBundleOnChain, type BundleCheck } from "@/lib/bundleChain";
import { readAsset } from "@/lib/chain";
import { say } from "@/lib/messages";
import { BundleResult } from "@/components/BundleResult";
import { ErrorText } from "@/components/ServerDown";

export function BundleVerify() {
  const [asset, setAsset] = useState("");
  const [bundle, setBundle] = useState<{ name: string; parsed: ParsedBundle } | null>(null);
  const [check, setCheck] = useState<BundleCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const a = new URLSearchParams(window.location.search).get("asset");
    if (a) setAsset(a);
  }, []);

  // 자산 주소와 묶음이 모두 있으면 대조 (자산을 바꾸거나 묶음을 바꾸면 다시)
  useEffect(() => {
    setCheck(null);
    const a = asset.trim();
    if (!bundle || !a) return;
    if (!isAddress(a)) { setError(say("대조하지 않았습니다.", "자산 주소의 형식이 틀립니다.", "자산 상세의 주소를 그대로 넣으세요.")); return; }
    let live = true;
    setBusy(true); setError(null);
    (async () => {
      if (!(await readAsset(a as Address))) throw new Error("NO_ASSET");
      return checkBundleOnChain(a as Address, bundle.parsed);
    })()
      .then((c) => { if (live) setCheck(c); })
      .catch((e) => {
        if (!live) return;
        setError((e as Error).message === "NO_ASSET"
          ? say("대조하지 않았습니다.", "이 주소로 등록된 자산이 체인에 없습니다.", "자산 주소를 확인하세요.")
          : say("대조하지 않았습니다.", `체인을 읽을 수 없습니다(${String((e as Error).message).slice(0, 100)}).`, "잠시 뒤 다시 넣으세요."));
      })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [asset, bundle]);

  const onFile = async (f: File) => {
    setError(null); setBundle(null); setCheck(null);
    try {
      setBundle({ name: f.name, parsed: parseBundle(new Uint8Array(await f.arrayBuffer())) });
    } catch (e) {
      // 묶음 형식이 아니면 "읽을 수 없는 파일" (3번 탭 VFY-02, 5번 탭 3.7절)
      setError(say("대조하지 않았습니다.", `${f.name}은(는) 읽을 수 없는 파일입니다${e instanceof BundleError ? `(${e.message})` : ""}.`, "보유자에게서 받은 증빙 묶음(.zip)을 넣으세요."));
    }
  };

  return (
    <>
      <h1>묶음 대조와 대조 확인서</h1>
      <p className="muted small">보유자에게서 받은 증빙 묶음 파일 하나로 자산의 기록 전체를 한 번에 대조합니다. 이 브라우저가 체인에서 직접 읽어 계산하고, 묶음과 원본은 서버로 보내지 않습니다. 지갑은 필요 없습니다.</p>
      <section className="panel" aria-label="자산">
        <h2>자산</h2>
        <label className="field">
          자산 주소
          <input type="text" className="wide" value={asset} onChange={(e) => setAsset(e.target.value)} data-testid="verify-asset-input" autoComplete="off" spellCheck={false} />
        </label>
      </section>
      <section className="panel" aria-label="묶음 넣기">
        <h2>묶음 넣기</h2>
        <label className="field">
          증빙 묶음 파일 (한 건짜리든 합친 것이든)
          <input type="file" accept=".zip,application/zip" data-testid="verify-bundle-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f); }} />
        </label>
        {bundle && <p className="small" role="status" data-testid="verify-bundle-name">넣은 묶음: {bundle.name} ({bundle.parsed.manifest.entries.length}건)</p>}
        <ErrorText text={error} testId="bundle-error" />
        {busy && <p className="muted">체인에서 이 자산의 기록 전체를 읽고 대조하는 중…</p>}
      </section>
      {check && <BundleResult asset={asset.trim()} check={check} />}
    </>
  );
}
