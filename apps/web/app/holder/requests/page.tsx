'use client';
// 받은 연락 요청(2판 M2, 옛 SCR-06을 이메일 계정 + 이 기기의 서명 열쇠로 옮김, 설계서 6.1절). 고객사 화면 틀(HolderShell)의 넷째 메뉴.
// - 증권사 계정이 내 자산으로 보낸 요청(API-07 holder, 계정 표): 요청한 회사 이름(서버 값), 자산, 받은 때, 메모, 상태(글자 + 칸 모양).
// - 기다리는 요청: 연락 방법 칸 + "수락하기" → 같은 카드 안의 안내와 "확인하고 수락하기"(겹치는 창 없음). "받지 않기"는 바로 보냄.
// - 수락했고 원본도 요청한 카드: 전달함에 올리기(HandoffUpload, 증권사 계정 서명 열쇠로 공개키 서명 검사 → 잠그기 → 올리기). 화면을 잠그지 않음.
// - 연락 방법은 개인정보라 주소·기록(log)·data-* 어디에도 넣지 않음.
// - 이름표: request-row(data-request-id, data-status), request-contact-input, request-approve, request-approve-confirm, request-reject, handoff-row
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { COPY, t } from '../../../lib/copy';
import { ApiError, type ContactRequestRow } from '../../../lib/api';
import { uiErrorText } from '../../../lib/errors';
import { contactTooLong, requesterKeyText, statusText } from '../../../lib/contact';
import { formatKst, shortAddr } from '../../../lib/format';
import { readChainNow, webRpc } from '../../../lib/chain';
import { handoffApi, type HandoffApi } from '../../../lib/handoff-api';
import { useAccount } from '../../../components/AccountProvider';
import { HolderShell } from '../../../components/holder/HolderShell';
import { HandoffStateMark } from '../../../components/HandoffStateMark';
import { HandoffUpload } from '../../../components/HandoffUpload';
import { Button } from '../../../components/ui/Button';

export default function HolderRequestsPage() {
  return (
    <HolderShell current="requests">
      {() => <Inbox />}
    </HolderShell>
  );
}

function Inbox() {
  const { client } = useAccount();
  const api = useMemo(() => handoffApi(client), [client]);
  const [rows, setRows] = useState<ContactRequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);

  const load = useCallback(async () => {
    readChainNow(webRpc()).then((c) => setNow(c.now), () => {});
    try {
      setRows(await api.list('holder'));
    } catch (e) {
      setError(uiErrorText(e));
      setRows((r) => r ?? []);
    }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="hv-panel requests-page" aria-labelledby="inbox-title" data-testid="holder-requests">
      <header className="requests-head">
        <h1 id="inbox-title" className="page-title">{COPY.inbox.title}</h1>
        <p className="requests-lead">{COPY.inbox.lead}</p>
      </header>
      {error && <p className="error-line" role="alert">{error}</p>}
      {!rows && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {rows && rows.length === 0 && !error && <p className="empty-state">{COPY.inbox.empty}</p>}
      {rows && rows.length > 0 && (
        <ul className="req-list">
          {rows.map((r) => <Card key={r.id} row={r} now={now} api={api} onDecided={load} onError={setError} />)}
        </ul>
      )}
    </section>
  );
}

function Card({ row, now, api, onDecided, onError }: {
  row: ContactRequestRow; now: number | null; api: HandoffApi; onDecided: () => Promise<void>; onError: (t: string | null) => void;
}) {
  const [contact, setContact] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const confirmButton = useRef<HTMLButtonElement | null>(null);
  const was = useRef(false);

  useEffect(() => {
    if (confirming && !was.current) confirmButton.current?.focus({ preventScroll: true });
    if (!confirming && was.current) input.current?.focus({ preventScroll: true });
    was.current = confirming;
  }, [confirming]);

  const decide = async (approve: boolean) => {
    if (busy) return;
    if (approve && contactTooLong(contact)) { onError(COPY.errors.TOO_LONG); return; }
    setBusy(true);
    onError(null);
    try {
      await api.decide(row.id, approve, approve ? contact : undefined);
      setContact('');
      was.current = false;
      setConfirming(false);
      await onDecided();
    } catch (e) {
      onError(uiErrorText(e));
      if (e instanceof ApiError && (e.code === 'ALREADY_DECIDED' || e.code === 'NOT_FOUND')) await onDecided();
    } finally {
      setBusy(false);
    }
  };

  const pending = row.status === 'pending';
  const approved = row.status === 'approved';
  return (
    <li className="req-card" data-testid="request-row" data-request-id={row.id} data-status={row.status}>
      <div className="req-head">
        <h2 className="req-title">
          <span className="req-title-text" data-user-text="">
            {row.requesterCompany ? t(COPY.inbox.from, { company: row.requesterCompany }) : COPY.inbox.fromUnknown}
          </span>
        </h2>
        <span className="req-status" data-state={row.status}>
          <span className="status-cell" aria-hidden="true" />
          {statusText(row, 'holder')}
        </span>
      </div>
      <dl className="req-facts">
        <div>
          <dt>{COPY.inbox.asset}</dt>
          <dd><Link href={`/asset/${encodeURIComponent(row.asset)}`} className="mono-link" title={row.asset} data-testid="request-asset">{shortAddr(row.asset)}</Link></dd>
        </div>
        <div>
          <dt>{`${COPY.inbox.receivedAt} ${COPY.common.kst}`}</dt>
          <dd className="num">{formatKst(row.createdAt)}</dd>
        </div>
        {approved && (
          <div>
            <dt>{COPY.handoff.colState}</dt>
            <dd><HandoffStateMark handoff={row.handoff} now={now} /></dd>
          </div>
        )}
      </dl>
      {row.hasEncKey && <p className="req-hint">{COPY.inbox.wantsOriginal}</p>}
      {requesterKeyText(row) && (
        <div className="req-hint" data-testid="request-signer" data-signer={row.requesterSigner ?? ''}>
          <p>{COPY.inbox.requesterKey} <span className="hv-mono" title={row.requesterSigner ?? undefined}>{requesterKeyText(row)}</span></p>
          <p>{COPY.inbox.requesterKeyNote}</p>
        </div>
      )}
      {row.memo && (
        <div className="req-note">
          <p className="req-note-label">{COPY.scr06.colMemo}</p>
          <p className="req-note-text" data-testid="request-memo" data-user-text="">{row.memo}</p>
        </div>
      )}

      {pending && (
        <div className="req-answer">
          <label className="field">
            <span className="field-label">{COPY.scr06.contactLabel}</span>
            <textarea
              ref={input} data-testid="request-contact-input" rows={3} value={contact} readOnly={confirming}
              onChange={(e) => { setContact(e.target.value); setConfirming(false); }}
            />
          </label>
          <p className="req-hint">{COPY.scr06.contactExpiry}</p>
          {confirming ? (
            <div className="req-confirm" role="status" data-testid="request-approve-notice">
              <p className="req-confirm-text">{COPY.scr06.approveNotice}</p>
              <div className="req-actions">
                <Button ref={confirmButton} data-testid="request-approve-confirm" disabled={busy} onClick={() => { void decide(true); }}>
                  {COPY.scr06.approveConfirm}
                </Button>
                <Button variant="quiet" disabled={busy} onClick={() => setConfirming(false)}>{COPY.scr06.approveBack}</Button>
              </div>
            </div>
          ) : (
            <div className="req-actions">
              <Button data-testid="request-approve" disabled={busy || contact.trim().length === 0} onClick={() => setConfirming(true)}>
                {COPY.scr06.approve}
              </Button>
              <Button variant="line" data-testid="request-reject" disabled={busy} onClick={() => { void decide(false); }}>
                {COPY.scr06.reject}
              </Button>
            </div>
          )}
        </div>
      )}

      {approved && row.hasEncKey && (
        <div data-testid="handoff-row" data-request-id={row.id}>
          <HandoffUpload row={row} api={api} onUploaded={onDecided} />
        </div>
      )}
    </li>
  );
}
