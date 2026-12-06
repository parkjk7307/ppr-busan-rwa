'use client';
// 열쇠 사본 들여오기(P4 Task 9 HandoffReceive에서 옮김, 2판 M2 받은 꾸러미가 씀). 이미 열쇠가 있으면 바꾼다는 안내와 확인을 먼저 받음.
// 사본 바이트는 들여온 뒤 0으로 지움. 개인키는 화면 상태에 두지 않음.
// 이름표: enc-key-import, enc-key-replace-notice, enc-key-replace-confirm
import { useEffect, useState } from 'react';
import type { Address } from '@solana/kit';
import { KeyBackupError, importKeyBackup, indexedDbKeyStore } from '@ppr/crypto';
import { COPY } from '../lib/copy';
import { Button } from './ui/Button';
import { DropZone } from './ui/DropZone';

export function KeyImport({ wallet, onImported }: { wallet: Address; onImported(): void }) {
  const [existing, setExisting] = useState<boolean | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    indexedDbKeyStore().get(wallet).then((k) => { if (alive) setExisting(!!k); }, () => { if (alive) setExisting(false); });
    return () => { alive = false; };
  }, [wallet]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    let bytes: Uint8Array | null = null;
    try {
      bytes = new Uint8Array(await f.arrayBuffer());
      await importKeyBackup(bytes, wallet, indexedDbKeyStore());
    } catch (e) {
      setError(e instanceof KeyBackupError ? COPY.handoff.importBad : COPY.scr08.keyStoreUnavailable);
      return;
    } finally {
      bytes?.fill(0);
    }
    onImported();
  };

  if (existing === null) return null;
  const needConfirm = existing && !confirmed;
  return (
    <div className="handoff-body">
      {needConfirm && (
        <div className="handoff-ask" data-testid="enc-key-replace-notice">
          <p>{COPY.handoff.importReplaceNotice}</p>
          <div className="req-actions">
            <Button variant="line" size="sm" data-testid="enc-key-replace-confirm" onClick={() => setConfirmed(true)}>
              {COPY.handoff.importReplaceConfirm}
            </Button>
          </div>
        </div>
      )}
      <DropZone
        testId="enc-key-import" accept=".key,application/octet-stream" disabled={needConfirm} title={COPY.handoff.importLabel} sub={COPY.handoff.importSub}
        onChange={(e) => {
          const input = e.currentTarget;
          void pick(input.files?.[0]).finally(() => { input.value = ''; });
        }}
      />
      {error && <p className="error-line" role="alert">{error}</p>}
    </div>
  );
}
