'use client';
// 위쪽 틀의 종(캔버스 Main·Sourcing, 2판 S3): 승인된 증권사에게만. 앱 안 알림(새 문서를 올렸어요)과 "모두 읽음으로".
// - 안 읽은 수는 숫자와 글(aria-label)로, 안 읽은 줄은 "새 알림" 글자와 채운 점(읽은 줄은 테두리 점)으로 나타냄(색만 쓰지 않음)
// - 새 알림이 오면(읽지 않은 수가 늘면) 빨강 수가 한 번 튀어나오고 종이 한 번 흔들림(D-LIVE-23). 첫 화면에서는 움직이지 않음, 줄이기 설정이면 수만 바뀜
// - 알림은 이 서비스 안에서만(이메일 없음) 안내. 이름표: bell-button, bell-count, bell-panel, notification-item, bell-read-all
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Bell from '@neaticons/react/sharp-stroke/notification';
import { LineBadge } from './market/LineMark';
import { COPY } from '../lib/copy';
import { fetchMarket } from '../lib/assets';
import { toCard, type MarketCard } from '../lib/market-view';
import { bellAria, notificationViews, unreadCount, type NotificationItem } from '../lib/sourcing-view';
import { useAccount } from './AccountProvider';
import { useSourcing } from './useSourcing';
import { EASE, MOTION, play } from '../lib/motion';

/** 서버를 다시 읽는 간격(밀리초). 알림은 서버가 보유자의 올리기 뒤에 만들고, 화면이 이 간격으로 가져옴 */
const REFRESH_MS = 60_000;

export function BellMenu() {
  const { ready, account } = useAccount();
  const firm = ready && !!account && account.role === 'firm' && account.kyc === 'approved';
  return firm ? <Bell_ /> : null;
}

function Bell_() {
  const api = useSourcing();
  const { account } = useAccount();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [cards, setCards] = useState<MarketCard[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  const load = useCallback(() => {
    api.notifications().then((r) => {
      // 처음 읽어 온 수를 기준으로 삼음(그 뒤에 늘어날 때만 움직임)
      if (!loaded.current) { loaded.current = true; before.current = unreadCount(r.items); }
      setItems(r.items);
    }, () => {});
  }, [api]);
  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    let alive = true;
    fetchMarket().then((es) => { if (alive) setCards(es.map((e) => toCard(e.result, e.meta, account))); }, () => {});
    return () => { alive = false; };
  }, [account]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const unread = unreadCount(items);
  const count = useRef<HTMLSpanElement | null>(null);
  const icon = useRef<HTMLSpanElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // 앞서 본 읽지 않은 수. 처음 읽어 온 값에는 걸지 않음
  const before = useRef<number | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) return;
    const prev = before.current;
    before.current = unread;
    if (prev === null || unread <= prev) return;
    play(count.current, [{ transform: 'scale(0)' }, { transform: 'scale(1.3)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: MOTION.badgePop, easing: EASE });
    play(icon.current, [
      { transform: 'rotate(0)' }, { transform: 'rotate(16deg)' }, { transform: 'rotate(-13deg)' },
      { transform: 'rotate(8deg)' }, { transform: 'rotate(-4deg)' }, { transform: 'rotate(0)' },
    ], { duration: MOTION.bellWiggle, easing: 'ease-out' });
  }, [unread]);
  useEffect(() => {
    if (open) play(panel.current, [{ opacity: 0, transform: 'scale(.95) translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.menuIn, easing: EASE });
  }, [open]);
  const views = useMemo(() => notificationViews(items, cards), [items, cards]);
  const readAll = () => { api.readAll().then(() => setItems((xs) => xs.map((x) => ({ ...x, read: true }))), () => {}); };

  return (
    <div className="bell" ref={box}>
      <button
        type="button"
        className="bell-btn"
        data-testid="bell-button"
        aria-label={bellAria(unread)}
        aria-expanded={open}
        onClick={() => { if (!open) load(); setOpen(!open); }}
      >
        <span ref={icon} className="bell-ic"><Bell size={20} aria-hidden="true" /></span>
        {unread > 0 && <span ref={count} className="bell-count num" data-testid="bell-count" aria-hidden="true">{unread}</span>}
      </button>
      {open && (
        <div ref={panel} className="bell-panel" role="dialog" aria-label={COPY.sourcing.bellLabel} data-testid="bell-panel">
          <div className="bell-head">
            <strong>{COPY.sourcing.bellLabel}</strong>
            <button type="button" className="bell-readall" data-testid="bell-read-all" onClick={readAll} disabled={unread === 0}>{COPY.sourcing.bellReadAll}</button>
          </div>
          {views.length === 0 ? (
            <p className="bell-empty">{COPY.sourcing.bellEmpty}</p>
          ) : (
            <ul className="bell-list">
              {views.map((n) => (
                <li key={n.key} className="bell-item" data-testid="notification-item" data-read={n.isNew ? 'false' : 'true'}>
                  {n.category !== null ? <LineBadge category={n.category} /> : <span className={n.isNew ? 'bell-dot bell-dot-new' : 'bell-dot'} aria-hidden="true" />}
                  <span className="bell-text">
                    <Link href={`/asset/${encodeURIComponent(n.asset)}`} onClick={() => setOpen(false)} data-user-text="" title={n.who}><strong>{n.name}</strong></Link>
                    <span className="bell-what">{n.what}</span>
                  </span>
                  <span className="bell-time num" title={n.time}>{n.shortTime}{n.newText}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="bell-note">{COPY.sourcing.bellNote}</p>
        </div>
      )}
    </div>
  );
}
