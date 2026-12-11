import { useState } from 'preact/hooks';
import { useI18n } from '../i18n/index.ts';
import type { TextKey } from '../i18n/keys.ts';
import { LIMITS } from '../io/limits.ts';
import { deleteDraft, loadDraft, saveDraft, type BatchDraft } from './draft.ts';
import type { Workspace } from './state.ts';
import { ToolDialog } from './ToolDialog.tsx';

interface Props {
  open: boolean;
  workspace: Workspace;
  onRestore: (draft: BatchDraft) => Promise<boolean>;
  onClose: () => void;
}

export function DraftDialog({ open, workspace, onRestore, onClose }: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<TextKey | null>(null);
  const failed = feedback && !['draft.saved', 'draft.restored', 'draft.deleted', 'draft.empty'].includes(feedback);

  const act = async (action: 'save' | 'restore' | 'delete') => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (action === 'save') {
        const result = await saveDraft(workspace, () => window.confirm(t('draft.replaceSaved')));
        if (result !== 'replace') setFeedback(result);
      } else if (action === 'restore') {
        const draft = await loadDraft();
        if (typeof draft === 'string') setFeedback(draft);
        else if (!workspace.images.length || window.confirm(t('draft.replaceOpen'))) {
          setFeedback(await onRestore(draft) ? 'draft.restored' : 'draft.invalid');
        }
      } else {
        setFeedback(await deleteDraft());
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolDialog title={t('draft.title')} open={open} busy={busy} onClose={() => {
      setFeedback(null);
      onClose();
    }}>
      <div class="draft-actions">
        <button type="button" class="button small" disabled={busy || !workspace.images.length} onClick={() => void act('save')}>{t('draft.save')}</button>
        <button type="button" class="button small" disabled={busy} onClick={() => void act('restore')}>{t('draft.restore')}</button>
        <button type="button" class="button small" disabled={busy} onClick={() => void act('delete')}>{t('draft.delete')}</button>
      </div>
      {busy && <p class="hint" role="status">{t('draft.busy')}</p>}
      {feedback && <p class={`hint${failed ? ' warn-text' : ''}`} role={failed ? 'alert' : 'status'}>
        {t(feedback, { max: LIMITS.maxDraftBytes / 1048576 })}
      </p>}
    </ToolDialog>
  );
}
