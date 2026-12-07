'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { IconButton } from '@/components/ui/icon-button';
import { cn } from '@/lib/utils/cn';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  /**
   * What takes focus when the dialog opens — e.g. a required field the user must fill. Without
   * it, the browser focuses the first focusable element (the Close button).
   */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Modal built on native <dialog> — the browser provides focus containment,
 * Esc-to-close and inert background; we restore focus on close. Its text is always left-aligned:
 * a dialog opened from a right-aligned cell (the phone cards' values) would otherwise inherit it.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
  initialFocusRef,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    initialFocusRef?.current?.focus();
    return () => {
      // Close first: the page behind a modal dialog is inert and can't take focus.
      if (dialog.open) dialog.close();
      previouslyFocused?.focus();
    };
  }, [open, initialFocusRef]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        'm-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border bg-surface p-0 text-left text-fg shadow-lg open:animate-fade-in',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-4 px-5 pt-5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          {description ? (
            <div id={descriptionId} className="mt-1 text-sm text-fg-muted">
              {description}
            </div>
          ) : null}
        </div>
        <IconButton
          label="Close"
          icon={<X aria-hidden />}
          onClick={onClose}
          className="-mt-1 -mr-2"
        />
      </div>
      {children ? <div className="px-5 pt-4">{children}</div> : null}
      {footer ? (
        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-end">
          {footer}
        </div>
      ) : (
        <div className="pb-5" />
      )}
    </dialog>
  );
}
