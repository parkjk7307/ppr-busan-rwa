'use client';
// 이메일 로그인(ADR-0005, 설계서 6.1): 회사 이메일 → 6자리 코드 → 들어감. 메일 보내기는 모의라
// 시연·시험 모드에서는 서버가 코드를 돌려주고, 화면이 "모의: 실제 서비스에서는 메일로 보내요"와 함께 보임.
// - 운영자 이메일에는 서버가 모의 코드를 주지 않음(최종 검토 Minor 1). 시연의 운영자는 "관리 열쇠 지갑으로 들어가기":
//   지갑 로그인(RelayClient.login의 지갑 표) → POST /api/login/admin-wallet(서버가 체인 설정의 관리 열쇠인지 봄) → 운영자 세션
// 이름표: login-email, login-send, login-code, login-verify, login-mock-code, login-resend, login-change-email, login-error, login-admin-wallet
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { COPY, t } from '../../lib/copy';
import { uiErrorText } from '../../lib/errors';
import { useAccount } from '../../components/AccountProvider';
import { useWallet } from '../../components/WalletProvider';
import { testWalletFromWindow } from '../../lib/test-wallet';
import { LoginCancelledError } from '../../lib/api';
import { Button } from '../../components/ui/Button';

export default function LoginPage() {
  const { client, setAccount } = useAccount();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [mockCode, setMockCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await client.requestCode(email.trim());
      setSentTo(email.trim());
      setMockCode(r.mockCode ?? null);
      setCode('');
    } catch (err) {
      setError(uiErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  // 운영자: 관리 열쇠 지갑으로 들어가기. 지갑이 없으면 먼저 연결(연결되면 다시 누름)
  const { wallet, relay, connect, connecting } = useWallet();
  const adminWallet = async () => {
    if (busy) return;
    if (!wallet) { await connect(testWalletFromWindow() ? 'test' : 'phantom'); return; }
    setBusy(true);
    setError(null);
    try {
      const account = await client.adminWalletLogin(await relay.login());
      setAccount(account);
      router.push('/admin/kyc');
    } catch (err) {
      setError(err instanceof LoginCancelledError ? uiErrorText(err) : COPY.account.loginAdminWalletFailed);
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !sentTo) return;
    setBusy(true);
    setError(null);
    try {
      const account = await client.verify(sentTo, code.trim());
      setAccount(account);
      router.push(account.role === 'operator' ? '/admin/kyc' : '/kyc');
    } catch (err) {
      setError(uiErrorText(err));
      setBusy(false);
    }
  };

  return (
    <section className="account-page" aria-labelledby="login-title">
      <header className="account-head">
        <h1 id="login-title" className="page-title">{COPY.account.loginTitle}</h1>
        <p className="account-lead">{COPY.account.loginLead}</p>
      </header>
      {!sentTo ? (
        <form className="account-form" onSubmit={send} noValidate>
          <label className="field">
            <span className="field-label">{COPY.account.emailLabel}</span>
            <input data-testid="login-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error-line" role="alert" data-testid="login-error">{error}</p>}
          <Button type="submit" block data-testid="login-send" disabled={busy || email.trim() === ''}>
            {busy ? COPY.account.sending : COPY.account.sendCode}
          </Button>
          <div className="account-alt">
            <p className="field-hint">{COPY.account.loginAdminWalletHint}</p>
            <Button variant="quiet" size="sm" data-testid="login-admin-wallet" disabled={busy || connecting} onClick={() => { void adminWallet(); }}>
              {COPY.account.loginAdminWallet}
            </Button>
          </div>
        </form>
      ) : (
        <form className="account-form" onSubmit={verify} noValidate>
          <p className="account-sent">{t(COPY.account.codeSent, { email: sentTo })}</p>
          {mockCode !== null && (
            <div className="mock-code" data-testid="login-mock-code" role="note">
              <span className="mock-code-note">{COPY.account.mockCodeNote}</span>
              <span className="mock-code-value num">{t(COPY.account.mockCodeValue, { code: mockCode })}</span>
            </div>
          )}
          <label className="field">
            <span className="field-label">{COPY.account.codeLabel}</span>
            <input data-testid="login-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="code-input" />
          </label>
          {error && <p className="error-line" role="alert" data-testid="login-error">{error}</p>}
          <Button type="submit" block data-testid="login-verify" disabled={busy || code.length !== 6}>{COPY.account.verifyButton}</Button>
          <div className="account-links">
            <Button variant="quiet" size="sm" data-testid="login-resend" disabled={busy} onClick={() => { void send(); }}>{COPY.account.resend}</Button>
            <Button variant="quiet" size="sm" data-testid="login-change-email" onClick={() => { setSentTo(null); setMockCode(null); setError(null); }}>{COPY.account.changeEmail}</Button>
          </div>
        </form>
      )}
    </section>
  );
}
