'use client';
// SCR-02 "원본을 전달함으로 받기"의 열쇠 단계(4번 SCR-02·05 끝, 7-1번 14.3절 첫 줄, P4-16).
// - 이 브라우저(IndexedDB)에 그 지갑의 열쇠가 있으면 다시 씀(사본을 다시 받지 않음). 없으면 "열쇠 사본 내려받기"를 눌러야 보낼 수 있음.
//   누르면 ① 만들고 ② 사본을 내려받게 하고 ③ 꺼낼 수 없게 보관(ensureStoredEncKey). 서명(④)은 보낼 때 부르는 쪽이 함.
// - 사본이 없으면 파일을 열 수 없다는 안내를 내려받기 단추와 함께 보임. 개인키는 화면 상태에 두지 않음(보관 결과만 앎).
// - D Task 4: 연락 시트의 스위치 아래에 놓임. 원본 받기의 설명(optionHint)은 스위치 글이 맡고, 여기는 열쇠 단계만
// - 이미 있는 열쇠를 바꾸지 않음(만드는 것은 없을 때뿐).
import { useEffect, useState } from 'react';
import type { Address } from '@solana/kit';
import { indexedDbKeyStore } from '@ppr/crypto';
import { COPY } from '../lib/copy';
import { ensureStoredEncKey } from '../lib/handoff';
import { saveFile } from '../lib/upload';
import { Button } from './ui/Button';

type KeyState = 'checking' | 'have' | 'none' | 'working' | 'downloaded' | 'unavailable';

export function EncKeyStep({ wallet, onReady }: { wallet: Address; onReady(ready: boolean): void }) {
  const [state, setState] = useState<KeyState>('checking');

  useEffect(() => {
    let alive = true;
    indexedDbKeyStore().get(wallet).then(
      (k) => { if (alive) setState(k ? 'have' : 'none'); },
      () => { if (alive) setState('unavailable'); },
    );
    return () => { alive = false; };
  }, [wallet]);

  const ready = state === 'have' || state === 'downloaded';
  useEffect(() => { onReady(ready); }, [ready, onReady]);

  const download = async () => {
    if (state !== 'none') return;
    setState('working');
    try {
      const { created } = await ensureStoredEncKey(wallet, indexedDbKeyStore(), async (b) => { saveFile(b.bytes, b.fileName, 'application/octet-stream'); });
      setState(created ? 'downloaded' : 'have');
    } catch {
      setState('unavailable');
    }
  };

  return (
    <div className="enc-key-step" data-testid="enc-key-step" data-state={state}>
      {state === 'checking' && <p className="muted-line" role="status">{COPY.handoff.keyChecking}</p>}
      {state === 'have' && <p className="muted-line" data-testid="enc-key-reuse">{COPY.handoff.keyReuse}</p>}
      {(state === 'none' || state === 'working' || state === 'downloaded') && (
        <div className="enc-key-backup">
          <p className="notice-box enc-key-note" data-testid="enc-key-note">{COPY.handoff.keyNote}</p>
          <Button variant="line" size="sm" data-testid="enc-key-download" disabled={state !== 'none'} onClick={() => { void download(); }}>
            {COPY.handoff.keyDownload}
          </Button>
          <p className="bundle-state" data-state={state === 'downloaded' ? 'done' : 'pending'} role="status">
            <span className="status-cell" aria-hidden="true" />
            {state === 'downloaded' ? COPY.handoff.keyDownloaded : COPY.handoff.keyNeedDownload}
          </p>
        </div>
      )}
      {state === 'unavailable' && <p className="error-line" role="alert">{COPY.handoff.keyUnavailable}</p>}
    </div>
  );
}
