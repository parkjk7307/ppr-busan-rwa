'use client';
// SCR-07 보유자 관리(4번 탭 SCR-07, D Task 7, 계획 DR-22). 2판 M2: 목록은 2판 IssuerV2, 해지는 2판 revoke_issuer, 이름은 소금으로 확인(ADR-0007).
// 등록은 가입 검토 승인에서 함께 하므로(D-M0-7) 이 화면에는 등록 시트를 두지 않고 가입 검토로 가는 링크만(D-M2-4).
// 해지한 보유자의 자산은 둘러보기 목록에서 빠짐(제어자 판정, listedInMarket). 관리 열쇠 지갑으로 로그인했을 때만 보임.
// - 머리: h1 "보유자 관리" + 한 줄 + 주 동작 "보유자 등록하기"(시트 issuer-register를 엶, 덮개 없음).
// - 보유자 목록(체인의 Issuer 계정 모두): 줄(issuer-row)마다 이름(보유자가 정한 글, data-user-text), 줄인 지갑 주소, 상태(글자 + 칸 모양),
//   등록 시각(한국 시각). 해지됐으면 해지 시각과 사유. 등록된 줄에는 접힌 곳 revoke(사유 고르기 + 해지하기, 열 때만 그림).
//   이름은 API-09 이름의 지문이 체인의 name_hash와 같을 때만 보이고 아니면 "이름 없음"(P3-26과 같은 규칙).
// - 등록: register_issuer 하나를 관리 열쇠 지갑이 서명해 체인에 직접 보냄(P3-07, S-05). 확정되면 이름을 API-09로 넣고,
//   이름 넣기가 실패해도 등록은 된 것이라고 알림. 세 단계는 시트 안([data-tx="register"]).
// - 해지: revoke_issuer 하나. 세 단계([data-tx="revoke"])는 그 줄 안, 접힌 곳 밖에 둠(해지되어 접힌 곳이 사라져도 결과가 보이게).
//   한 번에 하나만(진행 중에는 해지 단추를 끔). 화면은 잠그지 않음.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { Address } from '@solana/kit';
import { fromHex } from '@ppr/core';
import { COPY, t } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { listIssuersV2, webRpc, type IssuerRow } from '../../../lib/chain';
import { formatKst } from '../../../lib/format';
import { ServerUnreachableError } from '../../../lib/api';
import { verifiedHolderName, type IssuerNameRow } from '../../../lib/assets';
import { submitRevokeIssuerV2 } from '../../../lib/register';
import { DirectSendError, WalletChangedTxError, WalletRejectedError } from '../../../lib/tx';
import { Addr } from '../../../components/Addr';
import { ServerBanner } from '../../../components/ServerBanner';
import { TxProgress, useTxProgress } from '../../../components/TxProgress';
import { useWallet } from '../../../components/WalletProvider';
import { RolesFailed } from '../../../components/RolesFailed';
import { Button } from '../../../components/ui/Button';
import { Disclosure } from '../../../components/ui/Disclosure';
import { Select } from '../../../components/ui/Select';
import { roleGate } from '../../../lib/roles';

type Reason = 1 | 2 | 3;
const REASONS = ([1, 2, 3] as const).map((r) => ({ value: r, label: COPY.scr07.reasons[r] }));
const reasonText = (n: number) => COPY.scr07.reasons[n as Reason] ?? String(n);

/** 이 화면이 체인에 보내는 rpc(webRpc는 모두 가짐) */
const directCtx = () => ({ rpc: webRpc() as unknown as Parameters<typeof submitRevokeIssuerV2>[0]['rpc'], addresses: WEB_CONFIG.addresses });

export default function HoldersPage() {
  const { wallet, rolesState } = useWallet();
  const gate = roleGate(!!wallet, rolesState, 'admin');
  if (wallet && gate === 'allowed') return <HoldersAdmin key={wallet.address} />;
  return (
    <section className="holders-page" aria-labelledby="scr07-title">
      <header className="holders-head">
        <h1 id="scr07-title" className="page-title">{COPY.menu.scr07}</h1>
      </header>
      {gate === 'loading' && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {gate === 'failed' && <RolesFailed />}
      {(gate === 'noWallet' || gate === 'denied') && <p className="notice-box" role="status">{COPY.scr07.adminOnly}</p>}
    </section>
  );
}

function HoldersAdmin() {
  const { wallet, relay } = useWallet();
  const [rows, setRows] = useState<IssuerRow[] | null>(null);
  const [listError, setListError] = useState(false);
  const [names, setNames] = useState<IssuerNameRow[] | null>(null);
  const [serverDown, setServerDown] = useState(false);

  const [reasons, setReasons] = useState<Record<string, Reason | undefined>>({});
  const [revokeBusy, setRevokeBusy] = useState(false);
  /** 마지막 해지 동작의 대상(그 줄 안에 세 단계와 글을 보임) */
  const [revokeTarget, setRevokeTarget] = useState<Address | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revProgress, onRevStage, resetRev] = useTxProgress();

  const load = useCallback(async () => {
    try {
      setRows(await listIssuersV2(webRpc(), WEB_CONFIG.addresses));
      setListError(false);
    } catch {
      setListError(true);
    }
    try {
      // 관리 열쇠 지갑의 표로 이름과 소금을 읽음(자격 있는 사람, D-M0-2). 이름은 소금으로 해시해 체인 지문과 맞을 때만 보임
      setNames(await relay.issuerNames());
      setServerDown(false);
    } catch (e) {
      setNames(null);
      setServerDown(e instanceof ServerUnreachableError);
    }
  }, [relay]);
  useEffect(() => { void load(); }, [load]);

  const revoke = async (target: Address) => {
    if (!wallet || revokeBusy) return;
    setRevokeTarget(target);
    setRevokeError(null);
    const reason = reasons[target];
    if (!reason) return setRevokeError(COPY.errors.chain[6002]);
    setRevokeBusy(true);
    resetRev();
    try {
      await submitRevokeIssuerV2(directCtx(), wallet, { signer: target, reason }, onRevStage);
      await load();
    } catch (err) {
      if (!progressShown(err)) setRevokeError(COPY.errors.CHAIN_UNAVAILABLE);
    } finally {
      setRevokeBusy(false);
    }
  };

  return (
    <section className="holders-page" aria-labelledby="scr07-title">
      <header className="holders-head">
        <h1 id="scr07-title" className="page-title">{COPY.menu.scr07}</h1>
        <p className="holders-lead">{COPY.scr07.lead}</p>
        <p className="holders-lead" data-testid="issuer-register-moved">
          {COPY.scr07.registerMoved} <Link href="/admin/kyc">{COPY.scr07.toKyc}</Link>
        </p>
      </header>

      <ServerBanner show={serverDown} />

      <section className="holders-list" aria-labelledby="scr07-list">
        <h2 id="scr07-list" className="holders-list-title">
          {COPY.scr07.listTitle}
          {rows && rows.length > 0 && <span className="holders-count num">{t(COPY.scr07.listCount, { count: rows.length })}</span>}
        </h2>
        {listError && <p className="error-line" role="alert">{COPY.errors.CHAIN_UNAVAILABLE}</p>}
        {!rows && !listError && <p className="muted-line" role="status">{COPY.common.loading}</p>}
        {rows && rows.length === 0 && <p className="empty-state">{COPY.scr07.registerMoved}</p>}
        {rows && rows.length > 0 && names === null && !serverDown && <p className="muted-line">{COPY.scr07.accountNames}</p>}
        {rows && rows.length > 0 && (
          <ul className="issuer-list">
            {rows.map((r) => {
              const revoked = r.revokedAt > 0;
              const shown = verifiedHolderName(names, r.signer, fromHex(r.nameHash));
              const mine = revokeTarget === r.signer;
              return (
                <li key={r.signer} className="issuer-item" data-testid="issuer-row" data-signer={r.signer} data-status={revoked ? 'revoked' : 'registered'}>
                  <div className="issuer-top">
                    <h3 className="issuer-name">
                      {shown ? <span data-user-text="">{shown}</span> : <span className="issuer-noname">{COPY.scr07.noName}</span>}
                    </h3>
                    <span className="status-mark issuer-status" data-state={revoked ? 'revoked' : 'registered'}>
                      <span className="status-cell" aria-hidden="true" />
                      {revoked ? COPY.status.revoked : COPY.status.registered}
                    </span>
                  </div>
                  <dl className="issuer-facts">
                    <div>
                      <dt>{COPY.scr07.colPubkey}</dt>
                      <dd><Addr value={r.signer} /></dd>
                    </div>
                    <div>
                      <dt>{COPY.scr07.colRegisteredAt}</dt>
                      <dd><span className="num">{formatKst(r.registeredAt)}</span> <span className="tz">{COPY.ui.kstShort}</span></dd>
                    </div>
                    {revoked && (
                      <>
                        <div>
                          <dt>{COPY.scr07.colRevokedAt}</dt>
                          <dd><span className="num">{formatKst(r.revokedAt)}</span> <span className="tz">{COPY.ui.kstShort}</span></dd>
                        </div>
                        <div>
                          <dt>{COPY.scr07.colReason}</dt>
                          <dd>{reasonText(r.revokeReason)}</dd>
                        </div>
                      </>
                    )}
                  </dl>
                  {!revoked && (
                    <Disclosure name="revoke" className="issuer-revoke" summary={COPY.scr07.revokeTitle}>
                      {() => (
                        <div className="revoke-body">
                          <label className="field">
                            <span className="field-label">{COPY.scr07.reasonLabel}</span>
                            <Select
                              data-testid="issuer-revoke-reason"
                              value={reasons[r.signer] ? String(reasons[r.signer]) : ''}
                              onChange={(e) => setReasons((m) => ({ ...m, [r.signer]: e.target.value === '' ? undefined : (Number(e.target.value) as Reason) }))}
                            >
                              <option value="">{COPY.scr07.reasonPick}</option>
                              {REASONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </Select>
                          </label>
                          <p className="revoke-notice">{COPY.scr07.revokeNotice}</p>
                          <p className="revoke-notice">{COPY.scr07.revokeHides}</p>
                          <Button variant="line" size="sm" data-testid="issuer-revoke-button" disabled={revokeBusy} onClick={() => { void revoke(r.signer); }}>
                            {COPY.scr07.revokeButton}
                          </Button>
                        </div>
                      )}
                    </Disclosure>
                  )}
                  {mine && (revokeError || revProgress) && (
                    <div className="issuer-tx" data-tx="revoke">
                      {revokeError && <p className="error-line" role="alert">{revokeError}</p>}
                      {revProgress && <TxProgress stage={revProgress.stage} text={revProgress.text} reached={revProgress.reached} signature={revProgress.signature} />}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

    </section>
  );
}

/** 서명 단계부터의 실패인가(그러면 TxProgress가 글을 보임). 체인 읽기처럼 그 전의 실패면 false */
function progressShown(err: unknown): boolean {
  return err instanceof WalletRejectedError || err instanceof WalletChangedTxError || err instanceof DirectSendError;
}
