'use client';
// 주소·지문·처리 번호 표시(4번 탭 3.4절, D 단계 Task 1 시안의 .short·.copy-chip·.ext): 앞 4자 … 뒤 4자 + 복사 칩 + 공개 장부 단추(30×30).
// 칩을 누르면 전체 값을 복사하고 칩 위에 "복사했어요"가 1400ms 덮임. e2e가 보는 .addr[data-value]와 explorer-link는 그대로
import { useEffect, useRef, useState } from 'react';
import CopyIcon from '@neaticons/react/sharp-stroke/copy';
import ExternalLink from '@neaticons/react/sharp-stroke/external-link';
import { COPY } from '../lib/copy';
import { explorerUrl, shortAddr } from '../lib/format';
import { WEB_CONFIG } from '../lib/config';

const COPIED_MS = 1_400;

export function Addr({ value, kind = 'address', cluster = WEB_CONFIG.addresses.cluster, link = true, showText = true }: {
  value: string;
  kind?: 'address' | 'tx';
  cluster?: 'localnet' | 'devnet';
  /** 공개 장부 단추를 둘지(지문처럼 공개 장부에 없는 값은 false) */
  link?: boolean;
  /** 줄인 글자를 보일지(false면 칩만. 글자를 따로 링크로 보일 때) */
  showText?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      // 복사를 막은 브라우저: 전체 값은 title로 볼 수 있음
    }
  };

  return (
    <span className="addr" data-value={value}>
      {showText && <span className="addr-short" title={value}>{shortAddr(value)}</span>}
      <button type="button" className="addr-copy" data-copied={copied ? 'true' : undefined} onClick={copy} title={value}>
        <CopyIcon size={14} aria-hidden="true" />
        <span className="addr-copy-label">{COPY.ui.copy}</span>
        <span className="addr-done" aria-hidden="true">{COPY.ui.copied}</span>
      </button>
      {link && (
        <a
          className="addr-link"
          data-testid="explorer-link"
          href={explorerUrl(kind, value, cluster, WEB_CONFIG.rpcUrl)}
          target="_blank"
          rel="noopener noreferrer"
          title={COPY.common.openExplorer}
        >
          <ExternalLink size={14} aria-hidden="true" />
          <span className="visually-hidden">{COPY.common.openExplorer}</span>
        </a>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">{copied ? COPY.ui.copied : ''}</span>
    </span>
  );
}
