'use client';
// 고객사(보유자) 화면의 틀(2판 M1, 캔버스 Upload의 왼쪽 메뉴 + 본문). 내 자산·문서 올리기·올린 문서·받은 연락 요청(2판 M2)이 함께 씀.
// - 들어오는 조건: 이메일 계정 로그인 → 승인된 보유자 → 이 기기에 계정의 서명 열쇠(브라우저 열쇠, 또는 같은 주소의 Phantom) → 체인에 등록된 열쇠(IssuerV2).
//   하나라도 아니면 그 안내만 보임. 화면을 잠그지 않음(메뉴는 늘 열림).
// - 서명 열쇠는 withTestSignHook으로 감쌈(시험용 지갑 조건에서만 e2e가 서명 취소를 흉내 냄. 아니면 그대로)
// - 이름표: holder-nav, holder-gate(data-reason = login | pending | role | key | registered), holder-phantom
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { COPY } from '../../lib/copy';
import { WEB_CONFIG } from '../../lib/config';
import { readIssuerV2, webRpc } from '../../lib/chain';
import type { WalletPort } from '../../lib/wallet';
import { connectOwnWallet, withTestSignHook } from '../../lib/test-wallet';
import type { Account } from '../../lib/session';
import { useAccount } from '../AccountProvider';
import { Button, buttonClass } from '../ui/Button';

export type HolderCtx = { account: Account; signer: WalletPort };
type Current = 'assets' | 'upload' | 'uploads' | 'requests';

const NAV: { key: Current; href: string; label: string }[] = [
  { key: 'assets', href: '/holder/assets', label: COPY.holder.navAssets },
  { key: 'upload', href: '/holder/upload', label: COPY.holder.navUpload },
  { key: 'uploads', href: '/holder/uploads', label: COPY.holder.navUploads },
  // 2판 M2: 받은 연락 요청(이메일 계정 + 이 기기의 서명 열쇠, D-M2-5)
  { key: 'requests', href: '/holder/requests', label: COPY.holder.navRequests },
];

export function HolderShell({ current, children }: { current: Current; children: (ctx: HolderCtx) => ReactNode }) {
  return (
    <div className="hv-page">
      <nav aria-label={COPY.holder.navLabel} className="hv-side" data-testid="holder-nav">
        {NAV.map((n) => (
          <Link key={n.key} href={n.href} aria-current={n.key === current ? 'page' : undefined} data-testid={`holder-nav-${n.key}`}>{n.label}</Link>
        ))}
        <p className="hv-side-note">{COPY.holder.feeNote}</p>
      </nav>
      <div className="hv-main">
        <Gate title={NAV.find((n) => n.key === current)!.label}>{children}</Gate>
      </div>
    </div>
  );
}

/** 들어오기 전 안내. 화면의 제목(h1)은 그 메뉴 이름(안내만 보여도 화면마다 제목 하나, 2판 M3) */
function Notice({ reason, title, children }: { reason: string; title: string; children: ReactNode }) {
  return (
    <section className="hv-panel hv-gate" data-testid="holder-gate" data-reason={reason} aria-labelledby="hv-gate-h">
      <h1 id="hv-gate-h" className="hv-title">{title}</h1>
      {children}
    </section>
  );
}

function Gate({ title, children }: { title: string; children: (ctx: HolderCtx) => ReactNode }) {
  const { ready, account, signer, setSigner } = useAccount();
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [phantomError, setPhantomError] = useState(false);
  const hooked = useMemo(() => (signer ? withTestSignHook(signer) : null), [signer]);

  useEffect(() => {
    let live = true;
    setRegistered(null);
    if (!signer) return;
    readIssuerV2(webRpc(), WEB_CONFIG.addresses, signer.address).then(
      (r) => { if (live) setRegistered(!!r && r.revokedAt === 0n); },
      () => { if (live) setRegistered(false); },
    );
    return () => { live = false; };
  }, [signer]);

  if (!ready) return <p className="muted-line" role="status">{COPY.common.loading}</p>;
  if (!account) {
    return (
      <Notice reason="login" title={title}>
        <p>{COPY.holder.loginFirst}</p>
        <Link href="/login" className={buttonClass('primary')}>{COPY.holder.loginLink}</Link>
      </Notice>
    );
  }
  // 가입 검토 중인 고객사(Review Focus 5): 올리기 화면 대신 검토가 끝나면 올릴 수 있다는 안내(중계 서버도 NOT_REGISTERED)
  if (account.role === 'holder' && account.kyc === 'pending') return <Notice reason="pending" title={title}><p>{COPY.holder.pendingReview}</p></Notice>;
  if (account.role !== 'holder' || account.kyc !== 'approved') return <Notice reason="role" title={title}><p>{COPY.holder.holderOnly}</p></Notice>;
  if (!account.signer || !hooked) {
    const phantom = async () => {
      setPhantomError(false);
      try {
        const w = await connectOwnWallet();
        if (w.address !== account.signer) throw new Error('wallet mismatch');
        setSigner(w);
      } catch {
        setPhantomError(true);
      }
    };
    return (
      <Notice reason="key" title={title}>
        <p>{COPY.holder.noKey}</p>
        <div className="hv-actions">
          <Link href="/kyc" className={buttonClass('primary')}>{COPY.holder.goKyc}</Link>
          {account.signer && <Button variant="line" data-testid="holder-phantom" onClick={() => { void phantom(); }}>{COPY.account.keyHavePhantom}</Button>}
        </div>
        {phantomError && <p className="error-line" role="alert">{COPY.account.keyPhantomFailed}</p>}
      </Notice>
    );
  }
  if (registered === null) return <p className="muted-line" role="status">{COPY.common.loading}</p>;
  if (!registered) return <Notice reason="registered" title={title}><p>{COPY.holder.notRegistered}</p></Notice>;
  return <>{children({ account, signer: hooked })}</>;
}
