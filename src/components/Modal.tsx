'use client';

import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';

interface ModalProps {
  id?: string;
  labelledBy?: string;
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
}

export function Modal({
  id,
  labelledBy,
  open,
  onClose,
  label,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeFromBackdrop = useEffectEvent(() => onClose());

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    dialog.showModal();
    const outside = (event: PointerEvent) => {
      const bounds = dialog.getBoundingClientRect();
      return (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      );
    };
    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) closeFromBackdrop();
    };
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
    }
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
      dialog.close();
    };
  }, [open]);

  return (
    <dialog
      id={id}
      ref={dialogRef}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      {...{ closedby: 'any' }}
      onClose={(event) => {
        // StrictMode can close and reopen the dialog before its close event arrives.
        if (!event.currentTarget.open) onClose();
      }}
      className="app-modal fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-xs sm:inset-0 sm:m-auto sm:rounded-3xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
    >
      {children}
    </dialog>
  );
}
