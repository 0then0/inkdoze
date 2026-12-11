import type { ComponentChildren } from 'preact';
import { useId, useLayoutEffect, useRef } from 'preact/hooks';
import { useI18n } from '../i18n/index.ts';
import { Icon } from './Icon.tsx';

interface Props {
  title: string;
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  children: ComponentChildren;
}

export function ToolDialog({ title, open, busy, onClose, children }: Props) {
  const { t } = useI18n();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.showModal();
    heading.current?.focus();
    return () => {
      panel.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  return (
    <dialog ref={dialog} class="tool-dialog" aria-labelledby={titleId} onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <header class="tool-dialog-head">
        <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
        <button type="button" class="icon-button" aria-label={t('app.close')} disabled={busy} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div class="tool-dialog-body">{children}</div>
    </dialog>
  );
}
