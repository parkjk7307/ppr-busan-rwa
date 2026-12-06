'use client';
// 시트(D 단계 Task 2, 계획 DR-01·DR-02). 덮개(scrim)·포커스 가두기 없는 패널: 뒤 화면을 계속 쓸 수 있음(화면을 잠그지 않음, CLAUDE.md).
// - 폰: 아래에서 올라오는 시트(높이 최대 88%, 안에서 밀림, 아래 여백 = 모의 띠 높이). 데스크톱(760px 이상): 오른쪽에 붙는 패널(폭 420px)
// - <section role="dialog" aria-modal="false" data-sheet={name} data-open="true">, 제목 h2, 닫기 단추. 닫혀 있으면 아무것도 그리지 않음(DR-02)
// - Esc·닫기 단추로 닫힘. 열면 첫 입력(없으면 제목)으로, 닫으면 연 단추(useSheet의 openerProps.ref)로 초점
// - 열림 240ms --ease-drawer(styles/ui.css). 줄이기 설정이면 흐리기만
// - 한 번에 하나(D 최종 검토 M-1): 시트가 열리면 이미 열린 다른 시트를 닫음(그 시트의 onClose). 같은 자리에 겹치지 않음.
//   바뀌어 닫힌 시트의 연 단추는 초점을 가져가지 않음(anotherSheetOpen) — 초점은 새 시트에 있고, 새 시트를 닫으면 그 연 단추로
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import Close from '@neaticons/react/sharp-stroke/close';
import { COPY } from '../../lib/copy';

/** 지금 열린 시트(화면 전체에 하나). 새 시트가 열리면 이 시트를 닫음 */
let active: { id: string; close(): void } | null = null;

/** 다른 시트가 열려 있는가(시트를 바꿔 닫을 때 연 단추로 초점을 돌려주지 않기 위함) */
export function anotherSheetOpen(): boolean {
  return typeof document !== 'undefined' && !!document.querySelector('[data-sheet][data-open="true"]');
}

/** 시트 하나의 열림 상태와 연 단추에 붙일 것. 닫으면 연 단추로 초점을 돌려줌(다른 시트로 바뀌어 닫혔으면 돌려주지 않음) */
export function useSheet(name: string): {
  open: boolean;
  show(): void;
  hide(): void;
  openerProps: { 'data-sheet-open': string; 'aria-expanded': boolean; onClick(): void; ref: RefObject<HTMLButtonElement | null> };
} {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (wasOpen.current && !open && !anotherSheetOpen()) ref.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  return { open, show, hide, openerProps: { 'data-sheet-open': name, 'aria-expanded': open, onClick: show, ref } };
}

const FIRST_INPUT = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';

export function Sheet({ name, open, onClose, title, children }: {
  name: string;
  open: boolean;
  onClose(): void;
  /** 제목 글. 사용자 글(보유자 이름 등)을 data-user-text로 감싸 넣을 수 있게 요소도 받음(D Task 9) */
  title: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const root = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  // 한 번에 하나: 열리면 앞서 열린 다른 시트를 닫고 자기가 지금 시트가 됨. 닫히거나 사라지면 내려놓음
  useLayoutEffect(() => {
    if (!open) return;
    const me = { id: titleId, close: () => closeRef.current() };
    const prev = active;
    active = me;
    if (prev && prev.id !== titleId) prev.close();
    return () => {
      if (active === me) active = null;
    };
  }, [open, titleId]);

  // 열린 그 순간에만 초점을 옮김(다시 그릴 때마다 옮기지 않음)
  useLayoutEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>(FIRST_INPUT);
    (first ?? titleRef.current)?.focus({ preventScroll: true });
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  return (
    <section ref={root} className="sheet" role="dialog" aria-modal="false" aria-labelledby={titleId} data-sheet={name} data-open="true" onKeyDown={onKeyDown}>
      <div className="sheet-head">
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="sheet-title">{title}</h2>
        <button type="button" className="icon-btn sheet-close" aria-label={COPY.ui.close} onClick={onClose}>
          <Close size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  );
}
