'use client';
// 대조 확인서(VFY-03, 7-1번 15.4절, P4-13). 2판 M2: 받은 꾸러미와 공개 대조가 같이 씀(문서 모델: 항목 → 문서, 결과 셋).
// - 따로 주소를 두지 않음. 문서 맨 끝(body 바로 아래)에 그리고, 화면에서는 보이지 않다가 인쇄할 때만 이 영역만 보임(styles/screens/verify.css @media print).
// - 페이지의 모의 띠는 인쇄에 나오지 않으므로 확인서 안에 모의 표시 줄을 둠(PF4-5).
// - 대조한 시각은 둘: 기록 저장소 시각(체인 Clock, 대조할 때 읽은 것)과 확인서를 만든 이 컴퓨터의 시각(localNow, 부르는 쪽이 단추를 누를 때 넘김).
//   이 컴퓨터의 시각은 적기만 하고 어떤 계산에도 쓰지 않음(P4-13: 화면에서 기기 시계를 읽는 곳은 이것뿐).
// - 인쇄물은 복사 단추가 없으므로 주소와 지문을 줄이지 않고 전체를 적음(D-127).
// - 맨 아래 문장은 7-1번 15.4절 그대로. 서버로 보내는 것은 없음.
import { useCallback, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { COPY } from '../lib/copy';
import { explorerUrl, formatKst } from '../lib/format';
import { VERIFY_RESULTS, type VerifyResult } from '../lib/bundle-verify';

/** 결과 셋의 확인서 글(일치·다름·공개 장부에 없음) */
const RESULT_TEXT: Record<VerifyResult, string> = { match: COPY.verify.match, mismatch: COPY.verify.mismatch, notOnChain: COPY.verify.notOnChain };
export const verifyResultText = (r: VerifyResult): string => RESULT_TEXT[r];

/** 확인서 한 줄. record가 없으면(공개 장부에 없음) 빈 칸 */
export type CertificateRow = {
  key: string; record: string | null; doc: string; period: string; createdAt: number | null;
  fileName: string | null; computedHash: string | null; result: VerifyResult;
};

/**
 * "대조 확인서 뽑기" 단추가 쓰는 것: 누르면 그 순간의 이 컴퓨터 시각(초)을 정해 확인서를 그린 뒤 바로 인쇄 창을 엶.
 * localNow가 null이면 확인서를 그리지 않음. 결과가 바뀌면 clear로 지움(지난 결과의 확인서가 남지 않게)
 */
export function useCertificatePrint(): { localNow: number | null; print: () => void; clear: () => void } {
  const [localNow, setLocalNow] = useState<number | null>(null);
  const print = useCallback(() => {
    flushSync(() => setLocalNow(Math.floor(Date.now() / 1000)));
    window.print();
  }, []);
  const clear = useCallback(() => setLocalNow(null), []);
  return { localNow, print, clear };
}

export function Certificate({ asset, rows, totals, chainNow, localNow, cluster, rpcUrl }: {
  /** 자산이 하나면 그 주소(공개 장부 링크를 적음). 여러 자산이면 null */
  asset: string | null;
  rows: CertificateRow[];
  totals?: Record<VerifyResult, number>;
  chainNow: { now: number; slot: number } | null;
  localNow: number;
  cluster: 'devnet' | 'localnet';
  rpcUrl: string;
}) {
  // 단추를 누른 뒤에만 그려지므로(브라우저 안) document가 있음. 그 자리에서 바로 붙여야 이어 부르는 window.print()에 나옴
  const host = typeof document === 'undefined' ? null : document.body;
  const explorer = asset ? explorerUrl('address', asset, cluster, rpcUrl) : null;
  const kst = COPY.common.kst;

  const doc = (
    <article className="certificate" data-testid="certificate" data-asset={asset ?? ''} aria-labelledby="certificate-title">
      <p className="certificate-mock" data-testid="certificate-mock">{COPY.certificate.mock}</p>
      <h1 id="certificate-title">{COPY.certificate.title}</h1>
      <dl className="certificate-fields">
        {asset && (
          <div>
            <dt>{COPY.certificate.asset}</dt>
            <dd className="certificate-mono">{asset}</dd>
          </div>
        )}
        <div>
          <dt>{COPY.certificate.checkedAt}</dt>
          <dd>
            <span className="certificate-time" data-testid="certificate-chain-time">
              {`${COPY.certificate.chainTime}: ${chainNow ? `${formatKst(chainNow.now)} ${kst}` : COPY.certificate.unknownTime}`}
            </span>
            <span className="certificate-time" data-testid="certificate-local-time">
              {`${COPY.certificate.localTime}: ${formatKst(localNow)} ${kst}`}
            </span>
            <span className="certificate-note">{COPY.certificate.localTimeNote}</span>
          </dd>
        </div>
        {explorer && (
          <div>
            <dt>{COPY.certificate.explorer}</dt>
            <dd className="certificate-mono" data-testid="certificate-explorer">{explorer}</dd>
          </div>
        )}
      </dl>
      <table className="certificate-table">
        <thead>
          <tr>
            <th scope="col">{COPY.certificate.colRecord}</th>
            <th scope="col">{COPY.certificate.colDoc}</th>
            <th scope="col">{COPY.certificate.colPeriod}</th>
            <th scope="col">{`${COPY.certificate.colCreatedAt} ${kst}`}</th>
            <th scope="col">{COPY.certificate.colFile}</th>
            <th scope="col">{COPY.certificate.colHash}</th>
            <th scope="col">{COPY.certificate.colResult}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key} data-testid="certificate-row" data-record={r.record ?? ''}
              data-created-at={r.createdAt ?? ''} data-file-name={r.fileName ?? ''} data-hash={r.computedHash ?? ''} data-result={r.result}
            >
              <td className="certificate-mono">{r.record ?? COPY.certificate.none}</td>
              <td>{r.doc}</td>
              <td>{r.period}</td>
              <td>{r.createdAt === null ? COPY.certificate.none : formatKst(r.createdAt)}</td>
              <td>{r.fileName ?? COPY.certificate.none}</td>
              <td className="certificate-mono">{r.computedHash ?? COPY.certificate.none}</td>
              <td className="certificate-result">{verifyResultText(r.result)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {totals && (
        <dl className="certificate-totals" data-testid="certificate-totals">
          <dt>{COPY.certificate.totals}</dt>
          {VERIFY_RESULTS.map((k) => (
            <dd key={k} data-result={k}>{`${verifyResultText(k)} ${totals[k]}`}</dd>
          ))}
        </dl>
      )}
      <p className="certificate-footer" data-testid="certificate-footer">{COPY.certificate.footer}</p>
    </article>
  );
  return host ? createPortal(doc, host) : null;
}
