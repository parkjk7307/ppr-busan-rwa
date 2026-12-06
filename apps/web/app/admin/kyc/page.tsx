'use client';
// 운영자 가입 검토(ADR-0005, 설계서 6.1·6.2): 가입을 요청한 증권사·보유자의 회사 정보를 보고 승인함. 모의.
// - 승인 = 서버의 가입 상태를 승인으로 바꿈. 보유자는 이어서 그 열쇠를 보유자로 등록함: 서버가 {signer, nameHash, salt}를 주고
//   (소금은 서버 issuers 표 하나, D-M0-3), 2판 register_issuer(issuer2, issuerNameHash(소금, 회사명))를 관리 열쇠 지갑이 서명해
//   체인에 직접 보냄(submitRegisterIssuerV2, 세 단계 보임, 2판 M0). 확정 뒤 API-09에 {pubkey, name, salt}.
//   관리 열쇠 지갑이 없으면 승인만 하고, 지갑으로 로그인한 뒤 "보유자로 등록하기"로 이어 감(승인은 다시 눌러도 같은 소금).
// - 새 열쇠 등록(최종 검토 I-4): 열쇠를 잃은 보유자가 남긴 새 열쇠를 같은 이름·같은 소금으로 2판 register_issuer(관리 열쇠 지갑, 세 단계)
//   → 확정 뒤 서버가 체인을 보고 계정의 서명 열쇠를 바꿈. 이전 자산과 새 자산을 잇는 일(link_asset, 두 기기 공동 서명)은 만들지 않음(못 만든 것)
// - 이름표: admin-kyc-row, admin-kyc-approve, admin-kyc-register, admin-kyc-error, admin-kyc-new-key, admin-kyc-new-key-done
import { useCallback, useEffect, useState } from 'react';
import type { Address } from '@solana/kit';
import { COPY } from '../../../lib/copy';
import { WEB_CONFIG } from '../../../lib/config';
import { listIssuersV2, webRpc } from '../../../lib/chain';
import { formatKst } from '../../../lib/format';
import { uiErrorText } from '../../../lib/errors';
import { IssuerExistsError, nameSaveErrorText, submitRegisterIssuerV2 } from '../../../lib/register';
import type { KycRow } from '../../../lib/session';
import { Addr } from '../../../components/Addr';
import { TxProgress, useTxProgress } from '../../../components/TxProgress';
import { useAccount } from '../../../components/AccountProvider';
import { useWallet } from '../../../components/WalletProvider';
import { testWalletFromWindow } from '../../../lib/test-wallet';
import { Button } from '../../../components/ui/Button';

const directCtx = () => ({ rpc: webRpc() as unknown as Parameters<typeof submitRegisterIssuerV2>[0]['rpc'], addresses: WEB_CONFIG.addresses });

export default function AdminKycPage() {
  const { ready, account } = useAccount();
  if (!ready) return <section className="holders-page"><p className="muted-line" role="status">{COPY.common.loading}</p></section>;
  if (!account) return <Gate text={COPY.account.adminLoginFirst} />;
  if (account.role !== 'operator' || account.kyc !== 'approved') return <Gate text={COPY.account.adminOnly} />;
  return <KycAdmin />;
}

function Gate({ text }: { text: string }) {
  return (
    <section className="holders-page" aria-labelledby="kyc-admin-title">
      <header className="holders-head"><h1 id="kyc-admin-title" className="page-title">{COPY.account.adminTitle}</h1></header>
      <p className="notice-box" role="status">{text}</p>
    </section>
  );
}

function KycAdmin() {
  const { client } = useAccount();
  const { wallet, rolesState, relay, connect, connecting } = useWallet();
  const adminWallet = wallet && rolesState.status === 'ready' && rolesState.roles.admin ? wallet : null;
  const [rows, setRows] = useState<KycRow[] | null>(null);
  const [onChain, setOnChain] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [progress, onStage, resetProgress] = useTxProgress();

  const load = useCallback(async () => {
    try {
      setRows(await client.adminKycList());
      setError(null);
    } catch (e) {
      setError(uiErrorText(e));
    }
    try {
      setOnChain(new Set((await listIssuersV2(webRpc(), WEB_CONFIG.addresses)).map((r) => r.signer)));
    } catch {
      setOnChain(null); // 체인을 읽지 못함: 등록 여부를 모름
    }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  /** 보유자 등록 거래(관리 열쇠 지갑이 서명). 이미 같은 이름으로 등록돼 있으면 이름만 다시 넣음 */
  const register = async (row: KycRow) => {
    if (!adminWallet || !row.registration || !row.company) return;
    setTarget(row.id);
    setNote(null);
    resetProgress();
    try {
      const r = await submitRegisterIssuerV2(
        directCtx(), relay, adminWallet, { signer: row.registration.signer as Address, name: row.company, salt: row.registration.salt }, onStage,
      );
      if (!r.nameSaved) setNote(nameSaveErrorText(r.nameError));
    } catch (e) {
      if (e instanceof IssuerExistsError) setNote(COPY.scr07.alreadyRegistered);
      // 보내기 실패의 글은 TxProgress가 보임
    }
  };

  /** 새 열쇠 등록: 등록 값 → 2판 register_issuer(이미 같은 지문으로 있으면 거래 없이 이름만) → 서버가 계정의 서명 열쇠를 바꿈 */
  const registerNewKey = async (row: KycRow) => {
    if (busy || !adminWallet || !row.company) return;
    setBusy(row.id);
    setTarget(row.id);
    setError(null);
    setNote(null);
    resetProgress();
    try {
      const { registration } = await client.adminNewKey(row.id);
      const r = await submitRegisterIssuerV2(
        directCtx(), relay, adminWallet, { signer: registration.signer as Address, name: row.company, salt: registration.salt }, onStage,
      );
      if (!r.nameSaved) setNote(nameSaveErrorText(r.nameError));
      await client.adminNewKeyDone(row.id);
      setDoneKey(row.id);
      await load();
    } catch (e) {
      if (e instanceof IssuerExistsError) setNote(COPY.scr07.alreadyRegistered);
      else setError(uiErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const approve = async (row: KycRow) => {
    if (busy) return;
    setBusy(row.id);
    setError(null);
    try {
      const r = await client.adminApprove(row.id);
      const fresh: KycRow = { ...row, ...r.account, registration: r.registration };
      await load();
      if (r.registration && adminWallet) await register(fresh);
      await load();
    } catch (e) {
      setError(uiErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const pending = (rows ?? []).filter((r) => r.kyc === 'pending');
  const approved = (rows ?? []).filter((r) => r.kyc === 'approved');
  const registered = (r: KycRow) => r.registration !== undefined && onChain?.has(r.registration.signer) === true;

  const renderRow = (r: KycRow) => (
    <li key={r.id} className="issuer-item" data-testid="admin-kyc-row" data-account={r.id} data-kyc={r.kyc} data-role={r.role ?? ''}>
      <div className="issuer-top">
        <h3 className="issuer-name"><span data-user-text="">{r.company}</span></h3>
        <span className="status-mark kyc-state issuer-status" data-state={r.kyc === 'approved' ? 'approved' : 'pending'}>
          <span className="status-cell" aria-hidden="true" />
          {r.kyc === 'approved' ? COPY.account.approvedStatus : COPY.account.pendingStatus}
          {' · '}{r.role === 'holder' ? COPY.account.adminRoleHolder : COPY.account.adminRoleFirm}
        </span>
      </div>
      <dl className="issuer-facts">
        <div><dt>{COPY.account.adminEmail}</dt><dd data-user-text="">{r.email}</dd></div>
        <div><dt>{COPY.account.adminBizNo}</dt><dd className="num" data-user-text="">{r.bizNo}</dd></div>
        <div><dt>{COPY.account.adminContact}</dt><dd data-user-text="">{r.contact}</dd></div>
        <div><dt>{COPY.account.adminTitleLabel}</dt><dd data-user-text="">{r.title}</dd></div>
        <div><dt>{`${COPY.account.adminRequestedAt} ${COPY.common.kst}`}</dt><dd className="num">{formatKst(r.createdAt)}</dd></div>
        <div>
          <dt>{COPY.account.adminKey}</dt>
          <dd>{r.signer ? <Addr value={r.signer} /> : COPY.account.adminNoKey}</dd>
        </div>
        {r.newSigner && <div><dt>{COPY.account.adminNewKey}</dt><dd><Addr value={r.newSigner} /></dd></div>}
      </dl>
      {r.kyc === 'pending' && (
        <>
          {r.role === 'holder' && !r.signer && <p className="field-hint">{COPY.account.adminKeyMissing}</p>}
          <Button size="sm" data-testid="admin-kyc-approve" disabled={busy !== null || (r.role === 'holder' && !r.signer)} onClick={() => { void approve(r); }}>
            {r.role === 'holder' && adminWallet ? COPY.account.adminApproveRegister : COPY.account.adminApprove}
          </Button>
        </>
      )}
      {r.kyc === 'approved' && r.role === 'holder' && (
        registered(r)
          ? <p className="field-hint" data-testid="admin-kyc-registered">{COPY.account.adminRegistered}</p>
          : (
            <>
              {onChain !== null && <p className="field-hint">{COPY.account.adminRegisterNote}</p>}
              <Button size="sm" variant="line" data-testid="admin-kyc-register" disabled={!adminWallet || busy !== null} onClick={() => { void register(r); }}>
                {COPY.account.adminRegister}
              </Button>
            </>
          )
      )}
      {r.kyc === 'approved' && r.role === 'holder' && r.newSigner && (
        <>
          <p className="field-hint">{COPY.account.adminNewKeyNote}</p>
          <Button size="sm" variant="line" data-testid="admin-kyc-new-key" disabled={!adminWallet || busy !== null} onClick={() => { void registerNewKey(r); }}>
            {COPY.account.adminNewKeyRegister}
          </Button>
        </>
      )}
      {doneKey === r.id && !r.newSigner && <p className="field-hint" role="status" data-testid="admin-kyc-new-key-done">{COPY.account.adminNewKeyDone}</p>}
      {target === r.id && (note || progress) && (
        <div className="issuer-tx" data-tx="register">
          {progress && <TxProgress stage={progress.stage} text={progress.text} reached={progress.reached} signature={progress.signature} />}
          {note && <p className="notice-box" role="status">{note}</p>}
        </div>
      )}
    </li>
  );

  return (
    <section className="holders-page" aria-labelledby="kyc-admin-title">
      <header className="holders-head">
        <h1 id="kyc-admin-title" className="page-title">{COPY.account.adminTitle}</h1>
        <p className="holders-lead">{COPY.account.adminLead}</p>
        <p className="mock-note" role="note">{COPY.account.kycMock}</p>
        {!adminWallet && (
          <div className="notice-box" role="status" data-testid="admin-kyc-need-wallet">
            <p>{COPY.account.adminNeedWallet}</p>
            {!wallet && (
              <Button size="sm" variant="line" data-testid="connect-wallet" disabled={connecting} onClick={() => { void connect(testWalletFromWindow() ? 'test' : 'phantom'); }}>
                {COPY.account.adminConnectWallet}
              </Button>
            )}
          </div>
        )}
      </header>
      {error && <p className="error-line" role="alert" data-testid="admin-kyc-error">{error}</p>}
      {!rows && !error && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {rows && rows.length === 0 && <p className="empty-state">{COPY.account.adminEmpty}</p>}
      {pending.length > 0 && (
        <section className="holders-list" aria-labelledby="kyc-pending-list">
          <h2 id="kyc-pending-list" className="holders-list-title">{COPY.account.adminPending}</h2>
          <ul className="issuer-list">{pending.map(renderRow)}</ul>
        </section>
      )}
      {approved.length > 0 && (
        <section className="holders-list" aria-labelledby="kyc-approved-list">
          <h2 id="kyc-approved-list" className="holders-list-title">{COPY.account.adminApproved}</h2>
          <ul className="issuer-list">{approved.map(renderRow)}</ul>
        </section>
      )}
    </section>
  );
}
