import { CROSSPOINT_SLEEP_METHOD, isOverlayMode, NICKEL_SCREENSAVER_METHOD } from '../catalog/install.ts';
import { useI18n } from '../i18n/index.ts';
import { Icon } from './Icon.tsx';
import { Rich } from './InstallGuide.tsx';
import type { ImageItem, OutputMode } from './state.ts';

export interface Progress {
  done: number;
  total: number;
}

interface Props {
  selected: ImageItem | undefined;
  fileName: string | null;
  summary: string | null;
  readyCount: number;
  progress: Progress | null;
  message: string | null;
  /** Offer an EPUB with the image as its cover (install methods that only show book covers). */
  epub: boolean;
  outputMode: OutputMode;
  availableModes: Array<Exclude<OutputMode, 'standard'>>;
  waitingForPreview: boolean;
  onMode: (mode: OutputMode) => void;
  onInstall: (() => void) | undefined;
  onOne: () => void;
  onEpub: () => void;
  onAll: () => void;
  reviewOpen: boolean;
  onReview?: () => void;
  onCancel: () => void;
}

export function DownloadPanel({
  selected, fileName, summary, readyCount, progress, message, epub, outputMode, availableModes, waitingForPreview,
  onMode, onInstall, onOne, onEpub, onAll, reviewOpen, onReview, onCancel,
}: Props) {
  const { t } = useI18n();
  const overlay = isOverlayMode(outputMode);
  const sleep = outputMode === CROSSPOINT_SLEEP_METHOD;
  const busy = progress !== null;
  const nickel = outputMode === NICKEL_SCREENSAVER_METHOD;
  const modeHint = nickel ? 'nickel.required' : !summary && (overlay ? 'overlay.backgroundHint' : sleep ? 'sleep.modeHint' : null);
  return (
    <section class="panel download-panel" aria-labelledby="download-title" data-ready={readyCount > 0 ? 'true' : undefined}>
      <h2 id="download-title">{t('settings.title')}</h2>
      {availableModes.length > 0 && (
        <div class="field">
          <label class="sr-only" for="output-mode">{t('overlay.mode')}</label>
          <select
            id="output-mode"
            data-testid="output-mode"
            aria-describedby={modeHint ? 'output-mode-hint' : undefined}
            value={outputMode}
            onChange={(e) => {
              const { value } = e.currentTarget;
              onMode(availableModes.find((mode) => mode === value) ?? 'standard');
            }}
          >
            <option value="standard">{t('overlay.standard')}</option>
            {availableModes.map((mode) => <option key={mode} value={mode}>{t(`method.${mode}`)}</option>)}
          </select>
          {modeHint && <p id="output-mode-hint" class="hint">{t(modeHint)}</p>}
        </div>
      )}
      {summary && (
        <p class="small muted" data-testid="output-summary">
          {summary}
        </p>
      )}
      {fileName && (
        <p class="small file-name-preview">
          <Rich k="download.name" params={{ name: fileName }} code={['name']} />
        </p>
      )}
      {epub && (
        <div class="download-epub">
          <button
            type="button"
            class="button primary"
            disabled={busy || selected?.status !== 'ready'}
            onClick={onEpub}
            aria-describedby="download-epub-hint"
            data-testid="download-epub"
          >
            <Icon name="download" />
            {t('download.epub')}
          </button>
          <p id="download-epub-hint" class="hint">
            {t('download.epubHint')}
          </p>
        </div>
      )}
      <div class="download-buttons">
        {onReview && (
          <button type="button" class="button" id="preview-batch" aria-expanded={reviewOpen} onClick={onReview}>
            <Icon name="grid" />
            {t('sleep.review')}
          </button>
        )}
        <button type="button" class={epub ? 'button' : 'button primary'} disabled={busy || waitingForPreview || selected?.status !== 'ready'} onClick={onOne} data-testid="download-one">
          <Icon name="download" />
          {t(overlay ? 'overlay.download' : sleep ? 'sleep.download' : 'download.one')}
        </button>
        {readyCount > (sleep || nickel ? 1 : 0) && (
          <button type="button" class="button" disabled={busy} onClick={onAll} data-testid="download-all">
            <Icon name="download" />
            {overlay ? t('overlay.downloadZip') : sleep ? t('sleep.downloadZip') : readyCount > 1 ? t('download.all', { count: readyCount }) : t('download.allOne')}
          </button>
        )}
      </div>
      {onInstall && (
        <button type="button" class="link-button" aria-haspopup="dialog" data-testid="open-install" onClick={(event) => {
          event.currentTarget.focus();
          onInstall();
        }}>
          {t('install.title')}
        </button>
      )}
      {progress && (
        <div class="progress" role="status">
          <progress max={progress.total} value={progress.done} />
          <span class="small">{t('download.progress', { done: progress.done, total: progress.total })}</span>
          <button type="button" class="button ghost small" onClick={onCancel} data-testid="download-cancel">
            {t('download.cancel')}
          </button>
        </div>
      )}
      {message && (
        <p class="small muted" role="status" data-testid="download-message">
          {message}
        </p>
      )}
    </section>
  );
}
