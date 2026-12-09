'use client';
// 이메일 로그인(ADR-0005, 설계서 6.1): 회사 이메일 → 6자리 코드 → 들어감. 메일 보내기는 모의라
// 시연·시험 모드에서는 서버가 코드를 돌려주고, 화면이 "모의: 실제 서비스에서는 메일로 보내요"와 함께 보임.
// - 운영자 이메일에는 서버가 모의 코드를 주지 않음(최종 검토 Minor 1). 시연의 운영자는 "관리 열쇠 지갑으로 들어가기":
//   지갑 로그인(RelayClient.login의 지갑 표) → POST /api/login/admin-wallet(서버가 체인 설정의 관리 열쇠인지 봄) → 운영자 세션
// - 데모용 간단 로그인(live-demo 브랜치에만, D-LIVE-8): NEXT_PUBLIC_DEMO_LOGIN=1이면 위에 "증권사로 둘러보기"·"고객사로 둘러보기"(lib/demo-login.ts)
// - 와이어플로우 "증권사 1 로그인"(D-LIVE-26): 왼쪽 밤색 칸(서비스 이름, 종류별 노선 꾸밈 그림, 한 줄 소개) + 오른쪽 로그인 칸. 위쪽 틀은 이 화면에서 숨김(styles/screens/line-theme.css)
// 이름표: login-browse-anon(데모 모드: 로그인 없이 둘러보기, D-LIVE-25), login-demo-firm, login-demo-holder, login-email, login-send, login-code, login-verify, login-mock-code, login-resend, login-change-email, login-error, login-admin-wallet
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { COPY, t } from '../../lib/copy';
import { uiErrorText } from '../../lib/errors';
import { useAccount } from '../../components/AccountProvider';
import { useWallet } from '../../components/WalletProvider';
import { testWalletFromWindow } from '../../lib/test-wallet';
import { LoginCancelledError } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { WEB_CONFIG } from '../../lib/config';
import { demoLandingPath, demoSignIn, ensureDemoFirmKey, ensureDemoHolderKey, type DemoWho } from '../../lib/demo-login';
import { markChoseAnon } from '../../lib/first-screen';
import { lineStyle } from '../../lib/category-line';
import { categoryLabel } from '../../lib/market-view';
import { LineBadge } from '../../components/market/LineMark';
import { LoginMap } from '../../components/LoginMap';
import { EASE, MOTION, play } from '../../lib/motion';

/** 왼쪽 칸의 꾸밈 그림(와이어플로우 "증권사 1 로그인"): 자산 종류 번호와 열두 달의 채운 역(1)·빈 역(0). 실제 자산의 기록이 아님 */
const HERO_LINES: [number, string][] = [
  [6, '111111111110'], [2, '001111111111'], [4, '111111111111'], [1, '110010111001'], [7, '000010000001'],
];
import { importBackup, loadBrowserKey } from '../../lib/browser-key';

export default function LoginPage() {
  const { client, setAccount, setSigner } = useAccount();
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

  const demo = async (who: DemoWho) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const account = await demoSignIn(client, who);
      setAccount(account);
      // 고객사: 이 기기에 열쇠가 없으면 공개 백업을 저절로 불러옴(D-LIVE-16). 실패하면 기존처럼 직접 불러오기
      const key = await ensureDemoHolderKey(account, {
        load: loadBrowserKey,
        fetchBackup: async (href) => { const r = await fetch(href); if (!r.ok) throw new Error(String(r.status)); return r.blob(); },
        importBackup,
      });
      if (key) setSigner(key);
      // 증권사: 이 기기에 공용 증권사 열쇠를 둬 "원본도 받을래요"를 켤 수 있게 함(D-LIVE-41). 실패해도 둘러보기는 그대로
      const firm = await ensureDemoFirmKey(account, {
        load: loadBrowserKey,
        fetchBackup: async (href) => { const r = await fetch(href); if (!r.ok) throw new Error(String(r.status)); return r.blob(); },
        importBackup,
        bind: (acc, k) => client.bindKey(acc, k),
      });
      if (firm) { setAccount(firm.account); setSigner(firm.key); }
      router.push(demoLandingPath(account));
    } catch {
      setError(COPY.account.demoFailed);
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

  // 들어올 때 한 번(D-LIVE-33): 왼쪽 글과 노선이 차례로 떠오르고, 오른쪽 로그인 칸이 떠오름. 줄이기 설정이면 걸지 않음(play가 건너뜀)
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const rise = (target: Element | null, delay: number) => play(target, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.heroIn, delay, easing: EASE, fill: 'backwards' });
    rise(el.querySelector('.login-brand'), 0);
    el.querySelectorAll('.login-lines li').forEach((li, i) => {
      const at = 120 + i * MOTION.heroLineStep;
      rise(li, at);
      play(li.querySelector('.bw-track'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: MOTION.lineDraw, delay: at, easing: EASE, fill: 'backwards' });
      li.querySelectorAll('.bw-st').forEach((st, k) => {
        play(st, [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], { duration: MOTION.stationFill, delay: at + MOTION.stationLead + k * MOTION.stationStep, easing: EASE, fill: 'backwards' });
      });
    });
    rise(el.querySelector('.login-hero-text'), 320);
    rise(el.querySelector('.login-main'), 200);
  }, []);

  return (
    <div className="login-split" ref={root}>
      <aside className="login-hero">
        <p className="login-brand">
          <span>{COPY.market.brand}</span>
          <span className="topbar-brand-mock">{COPY.common.mockPrefix}</span>
        </p>
        {/* 꾸밈 그림: 자산 종류마다 노선 색 하나, 올린 달은 역(실제 자산의 기록이 아님, 화면 아래 모의 띠) */}
        <ul className="login-lines" aria-hidden="true">
          {HERO_LINES.map(([category, months]) => (
            <li key={category} style={lineStyle(category)}>
              <LineBadge category={category} />
              <span>{categoryLabel(category)}</span>
              <span className="bw-line">
                <i className="bw-track" />
                {[...months].map((x, k) => <i key={k} className="bw-st" data-on={x === '1' ? 'true' : 'false'} />)}
              </span>
            </li>
          ))}
        </ul>
        <div className="login-hero-text">
          <p className="login-hero-title">{COPY.account.loginHeroTitle}</p>
          <p className="login-hero-lead">{COPY.account.loginHeroLead}</p>
        </div>
      </aside>
      <div className="login-stage">
      <LoginMap />
      <section className="account-page login-main" aria-labelledby="login-title">
        <header className="account-head">
          <h1 id="login-title" className="page-title">{COPY.account.loginTitle}</h1>
          <p className="account-lead">{COPY.account.loginLead}</p>
        </header>
        {!sentTo ? (
          <form className="account-form" onSubmit={send} noValidate>
            <label className="field">
              <span className="field-label visually-hidden">{COPY.account.emailLabel}</span>
              <input data-testid="login-email" type="email" inputMode="email" autoComplete="email" placeholder={COPY.account.emailPlaceholder} value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            {error && <p className="error-line" role="alert" data-testid="login-error">{error}</p>}
            <Button type="submit" block data-testid="login-send" disabled={busy || email.trim() === ''}>
              {busy ? COPY.account.sending : COPY.account.sendCode}
            </Button>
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
        {WEB_CONFIG.demoLogin && !sentTo && (
          <div className="account-form account-demo" data-testid="login-demo">
            <p className="login-or"><span>{t(COPY.account.demoDivider, { title: COPY.account.demoTitle, note: COPY.account.demoNote })}</span></p>
            <div className="login-demo-row">
              <Button block variant="line" className="login-demo-main" data-testid="login-demo-firm" disabled={busy} onClick={() => { void demo('firm'); }}>{COPY.account.demoFirm}</Button>
              <Button block variant="line" data-testid="login-demo-holder" disabled={busy} onClick={() => { void demo('holder'); }}>{COPY.account.demoHolder}</Button>
            </div>
            <p className="field-hint">{COPY.account.demoShared}</p>
            <Link href="/" className="account-anon" data-testid="login-browse-anon" onClick={() => markChoseAnon()}>{COPY.account.browseAnon}</Link>
          </div>
        )}
        {!sentTo && (
          <div className="account-alt">
            <p className="field-hint">{COPY.account.loginAdminWalletHint}</p>
            <Button variant="quiet" size="sm" data-testid="login-admin-wallet" disabled={busy || connecting} onClick={() => { void adminWallet(); }}>
              {COPY.account.loginAdminWallet}
            </Button>
          </div>
        )}
      </section>
      </div>
    </div>
  );
}
