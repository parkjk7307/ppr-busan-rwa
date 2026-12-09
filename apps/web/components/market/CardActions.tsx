'use client';
// 카드·상세·비교의 저장하기·비교 단추(캔버스 .savebtn·.cmpbtn). 승인된 증권사만 그림(부르는 쪽이 card.actions로 정함).
// - 저장하기는 서버(lib/sourcing.ts, 2판 S3)에 저장·해제하고, 저장됨 표시는 서버 값(lib/saved-store.ts). 실패하면 그 오류의 글을 onNote로 알림
// - 비교는 이 탭의 비교함(lib/compare-tray.ts). 3곳이 차 있으면 onFull
// - 둘러보기 표의 줄(D-LIVE-23): icon이면 책갈피만(이름은 aria-label). 저장되면 책갈피가 한 번 튀고, category를 주면 종류 표시가 저장한 자산 칸으로 날아감
import { useEffect, useRef, useState } from 'react';
import Bookmark from '@neaticons/react/sharp-stroke/bookmark';
import BookmarkSolid from '@neaticons/react/sharp-solid/bookmark';
import Plus from '@neaticons/react/sharp-stroke/plus';
import Check from '@neaticons/react/sharp-stroke/check';
import { COPY, t } from '../../lib/copy';
import { toggleTray, useTray } from '../../lib/compare-tray';
import { loadSaved, setSaved, useIsSaved } from '../../lib/saved-store';
import { uiErrorText } from '../../lib/errors';
import { useAccount } from '../AccountProvider';
import { useSourcing } from '../useSourcing';
import { categoryLine } from '../../lib/category-line';
import { EASE, MOTION, flyBadge, play } from '../../lib/motion';

export function SaveButton({ asset, name, onNote, big = false, icon = false, category }: {
  asset: string; name: string; onNote(text: string): void; big?: boolean; icon?: boolean; category?: number;
}) {
  const btn = useRef<HTMLButtonElement | null>(null);
  const api = useSourcing();
  const { account } = useAccount();
  const saved = useIsSaved(asset);
  const [busy, setBusy] = useState(false);
  const accountId = account?.id ?? null;
  useEffect(() => { if (accountId) void loadSaved(api, accountId); }, [api, accountId]);
  const click = async () => {
    setBusy(true);
    try {
      if (saved) await api.unsave(asset);
      else await api.save(asset);
      setSaved(asset, !saved);
      play(btn.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.28)' }, { transform: 'scale(1)' }], { duration: MOTION.savePop, easing: EASE });
      if (!saved && category !== undefined) {
        const line = categoryLine(category);
        flyBadge(btn.current, line.glyph, `var(${line.token})`);
        onNote(t(COPY.market.browse.savedNote, { name }));
      }
    } catch (e) {
      onNote(uiErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      ref={btn}
      type="button"
      className={icon ? 'bw-save' : `mk-save${big ? ' mk-btn-big' : ''}`}
      aria-pressed={saved}
      aria-label={t(COPY.market.saveAria, { name })}
      data-testid="save-button"
      disabled={busy}
      onClick={click}
    >
      {saved ? <BookmarkSolid size={icon ? 18 : 15} aria-hidden="true" /> : <Bookmark size={icon ? 18 : 15} aria-hidden="true" />}
      <span className={icon ? 'visually-hidden' : undefined}>{saved ? COPY.market.saved : COPY.market.save}</span>
    </button>
  );
}

export function CompareButton({ asset, name, onFull, big = false }: { asset: string; name: string; onFull(): void; big?: boolean }) {
  const tray = useTray();
  const on = tray.includes(asset);
  return (
    <button
      type="button"
      className={`mk-cmp${big ? ' mk-btn-big' : ''}`}
      aria-pressed={on}
      aria-label={t(on ? COPY.market.compareRemoveAria : COPY.market.compareAddAria, { name })}
      data-testid="compare-button"
      onClick={() => { if (toggleTray(asset) === 'full') onFull(); }}
    >
      {on ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
      <span>{on ? COPY.market.comparing : COPY.market.compare}</span>
    </button>
  );
}
