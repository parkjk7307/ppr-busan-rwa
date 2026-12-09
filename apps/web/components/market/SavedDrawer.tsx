'use client';
// 저장한 자산 날개 서랍(live-demo 브랜치에만, DECISIONS D-LIVE-19, 사용자 결정 2026-12-08: "위시 리스트는 다른 공간에, 오른쪽 날개 형식").
// - 승인된 증권사에게만. 모든 화면 오른쪽 가장자리의 단추(날개)로 여닫음. 기존 시트(components/ui/Sheet): 덮개 없음, 화면을 잠그지 않음
// - 목록은 기존 "저장하기" 모음(서버 GET /api/sourcing, lib/saved-store.ts) 그대로. 이름·종류는 둘러보기 자료(lib/assets.ts)를 열 때 한 번 읽음
// - 줄마다 자산 보기 링크와 저장하기 단추(눌러 빼기). 아래 "내 소싱에서 모두 보기"
// - 이름표: saved-drawer-tab, saved-drawer-row(data-asset)
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Bookmark from '@neaticons/react/sharp-stroke/bookmark';
import { COPY, t } from '../../lib/copy';
import { fetchMarket } from '../../lib/assets';
import { loadSaved, savedCards, useSavedSet } from '../../lib/saved-store';
import { categoryLabel, toCard, type MarketCard } from '../../lib/market-view';
import { useAccount } from '../AccountProvider';
import { useSourcing } from '../useSourcing';
import { Sheet, useSheet } from '../ui/Sheet';
import { SaveButton } from './CardActions';

const S = COPY.market.savedDrawer;

export function SavedDrawer() {
  const { account } = useAccount();
  const firm = !!account && account.role === 'firm' && account.kyc === 'approved';
  return firm ? <Drawer accountId={account!.id} /> : null;
}

function Drawer({ accountId }: { accountId: string }) {
  const api = useSourcing();
  const { account } = useAccount();
  const sheet = useSheet('saved-drawer');
  const set = useSavedSet();
  const [cards, setCards] = useState<MarketCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { void loadSaved(api, accountId); }, [api, accountId]);
  useEffect(() => {
    if (!sheet.open || cards) return;
    let alive = true;
    fetchMarket().then((e) => { if (alive) setCards(e.map((x) => toCard(x.result, x.meta, account))); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [sheet.open, cards, account]);
  const rows = useMemo(() => savedCards(cards ?? [], set), [cards, set]);
  return (
    <>
      <button type="button" className="sd-tab" data-testid="saved-drawer-tab" {...sheet.openerProps}>
        <Bookmark size={16} aria-hidden="true" />
        <span>{t(S.tab, { count: set?.size ?? 0 })}</span>
      </button>
      <Sheet name="saved-drawer" open={sheet.open} onClose={sheet.hide} title={S.title}>
        <div className="sd-body">
          <p className="mk-sub">{S.lead}</p>
          {note && <p className="mk-note" role="status">{note}</p>}
          {failed && <p className="error-line" role="alert">{S.failed}</p>}
          {!failed && !cards && <p className="muted-line" role="status">{S.loading}</p>}
          {cards && rows.length === 0 && <p className="mk-panel sd-empty">{S.empty}</p>}
          {rows.length > 0 && (
            <ul className="sd-list">
              {rows.map((c) => (
                <li key={c.asset} className="mk-panel sd-row" data-testid="saved-drawer-row" data-asset={c.asset}>
                  <span className="sd-meta mk-sub"><span className="mk-cat">{categoryLabel(c.category)}</span> <span data-user-text="">{c.region}</span></span>
                  <Link href={`/asset/${c.asset}`} className="sd-name" data-user-text="" onClick={sheet.hide}>{c.name}</Link>
                  <span className="sd-acts">
                    <Link href={`/asset/${c.asset}`} className="mk-line-btn" onClick={sheet.hide}>{S.open}</Link>
                    <SaveButton asset={c.asset} name={c.name} onNote={setNote} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link href="/sourcing" className="mk-line-btn sd-all" onClick={sheet.hide}>{S.all}</Link>
        </div>
      </Sheet>
    </>
  );
}
