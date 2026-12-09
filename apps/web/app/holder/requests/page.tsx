'use client';
// 받은 연락 요청(2판 M2, 옛 SCR-06을 이메일 계정 + 이 기기의 서명 열쇠로 옮김, 설계서 6.1절). 고객사 화면 틀(HolderShell)의 넷째 메뉴.
// - 증권사 계정이 내 자산으로 보낸 요청(API-07 holder, 계정 표): 요청한 회사 이름(서버 값), 자산, 받은 때, 메모, 상태(글자 + 칸 모양).
// - 기다리는 요청: 연락 방법 칸 + "수락하기" → 같은 카드 안의 안내와 "확인하고 수락하기"(겹치는 창 없음). "받지 않기"는 바로 보냄.
// - 수락했고 원본도 요청한 카드: 전달함에 올리기(HandoffUpload, 증권사 계정 서명 열쇠로 공개키 서명 검사 → 잠그기 → 올리기). 화면을 잠그지 않음.
// - 연락 방법은 개인정보라 주소·기록(log)·data-* 어디에도 넣지 않음.
// - 배치는 와이어플로우 "고객사 마"(D-LIVE-28): 머리는 칸 밖, 요청마다 넓은 칸 하나. 왼쪽에 누가·자산(이름)·받은 때·남긴 말·서명 열쇠,
//   오른쪽에 답하는 자리(연락 방법 → [받지 않기][수락하기]) 또는 원본 꾸러미 보내는 자리. 수락과 꾸러미 보내기는 실제 동작대로 두 걸음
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
import { HolderShell, type HolderCtx } from '../../../components/holder/HolderShell';
import { loadHolderAssets } from '../../../lib/holder';
import { HandoffStateMark } from '../../../components/HandoffStateMark';
import { HandoffUpload } from '../../../components/HandoffUpload';
import { Button } from '../../../components/ui/Button';

export default function HolderRequestsPage() {
  return (
    <HolderShell current="requests">
      {(ctx) => <Inbox ctx={ctx} />}
    </HolderShell>
  );
}

function Inbox({ ctx }: { ctx: HolderCtx }) {
  const { client } = useAccount();
  const api = useMemo(() => handoffApi(client), [client]);
  const [rows, setRows] = useState<ContactRequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  // 자산 이름(와이어플로우 "고객사 마": 자산은 이름으로). 못 읽으면 기록번호 줄임으로 보임
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    loadHolderAssets(ctx.signer.address).then((a) => { if (live) setNames(new Map(a.map((x) => [x.result.asset as string, x.name]))); }, () => {});
    return () => { live = false; };
  }, [ctx.signer.address]);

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
    <section className="rq-page" aria-labelledby="inbox-title" data-testid="holder-requests">
      <div className="hv-head">
        <div>
          <h1 id="inbox-title">{COPY.inbox.title}</h1>
          <p className="hv-lead">{COPY.inbox.lead}</p>
        </div>
      </div>
      {error && <p className="error-line" role="alert">{error}</p>}
      {!rows && <p className="muted-line" role="status">{COPY.common.loading}</p>}
      {rows && rows.length === 0 && !error && <p className="hv-panel empty-state">{COPY.inbox.empty}</p>}
      {rows && rows.length > 0 && (
        <ul className="rq-list">
          {/* 답을 기다리는 요청이 먼저, 그다음 최근 것부터 */}
          {[...rows].sort((x, y) => (Number(x.status !== 'pending') - Number(y.status !== 'pending')) || (y.createdAt - x.createdAt))
            .map((r) => <Card key={r.id} row={r} now={now} api={api} name={names.get(r.asset) ?? null} onDecided={load} onError={setError} />)}
        </ul>
      )}
    </section>
  );
}

function Card({ row, now, api, name, onDecided, onError }: {
  row: ContactRequestRow; now: number | null; api: HandoffApi; name: string | null; onDecided: () => Promise<void>; onError: (t: string | null) => void;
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
    <li className="hv-panel rq-card" data-testid="request-row" data-request-id={row.id} data-status={row.status}>
      <div className="rq-main">
        <div className="req-head">
          <h2 className="req-title">
            <span className="req-title-text" data-user-text="">
              {row.requesterCompany ? t(COPY.inbox.from, { company: row.requesterCompany }) : COPY.inbox.fromUnknown}
            </span>
          </h2>
          {row.hasEncKey && <span className="up-chip">{COPY.inbox.wantsOriginal}</span>}
          <span className="req-status" data-state={row.status}>
            <span className="status-cell" aria-hidden="true" />
            {statusText(row, 'holder')}
          </span>
        </div>
        <dl className="up-rows">
          <div>
            <dt>{COPY.inbox.asset}</dt>
            <dd>
              <Link href={`/asset/${encodeURIComponent(row.asset)}`} className={name ? 'rq-asset' : 'mono-link'} title={row.asset} data-testid="request-asset">
                {name ? <span data-user-text="">{name}</span> : shortAddr(row.asset)}
              </Link>
            </dd>
          </div>
          <div>
            <dt>{`${COPY.inbox.receivedAt} ${COPY.common.kst}`}</dt>
            <dd className="num">{formatKst(row.createdAt)}</dd>
          </div>
          {row.memo && (
            <div>
              <dt>{COPY.scr06.colMemo}</dt>
              <dd data-testid="request-memo" data-user-text="">{row.memo}</dd>
            </div>
          )}
          {approved && (
            <div>
              <dt>{COPY.handoff.colState}</dt>
              <dd><HandoffStateMark handoff={row.handoff} now={now} /></dd>
            </div>
          )}
        </dl>
        {requesterKeyText(row) && (
          <div className="rq-key" data-testid="request-signer" data-signer={row.requesterSigner ?? ''}>
            <span className="hv-sub">{COPY.inbox.requesterKey}</span>
            <strong className="hv-mono" title={row.requesterSigner ?? undefined}>{requesterKeyText(row)}</strong>
            <span className="hv-sub">{COPY.inbox.requesterKeyNote}</span>
          </div>
        )}
      </div>

      <div className="rq-side">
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
                <div className="rq-acts">
                  <Button variant="line" disabled={busy} onClick={() => setConfirming(false)}>{COPY.scr06.approveBack}</Button>
                  <Button ref={confirmButton} data-testid="request-approve-confirm" disabled={busy} onClick={() => { void decide(true); }}>
                    {COPY.scr06.approveConfirm}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="rq-acts">
                <Button variant="line" data-testid="request-reject" disabled={busy} onClick={() => { void decide(false); }}>
                  {COPY.scr06.reject}
                </Button>
                <Button data-testid="request-approve" disabled={busy || contact.trim().length === 0} onClick={() => setConfirming(true)}>
                  {COPY.scr06.approve}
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
      </div>
    </li>
  );
}
