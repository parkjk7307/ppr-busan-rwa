'use client';
// 위쪽 틀의 종(캔버스 Main·Sourcing, 2판 S3): 승인된 증권사에게만. 앱 안 알림(새 문서를 올렸어요)과 "모두 읽음으로".
// - 안 읽은 수는 숫자와 글(aria-label)로, 안 읽은 줄은 "새 알림" 글자와 채운 점(읽은 줄은 테두리 점)으로 나타냄(색만 쓰지 않음)
// - 알림은 이 서비스 안에서만(이메일 없음) 안내. 이름표: bell-button, bell-count, bell-panel, notification-item, bell-read-all
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Bell from '@neaticons/react/sharp-stroke/notification';
import { COPY } from '../lib/copy';
import { fetchMarket } from '../lib/assets';
import { toCard, type MarketCard } from '../lib/market-view';
import { bellAria, notificationViews, unreadCount, type NotificationItem } from '../lib/sourcing-view';
import { useAccount } from './AccountProvider';
import { useSourcing } from './useSourcing';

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
    api.notifications().then((r) => setItems(r.items), () => {});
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
        <Bell size={20} aria-hidden="true" />
        {unread > 0 && <span className="bell-count num" data-testid="bell-count" aria-hidden="true">{unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label={COPY.sourcing.bellLabel} data-testid="bell-panel">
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
                  <span className={n.isNew ? 'bell-dot bell-dot-new' : 'bell-dot'} aria-hidden="true" />
                  <span className="bell-text">
                    <span><Link href={`/asset/${encodeURIComponent(n.asset)}`} onClick={() => setOpen(false)} data-user-text=""><strong>{n.who}</strong></Link>: {n.what}</span>
                    <span className="bell-time num">{n.time}{n.newText}</span>
                  </span>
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
