'use client';
// 비교함 띠(캔버스 Main 아래, Phone 아래 띠). 담은 곳이 있을 때만 모의 띠 바로 위에 붙음. 담은 차례 그대로, 칩마다 빼기.
// "한눈에 비교하기" → /compare. 3곳이 차 있는데 더 담으려 하면 안내 한 줄(full)
// 처음 담을 때 띠가 아래에서 올라옴(D-LIVE-23). 담긴 채로 화면을 열면 움직이지 않음, 줄이기 설정이면 바로 보임
import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import Close from '@neaticons/react/sharp-stroke/close';
import { COPY, t } from '../../lib/copy';
import { TRAY_MAX, clearTray, removeFromTray, useTray } from '../../lib/compare-tray';
import { EASE, MOTION, play } from '../../lib/motion';

export type TrayInfo = { short: string; holderName: string | null; name: string };

export function CompareTray({ info, full, onDismissFull }: { info: Map<string, TrayInfo>; full: boolean; onDismissFull(): void }) {
  const tray = useTray();
  const bar = useRef<HTMLDivElement | null>(null);
  const was = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (was.current === 0 && tray.length > 0) {
      play(bar.current, [{ transform: 'translateY(120%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: MOTION.trayIn, easing: EASE });
    }
    was.current = tray.length;
  }, [tray.length]);
  if (tray.length === 0) return null;
  return (
    <div className="mk-tray-wrap">
      <div ref={bar} className="mk-tray" role="region" aria-label={COPY.market.trayLabel} data-testid="compare-tray">
        <div className="mk-tray-items">
          <span className="num mk-tray-count">{t(COPY.market.trayCount, { count: tray.length })}</span>
          {tray.map((a) => {
            const x = info.get(a);
            return (
              <span key={a} className="mk-tray-chip">
                <span className="mk-mono mk-tray-code">{x?.short ?? a.slice(0, 4)}</span>
                <span className="mk-tray-name" data-user-text="">{x?.holderName ?? x?.name ?? ''}</span>
                <button type="button" aria-label={t(COPY.market.compareRemoveAria, { name: x?.name ?? a })} onClick={() => { removeFromTray(a); onDismissFull(); }}>
                  <Close size={14} aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
        <div className="mk-tray-acts">
          <button type="button" className="mk-tray-clear" onClick={() => { clearTray(); onDismissFull(); }}>{COPY.market.trayClear}</button>
          <Link href="/compare" className="mk-tray-go" data-testid="compare-go">{COPY.market.trayGo}</Link>
        </div>
        {full && tray.length >= TRAY_MAX && <p role="status" className="mk-tray-full">{COPY.market.trayFull}</p>}
      </div>
    </div>
  );
}
