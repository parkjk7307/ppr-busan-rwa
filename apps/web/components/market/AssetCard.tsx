'use client';
// 둘러보기의 자산 카드(캔버스 Main·Phone의 article.card). 사실만: 기록번호(자산 주소 앞 4자…뒤 4자), 종류, 회사·지역·기록한 날,
// 이름(상세로 가는 링크, 카드 전체로 늘림), 문서 올린 기록(최근 올림·이번 달 건수, 달 칸, 몇 달 올렸는지·모두 몇 건), 필수 문서 N개 중 M개, 올린 필수 문서 셋.
// - 승인된 증권사: 저장하기·비교. 보유자의 자기 자산: "내 자산" 표시와 "올리러 가기". 그 밖은 보기만.
// - 이름표 asset-row(7-3번 4절, data-asset = 자산 주소)
import Link from 'next/link';
import Briefcase from '@neaticons/react/sharp-stroke/briefcase';
import FileText from '@neaticons/react/sharp-stroke/file-text';
import CheckCircle from '@neaticons/react/sharp-stroke/check-circle';
import Folder from '@neaticons/react/sharp-stroke/folder';
import { COPY, t } from '../../lib/copy';
import { badgeText, cardHint, categoryLabel, daysText, docLabel, stripLabel, type MarketCard } from '../../lib/market-view';
import { MonthBars } from './MonthBars';
import { CompareButton, SaveButton } from './CardActions';

const TAGS = 3;

export function AssetCard({ card, onNote, onFull }: { card: MarketCard; onNote(text: string): void; onFull(): void }) {
  const href = `/asset/${card.asset}`;
  const tags = card.uploadedRequired.slice(0, TAGS);
  const more = card.uploadedRequired.length - tags.length;
  const can = (a: 'save' | 'compare') => card.actions.includes(a);
  return (
    <article className="mk-card" data-testid="asset-row" data-asset={card.asset} data-mine={card.mine ? 'true' : undefined}>
      <div className="mk-card-top">
        <div className="mk-card-top-row">
          <span className="mk-pill" title={card.asset}><i aria-hidden="true" /><span className="mk-mono">{t(COPY.market.code, { code: card.short })}</span></span>
          <span className="mk-card-icon" aria-hidden="true"><Folder size={18} /></span>
        </div>
        <div className="mk-card-top-row mk-wrap">
          <span className="mk-cat">{categoryLabel(card.category)}</span>
          <span className="mk-card-acts">
            {card.mine && <span className="mk-mine" data-testid="mine-mark">{COPY.market.mine}</span>}
            {card.mine && <Link className="mk-go-upload" href="/holder/upload">{COPY.market.goUpload}</Link>}
            {can('save') && <SaveButton asset={card.asset} name={card.name} onNote={onNote} />}
            {can('compare') && <CompareButton asset={card.asset} name={card.name} onFull={onFull} />}
          </span>
        </div>
      </div>
      <div className="mk-card-body">
        <div className="mk-card-meta">
          <span className="mk-company">
            <Briefcase size={14} aria-hidden="true" />
            <span data-user-text="">{card.holderName ?? COPY.market.holderUnknown}</span>
          </span>
          <span className="num mk-sub">
            <span data-user-text="">{card.region}</span> · {daysText(card.days)}
          </span>
        </div>
        <h3 className="mk-card-name">
          <Link href={href} className="mk-card-link" data-user-text="">{card.name}</Link>
        </h3>
        <div className="mk-uploads">
          <div className="mk-uploads-head">
            <span className="mk-uploads-title"><FileText size={13} aria-hidden="true" />{COPY.market.uploadsTitle}</span>
            <span className="num mk-uploads-badge">{badgeText(card)}</span>
          </div>
          <MonthBars strip={card.strip} label={stripLabel(card.strip)} />
          <p className="num mk-uploads-hint">{cardHint(card)}</p>
        </div>
        <p className="num mk-req">{t(COPY.market.reqLine, { total: card.reqTotal, done: card.reqDone })}</p>
        {tags.length > 0 && (
          <ul className="mk-tags">
            {tags.map((d) => <li key={d} className="mk-tag"><CheckCircle size={12} aria-hidden="true" />{docLabel(d)}</li>)}
            {more > 0 && <li className="mk-tag">{t(COPY.market.more, { count: more })}</li>}
          </ul>
        )}
      </div>
    </article>
  );
}
