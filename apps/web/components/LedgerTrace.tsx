'use client';
// Solana 공개 장부와 맞춰 본 과정(live-demo 브랜치, DECISIONS D-LIVE-39, 사용자 요청 2026-12-09 + 멘토 피드백: Solana를 쓰는 부분을 드러냄).
// - 세 걸음(지문 만들기 → Solana에서 기록 읽기 → 지문 맞춰 보기)과, 실제로 읽은 값(읽은 장부·읽은 곳·장부 위치·장부 시각·자산 계정·프로그램 둘)
// - 대조는 lib/bundle-verify.ts가 이미 한 것이고, 여기는 그 과정을 보이기만 함. 판단 말 없음
// - 주소는 앞 4자…뒤 4자, 누르면 Solana Explorer의 그 계정(새 창). 시각은 한국 시각 초까지
// - 받은 꾸러미와 공개 대조(/verify)가 같이 씀
// - 이름표: ledger-trace, trace-fact(data-fact), explorer-link
import { SAS_PROGRAM_ADDRESS, formatKst } from '@ppr/core';
import { COPY, t } from '../lib/copy';
import { WEB_CONFIG } from '../lib/config';
import { explorerUrl, shortAddr } from '../lib/format';
import { rpcHost } from '../lib/ledger-proof';
import type { BundleVerify } from '../lib/bundle-verify';

const T = COPY.receive.trace;

function Addr({ address, what }: { address: string; what: string }) {
  return (
    <a
      href={explorerUrl('address', address, WEB_CONFIG.addresses.cluster, WEB_CONFIG.rpcUrl)} target="_blank" rel="noopener noreferrer"
      className="ck-addr mk-mono" data-testid="explorer-link" title={address} aria-label={t(T.explorerAria, { what })}
    >
      {shortAddr(address)} <span aria-hidden="true">↗</span>
    </a>
  );
}

export function LedgerTrace({ result, asset }: { result: Pick<BundleVerify, 'rows' | 'totals' | 'chainNow'>; asset: string | null }) {
  const host = rpcHost(WEB_CONFIG.rpcUrl);
  const { match, mismatch, notOnChain } = result.totals;
  const facts: [string, string, React.ReactNode][] = [
    ['net', T.net, WEB_CONFIG.addresses.cluster === 'devnet' ? T.netDevnet : T.netLocal],
    ...(host ? [['rpc', T.rpc, <span key="h" className="mk-mono">{host}</span>] as [string, string, React.ReactNode]] : []),
    ...(result.chainNow ? [
      ['slot', T.slot, <span key="s" className="num">{result.chainNow.slot.toLocaleString('ko-KR')}</span>] as [string, string, React.ReactNode],
      ['time', T.time, <span key="t" className="num">{formatKst(result.chainNow.now)}</span>] as [string, string, React.ReactNode],
    ] : []),
    ...(asset ? [['asset', T.asset, <Addr key="a" address={asset} what={T.asset} />] as [string, string, React.ReactNode]] : []),
    ['program', T.program, <Addr key="p" address={WEB_CONFIG.addresses.program} what={T.program} />],
    ['sas', T.sas, <Addr key="x" address={SAS_PROGRAM_ADDRESS} what={T.sas} />],
  ];
  return (
    <section className="mk-panel ck-trace" data-testid="ledger-trace" aria-labelledby="ck-trace-h">
      <h2 id="ck-trace-h" className="ck-h2">{T.title}</h2>
      <ol className="ck-steps">
        <li>
          <span className="ck-step-n num" aria-hidden="true">1</span>
          <div><strong>{T.step1}</strong><p>{t(T.step1Text, { count: result.rows.length })}</p></div>
        </li>
        <li>
          <span className="ck-step-n num" aria-hidden="true">2</span>
          <div><strong>{T.step2}</strong><p>{T.step2Text}</p></div>
        </li>
        <li>
          <span className="ck-step-n num" aria-hidden="true">3</span>
          <div>
            <strong>{T.step3}</strong><p>{T.step3Text}</p>
            <p className="num ck-step-count">{t(T.step3Count, { same: match, diff: mismatch, missing: notOnChain })}</p>
          </div>
        </li>
      </ol>
      <dl className="ck-facts">
        {facts.map(([key, label, value]) => (
          <div key={key} data-testid="trace-fact" data-fact={key}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <p className="ck-small">{COPY.help.sas}</p>
    </section>
  );
}
