'use client';
// 가입 흐름(ADR-0005, 설계서 6.1): 역할 고르기 → 회사 정보(가입 검토, 모의) → 내 열쇠 만들기 + 백업 → 검토 중 → 승인됨.
// 열쇠가 다른 기기에만 있으면 "열쇠 없는 기기" 안내(백업 불러오기 / 새 열쇠).
// 이름표: role-firm, role-holder, role-next, kyc-company, kyc-bizno, kyc-contact, kyc-title, kyc-submit, kyc-mock, kyc-pending, kyc-approved,
//   key-password, key-password-again, key-create, key-backup, key-backup-download, key-backup-kept, key-continue, key-phantom, key-error,
//   keyless, keyless-file, keyless-password, keyless-import, keyless-new, keyless-requested
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { COPY } from '../../lib/copy';
import { uiErrorText } from '../../lib/errors';
import { ApiError } from '../../lib/api';
import { BackupAccountError, BackupFormatError, BackupPasswordError, backupFileName, createBrowserKey, importBackup } from '../../lib/browser-key';
import type { Account } from '../../lib/session';
import type { WalletPort } from '../../lib/wallet';
import { connectOwnWallet } from '../../lib/test-wallet';
import { useAccount } from '../../components/AccountProvider';
import { Button, buttonClass } from '../../components/ui/Button';
import { OptionCards } from '../../components/ui/OptionCards';
import { DropZone } from '../../components/ui/DropZone';

const MIN_PASSWORD = 8;

export default function KycPage() {
  const { ready, account, signer } = useAccount();
  const router = useRouter();
  useEffect(() => { if (ready && account?.role === 'operator') router.replace('/admin/kyc'); }, [ready, account, router]);

  if (!ready) return <section className="account-page"><p className="muted-line" role="status">{COPY.common.loading}</p></section>;
  if (!account) {
    return (
      <section className="account-page">
        <p className="notice-box" role="status">{COPY.account.sessionExpired}</p>
        <Link href="/login" className={buttonClass('primary', 'md', true)}>{COPY.account.loginLink}</Link>
      </section>
    );
  }
  if (account.role === 'operator') return null;
  if (account.kyc === 'none' || !account.role) return <RoleAndForm account={account} />;
  if (!account.signer) return <KeyMaker account={account} />;
  if (!signer) return <Keyless account={account} />;
  return account.kyc === 'pending' ? <Pending /> : <Approved account={account} />;
}

// ---- 역할 고르기 → 회사 정보 ----

function RoleAndForm({ account }: { account: Account }) {
  const { client, setAccount } = useAccount();
  const [role, setRole] = useState<'firm' | 'holder' | null>(account.role === 'firm' || account.role === 'holder' ? account.role : null);
  const [form, setForm] = useState(false);
  const [v, setV] = useState({ company: account.company ?? '', bizNo: '', contact: '', title: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !role) return;
    setBusy(true);
    setError(null);
    try {
      setAccount(await client.submitKyc({ role, ...v }));
    } catch (err) {
      setError(uiErrorText(err));
      setBusy(false);
    }
  };

  // 와이어플로우 "들어오기 가입 회사 정보"(D-LIVE-31): 한 장에 역할 고르기(나란히 두 칸)와 회사 정보(두 줄 두 칸).
  // 회사 정보는 역할을 고르고 "다음"을 누르면 그 아래에 펼쳐짐(역할은 그 자리에서 다시 고를 수 있음)
  const open = form && !!role;
  return (
    <section className="kyc-page" aria-labelledby="role-title" data-testid="role-step">
      <h1 id="role-title" className="kyc-h">{COPY.account.roleTitle}</h1>
      <OptionCards
        name="account-role"
        testId="role-options"
        legend={COPY.account.roleLegend}
        value={role}
        onChange={(x) => setRole(x as 'firm' | 'holder')}
        options={[
          { value: 'firm', title: COPY.account.roleFirm, sub: COPY.account.roleFirmSub, testId: 'role-firm' },
          { value: 'holder', title: COPY.account.roleHolder, sub: COPY.account.roleHolderSub, testId: 'role-holder' },
        ]}
      />
      {!open && (
        <div className="kyc-bar">
          <span className="mk-sub">{COPY.account.roleLead}</span>
          <Button data-testid="role-next" disabled={!role} onClick={() => setForm(true)}>{COPY.account.next}</Button>
        </div>
      )}
      {open && (
        <form className="kyc-form" onSubmit={submit} noValidate aria-labelledby="kyc-title">
          <h2 id="kyc-title" className="kyc-h kyc-h2">{COPY.account.kycTitle}</h2>
          <p className="mk-sub">{COPY.account.kycLead}</p>
          <div className="kyc-grid">
            <label className="field">
              <span className="field-label">{COPY.account.company}</span>
              <input data-testid="kyc-company" type="text" autoComplete="organization" value={v.company} onChange={set('company')} />
            </label>
            <label className="field">
              <span className="field-label">{COPY.account.bizNo}</span>
              <input data-testid="kyc-bizno" type="text" inputMode="numeric" value={v.bizNo} onChange={set('bizNo')} />
              <span className="field-hint">{COPY.account.bizNoHint}</span>
            </label>
            <label className="field">
              <span className="field-label">{COPY.account.contact}</span>
              <input data-testid="kyc-contact" type="text" autoComplete="name" value={v.contact} onChange={set('contact')} />
            </label>
            <label className="field">
              <span className="field-label">{COPY.account.title}</span>
              <input data-testid="kyc-title" type="text" autoComplete="organization-title" value={v.title} onChange={set('title')} />
            </label>
          </div>
          <p className="mock-note" role="note" data-testid="kyc-mock">{COPY.account.kycMock}</p>
          {error && <p className="error-line" role="alert">{error}</p>}
          <div className="kyc-bar">
            <span />
            <Button type="submit" data-testid="kyc-submit" disabled={busy}>{COPY.account.kycSubmit}</Button>
          </div>
        </form>
      )}
    </section>
  );
}

// ---- 열쇠 만들기 + 백업 ----

function useBackupDownload() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return { url, set: (b: Blob) => setUrl(URL.createObjectURL(b)) };
}

/** 새 열쇠를 만들고(암호로 잠근 백업 파일 내려받기) 서버에 공개 주소와 소유 증명을 묶음. replace면 등록된 보유자의 새 열쇠 요청만 남김 */
function KeyMaker({ account, replace = false, onDone }: { account: Account; replace?: boolean; onDone?: () => void }) {
  const { client, setAccount, setSigner } = useAccount();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ signer: WalletPort; backup: Blob; bound: Account | null } | null>(null);
  const [kept, setKept] = useState(false);
  const dl = useBackupDownload();
  const link = useRef<HTMLAnchorElement | null>(null);

  const bind = async (m: { signer: WalletPort; backup: Blob }) => {
    try {
      const bound = await client.bindKey(account, m.signer, replace);
      setMade({ ...m, bound });
      setError(null);
    } catch (err) {
      setMade({ ...m, bound: null });
      setError(uiErrorText(err));
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (pw.length < MIN_PASSWORD) return setError(COPY.account.keyPasswordShort);
    if (pw !== pw2) return setError(COPY.account.keyPasswordMismatch);
    setBusy(true);
    setError(null);
    let m: { signer: WalletPort; backup: Blob };
    try {
      m = await createBrowserKey(pw, account.id);
    } catch {
      setError(COPY.account.keyFailed);
      setBusy(false);
      return;
    }
    dl.set(m.backup);
    await bind(m);
    setBusy(false);
    // 만들자마자 백업 파일을 내려받게 함(다시 받기 단추도 있음)
    setTimeout(() => link.current?.click(), 0);
  };

  const phantom = async () => {
    setError(null);
    try {
      const w = await connectOwnWallet();
      const bound = await client.bindKey(account, w);
      setAccount(bound);
      setSigner(w);
    } catch (err) {
      setError(err instanceof ApiError ? uiErrorText(err) : COPY.account.keyPhantomFailed);
    }
  };

  const retry = async () => { if (made) { setBusy(true); await bind(made); setBusy(false); } };
  const proceed = () => {
    if (!made?.bound) return;
    if (replace) { onDone?.(); return; }
    setAccount(made.bound);
    setSigner(made.signer);
  };

  if (made) {
    return (
      <section className="account-page" aria-labelledby="key-backup-title" data-testid="key-backup">
        <header className="account-head">
          <h1 id="key-backup-title" className="page-title">{COPY.account.keyBackupTitle}</h1>
          <p className="account-lead">{COPY.account.keyBackupLead}</p>
        </header>
        <a ref={link} href={dl.url ?? undefined} download={backupFileName(made.signer.address)} className={buttonClass('line', 'md', true)} data-testid="key-backup-download">
          {COPY.account.keyBackupAgain}
        </a>
        {error && <p className="error-line" role="alert" data-testid="key-error">{COPY.account.keyBindRetry} {error}</p>}
        {!made.bound ? (
          <Button block data-testid="key-bind-retry" disabled={busy} onClick={() => { void retry(); }}>{COPY.account.keyBindRetryButton}</Button>
        ) : (
          <>
            <label className="check-line">
              <input data-testid="key-backup-kept" type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
              <span>{COPY.account.keyBackupKept}</span>
            </label>
            <Button block data-testid="key-continue" disabled={!kept} onClick={proceed}>{COPY.account.keyContinue}</Button>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="account-page" aria-labelledby="key-title" data-testid="key-step">
      <header className="account-head">
        <h1 id="key-title" className="page-title">{replace ? COPY.account.keylessNew : COPY.account.keyTitle}</h1>
        <p className="account-lead">{COPY.account.keyLead}</p>
      </header>
      <form className="account-form" onSubmit={create} noValidate>
        <label className="field">
          <span className="field-label">{COPY.account.keyPassword}</span>
          <input data-testid="key-password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <span className="field-hint">{COPY.account.keyPasswordHint}</span>
        </label>
        <label className="field">
          <span className="field-label">{COPY.account.keyPasswordAgain}</span>
          <input data-testid="key-password-again" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </label>
        {error && <p className="error-line" role="alert" data-testid="key-error">{error}</p>}
        <Button type="submit" block data-testid="key-create" disabled={busy}>{busy ? COPY.account.keyCreating : COPY.account.keyCreate}</Button>
      </form>
      {!replace && account.role === 'holder' && (
        <div className="account-alt">
          <p className="field-hint">{COPY.account.keyPhantomHint}</p>
          <Button variant="line" data-testid="key-phantom" onClick={() => { void phantom(); }}>{COPY.account.keyHavePhantom}</Button>
        </div>
      )}
    </section>
  );
}

// ---- 열쇠 없는 기기 ----

function Keyless({ account }: { account: Account }) {
  const { setSigner } = useAccount();
  const [file, setFile] = useState<File | null>(null);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState(false);
  const [requested, setRequested] = useState(false);
  const holderLocked = account.role === 'holder' && account.kyc === 'approved';

  const importIt = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !file) return;
    setBusy(true);
    setError(null);
    try {
      setSigner(await importBackup(file, pw, account.id, account.signer ?? undefined));
    } catch (err) {
      setError(err instanceof BackupPasswordError ? COPY.account.keylessWrongPassword
        : err instanceof BackupFormatError ? COPY.account.keylessWrongFile
        : err instanceof BackupAccountError ? COPY.account.keylessWrongAccount : COPY.account.keyFailed);
      setBusy(false);
    }
  };

  const phantom = async () => {
    setError(null);
    try {
      const w = await connectOwnWallet();
      if (w.address !== account.signer) return setError(COPY.account.keylessWrongAccount);
      setSigner(w);
    } catch {
      setError(COPY.account.keyPhantomFailed);
    }
  };

  if (newKey) {
    return <KeyMaker account={account} replace onDone={() => { setNewKey(false); setRequested(true); }} />;
  }

  return (
    <section className="account-page" aria-labelledby="keyless-title" data-testid="keyless">
      <header className="account-head">
        <h1 id="keyless-title" className="page-title">{COPY.account.keylessTitle}</h1>
        <p className="account-lead">{COPY.account.keylessLead}</p>
      </header>
      {requested && <p className="notice-box" role="status" data-testid="keyless-requested">{COPY.account.keylessRequested}</p>}
      <form className="account-form" onSubmit={importIt} noValidate>
        <DropZone
          testId="keyless-file"
          title={file ? <span data-user-text="">{file.name}</span> : COPY.account.keylessFile}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          size="sm"
        />
        <label className="field">
          <span className="field-label">{COPY.account.keylessPassword}</span>
          <input data-testid="keyless-password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {error && <p className="error-line" role="alert" data-testid="keyless-error">{error}</p>}
        <Button type="submit" block data-testid="keyless-import" disabled={busy || !file || pw === ''}>{COPY.account.keylessImport}</Button>
      </form>
      {account.role === 'holder' && (
        <Button variant="line" data-testid="keyless-phantom" onClick={() => { void phantom(); }}>{COPY.account.keyHavePhantom}</Button>
      )}
      <div className="account-alt">
        <p className="field-hint">{holderLocked ? COPY.account.keylessNewHolder : COPY.account.keylessNewFirm}</p>
        <Button variant="line" data-testid="keyless-new" onClick={() => setNewKey(true)}>{COPY.account.keylessNew}</Button>
      </div>
    </section>
  );
}

// ---- 검토 중 / 승인됨 ----

function StatusMark({ state, text, testId }: { state: 'pending' | 'approved'; text: string; testId: string }) {
  return (
    <span className="status-mark kyc-state" data-state={state} data-testid={testId}>
      <span className="status-cell" aria-hidden="true" />
      {text}
    </span>
  );
}

function Pending() {
  const { refresh } = useAccount();
  const [busy, setBusy] = useState(false);
  return (
    <section className="account-page" aria-labelledby="pending-title" data-testid="kyc-pending-page">
      <header className="account-head">
        <h1 id="pending-title" className="page-title">{COPY.account.pendingTitle}</h1>
        <StatusMark state="pending" text={COPY.account.pendingStatus} testId="kyc-pending" />
        <p className="account-lead">{COPY.account.pendingLead}</p>
      </header>
      <p className="mock-note" role="note">{COPY.account.kycMock}</p>
      <Button variant="line" data-testid="kyc-refresh" disabled={busy} onClick={() => { setBusy(true); void refresh().finally(() => setBusy(false)); }}>
        {COPY.account.pendingRefresh}
      </Button>
    </section>
  );
}

function Approved({ account }: { account: Account }) {
  return (
    <section className="account-page" aria-labelledby="approved-title" data-testid="kyc-approved-page">
      <header className="account-head">
        <h1 id="approved-title" className="page-title">{COPY.account.approvedTitle}</h1>
        <StatusMark state="approved" text={COPY.account.approvedStatus} testId="kyc-approved" />
        <p className="account-lead">{account.role === 'firm' ? COPY.account.approvedFirm : COPY.account.approvedHolder}</p>
      </header>
      <Link href="/" className={buttonClass('primary', 'md', true)} data-testid="kyc-go-browse">{COPY.account.goBrowse}</Link>
    </section>
  );
}
