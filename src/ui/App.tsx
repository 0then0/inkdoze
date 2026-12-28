import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { deviceMethods, getDevice } from '../catalog/index.ts';
import { CROSSPOINT_SLEEP_METHOD, isOverlayMode, NICKEL_SCREENSAVER_DIR, NICKEL_SCREENSAVER_METHOD } from '../catalog/install.ts';
import { EPUB_MIME, createCoverEpub, epubImageFormat } from '../formats/epub.ts';
import { FORMATS, resolveFormat } from '../formats/registry.ts';
import { createZip } from '../formats/zip.ts';
import { I18nContext, LOCALES, createTranslator, matchLocale, type Locale } from '../i18n/index.ts';
import { LIMITS } from '../io/limits.ts';
import { nickelPngNames, overlayZipNames, sanitizeBaseName, sleepZipNames, stripExtension, uniqueNames } from '../io/names.ts';
import { AbortedError, TaskQueue, isAbort } from '../io/queue.ts';
import { isOfflinePage } from '../offline/client.ts';
import { rotatedSize } from '../pipeline/geometry.ts';
import { buildJob } from '../pipeline/job.ts';
import { DEFAULT_ADJUST, type Adjustments, type NormRect, type RenderJob } from '../pipeline/types.ts';
import { RenderClient, WorkerError } from '../worker/client.ts';
import { AppHeader, TOOL_LABELS, type AppTool } from './AppHeader.tsx';
import { BatchPreview } from './BatchPreview.tsx';
import { CropDialog } from './CropDialog.tsx';
import { DevicePanel } from './DevicePanel.tsx';
import { DownloadPanel, type Progress } from './DownloadPanel.tsx';
import type { BatchDraft, DraftImage } from './draft.ts';
import { DraftDialog } from './DraftDialog.tsx';
import { FilesPanel } from './FilesPanel.tsx';
import { InstallGuide } from './InstallGuide.tsx';
import { OfflineControl } from './OfflineControl.tsx';
import { PreviewControls, PreviewStage, type PreviewFrame, type StageFrame } from './PreviewStage.tsx';
import { profileMode } from './profiles.ts';
import { ProfilesPanel } from './ProfilesPanel.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';
import { DEVICE_OUTPUT_MODES, effectiveSettings, initialState, reducer, type AppState, type ImageItem } from './state.ts';
import { ToolDialog } from './ToolDialog.tsx';
import { saveBlob } from './save.ts';

const LOCALE_KEY = 'inkdoze.locale';
const DEVICE_KEY = 'inkdoze.device';
const CUSTOM_DEVICE = 'custom';

/** Restore the last selected e-reader or Custom size from browser storage. */
function initState(): AppState {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved === CUSTOM_DEVICE) return reducer(initialState, { type: 'selectDevice', id: null });
    if (saved && getDevice(saved)) return reducer(initialState, { type: 'selectDevice', id: saved });
  } catch {
    // Storage can be unavailable; fall back to the default e-reader.
  }
  return initialState;
}

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved && (LOCALES as readonly string[]).includes(saved)) return saved as Locale;
  } catch {
    // Storage can be unavailable (private mode); fall back to the browser languages.
  }
  return matchLocale(navigator.languages ?? [navigator.language]);
}

function supported(): boolean {
  return typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined' && typeof createImageBitmap !== 'undefined';
}

function errorFor(e: unknown): ImageItem['error'] {
  if (e instanceof WorkerError) {
    switch (e.code) {
      case 'unsupported':
        return { key: 'error.unsupported' };
      case 'corrupt':
        return { key: 'error.corrupt' };
      case 'tooManyPixels':
        return { key: 'error.tooManyPixels', params: { dims: e.detail ?? '', max: LIMITS.maxInputPixels / 1e6 } };
      case 'decode':
        return { key: 'error.decode' };
      case 'heicVariant':
        return { key: 'error.heicVariant' };
      case 'wasmUnavailable':
        return { key: 'error.heicDecoder' };
    }
  }
  return { key: 'error.render' };
}

function pendingImage(image: DraftImage): ImageItem {
  return { ...image, id: crypto.randomUUID(), status: 'loading', width: 0, height: 0 };
}

async function decodeImage(item: ImageItem, client: RenderClient, queue: TaskQueue, signal: AbortSignal) {
  const result = await queue.run((signal) => client.load(item.id, item.file, signal), signal);
  if (signal.aborted) throw new AbortedError();
  return {
    status: 'ready' as const,
    width: result.width,
    height: result.height,
    thumbUrl: URL.createObjectURL(result.thumbnail),
    decoder: result.decoder,
  };
}

export function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [dialog, setDialog] = useState<Exclude<AppTool, 'manual'> | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [review, setReview] = useState<'grid' | 'editing' | null>(null);
  const [simulate, setSimulate] = useState(false);
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const { t, tp } = tr;
  const [state, dispatch] = useReducer(reducer, undefined, initState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const draftOpen = dialog === 'draft';

  const [client] = useState(() => (supported() ? new RenderClient() : null));
  const queue = useMemo(() => new TaskQueue(LIMITS.concurrency), []);
  const loads = useRef(new Map<string, AbortController>());

  const [notice, setNotice] = useState<string | null>(null);
  const [frame, setFrame] = useState<(StageFrame & { key: string; imageId: string }) | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const batchSources = useRef(new Map<string, boolean>());
  const [dragging, setDragging] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropFrame, setCropFrame] = useState<PreviewFrame | null>(null);
  const cropAbort = useRef<AbortController | null>(null);

  const device = state.deviceId ? getDevice(state.deviceId) : undefined;
  const methods = device ? deviceMethods(device) : [];
  const { outputMode, batch } = state;
  const overlay = isOverlayMode(outputMode);
  const sleep = outputMode === CROSSPOINT_SLEEP_METHOD;
  const deviceExport = outputMode !== 'standard';
  const method = methods.find((m) => m.id === (deviceExport ? outputMode : state.methodId)) ?? methods[0];
  const availableModes = DEVICE_OUTPUT_MODES.filter((id) => device?.install.includes(id));
  const selected = state.images.find((i) => i.id === state.selectedId);
  const selectedIndex = state.images.findIndex((i) => i.id === state.selectedId);
  const settings = effectiveSettings(state, state.scope === 'one' ? selected : undefined);
  const readyCount = state.images.filter((i) => i.status === 'ready').length;
  const canReview = sleep && !!device && state.images.length > 1;
  const gridOpen = canReview && review === 'grid';

  useLayoutEffect(() => {
    if (!canReview) setReview(null);
    else if (review === 'editing') {
      document.getElementById('preview-title')?.focus({ preventScroll: true });
      document.getElementById('preview')?.scrollIntoView({ block: 'start' });
    }
  }, [canReview, review]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = `InkDoze · ${tr.t('app.tagline')}`;
    try {
      localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // Ignore storage failures.
    }
  }, [locale, tr]);

  useEffect(() => {
    try {
      localStorage.setItem(DEVICE_KEY, state.deviceId ?? CUSTOM_DEVICE);
    } catch {
      // Ignore storage failures.
    }
  }, [state.deviceId]);

  const formatFor = useCallback((item: ImageItem | undefined) => overlay ? 'png' : resolveFormat(effectiveSettings(stateRef.current, item).format, method), [method, overlay]);
  const extensionFor = useCallback((item: ImageItem) => FORMATS[formatFor(item)].extension, [formatFor]);

  const jobFor = useCallback(
    (item: ImageItem): RenderJob | null => {
      const s = effectiveSettings({ batch, outputMode }, item);
      const r = buildJob({ width: item.width, height: item.height }, s, item.adjust, device, formatFor(item), overlay);
      return r.ok ? r.job : null;
    },
    [batch, outputMode, device, formatFor, overlay],
  );

  // ---------------------------------------------------------------- files
  const addFiles = useCallback(
    (files: File[]) => {
      setNotice(null);
      const room = LIMITS.maxFiles - stateRef.current.images.length;
      const accepted = files.slice(0, Math.max(0, room));
      if (accepted.length < files.length) {
        setNotice(tr.t('files.tooMany', { max: LIMITS.maxFiles, skipped: files.length - accepted.length }));
      }
      if (!accepted.length) return;
      const items = accepted.map((file): ImageItem => {
        const item = pendingImage({
          file,
          name: sanitizeBaseName(stripExtension(file.name)),
          overrides: {},
          adjust: DEFAULT_ADJUST,
        });
        return file.size > LIMITS.maxFileBytes ? {
          ...item,
          status: 'error',
          error: { key: 'error.tooLarge', params: { size: Math.round(LIMITS.maxFileBytes / 1048576) } },
        } : item;
      });
      dispatch({ type: 'addImages', items });
      if (!client) return;
      for (const item of items) {
        if (item.status !== 'loading') continue;
        const ctrl = new AbortController();
        loads.current.set(item.id, ctrl);
        decodeImage(item, client, queue, ctrl.signal)
          .then((patch) => dispatch({ type: 'updateImage', id: item.id, patch }))
          .catch((e: unknown) => {
            if (isAbort(e)) return;
            const error = errorFor(e);
            dispatch({ type: 'updateImage', id: item.id, patch: { status: 'error', ...(error ? { error } : {}) } });
          })
          .finally(() => loads.current.delete(item.id));
      }
    },
    [client, queue, tr],
  );

  const releaseImage = useCallback(
    (id: string) => {
      // Keep the batch's worker source alive if its image is removed from the list.
      if (batchSources.current.has(id)) batchSources.current.set(id, true);
      else client?.release(id);
    },
    [client],
  );

  const discardImage = useCallback((item: ImageItem) => {
    loads.current.get(item.id)?.abort();
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    releaseImage(item.id);
  }, [releaseImage]);

  const removeImage = useCallback(
    (id: string) => {
      const item = stateRef.current.images.find((i) => i.id === id);
      if (item) discardImage(item);
      dispatch({ type: 'removeImage', id });
    },
    [discardImage],
  );

  const removeAll = useCallback(() => {
    for (const item of stateRef.current.images) discardImage(item);
    dispatch({ type: 'removeAll' });
  }, [discardImage]);

  const restoreWorkspace = async ({ images: saved, selectedIndex, ...settings }: BatchDraft) => {
    if (!client) return false;
    const items = saved.map(pendingImage);
    const ctrl = new AbortController();
    // Keep the open images until every saved file has decoded with a new worker ID.
    const results = await Promise.allSettled(items.map(async (item) => {
      try {
        return { ...item, ...await decodeImage(item, client, queue, ctrl.signal) };
      } catch (error) {
        ctrl.abort();
        throw error;
      }
    }));
    const images = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
    if (images.length !== items.length) {
      for (const [index, result] of results.entries()) discardImage(result.status === 'fulfilled' ? result.value : items[index]!);
      return false;
    }

    exportAbort.current?.abort();
    setReview(null);
    for (const item of stateRef.current.images) discardImage(item);
    setFrame(null);
    setNotice(null);
    setMessage(null);
    dispatch({ type: 'restoreWorkspace', workspace: { ...settings, images, selectedId: images[selectedIndex]!.id } });
    return true;
  };

  // Window-wide drag and drop.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const enter = (e: DragEvent) => {
      if (draftOpen || !hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (!draftOpen) addFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles, draftOpen]);

  // ---------------------------------------------------------------- preview
  useEffect(() => () => {
    if (frame && 'url' in frame) URL.revokeObjectURL(frame.url);
    if (frame && 'bitmap' in frame) frame.bitmap.close();
  }, [frame]);

  const previewKey = selected && selected.status === 'ready' ? JSON.stringify([selected.id, jobFor(selected)]) : null;
  useEffect(() => {
    setPreviewError(null);
    if (!client || !selected || !previewKey) {
      setFrame(null);
      setPreviewBusy(false);
      return;
    }
    const job = jobFor(selected);
    if (!job) {
      setFrame(null);
      setPreviewBusy(false);
      setPreviewError(tr.t('error.outputTooLarge', { max: LIMITS.maxOutputSide }));
      return;
    }
    const ctrl = new AbortController();
    setPreviewBusy(true);
    const timer = setTimeout(() => {
      // Display the encoded PNG directly so the browser composites the exported raster.
      const request = job.preserveAlpha
        ? queue.run((signal) => client.export(selected.id, job, 'png', 1, signal), ctrl.signal)
        : client.preview(selected.id, job, ctrl.signal);
      void request
        .then((r) => {
          if (ctrl.signal.aborted) {
            if (r.type === 'preview') r.bitmap.close();
            return;
          }
          const dimensions = { width: r.width, height: r.height, key: previewKey, imageId: selected.id };
          setFrame(r.type === 'preview' ? { ...dimensions, bitmap: r.bitmap } : { ...dimensions, url: URL.createObjectURL(r.blob) });
          setPreviewBusy(false);
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted || isAbort(e)) return;
          if (job.preserveAlpha) setFrame(null);
          setPreviewBusy(false);
          setPreviewError(tr.t('error.render'));
        });
    }, 40);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // previewKey captures every input of the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, client, queue, tr]);

  // ---------------------------------------------------------------- crop
  const openCrop = useCallback(() => {
    if (!client || !selected || selected.status !== 'ready') return;
    cropAbort.current?.abort();
    const ctrl = new AbortController();
    cropAbort.current = ctrl;
    setCropFrame(null);
    setCropOpen(true);
    const space = rotatedSize({ width: selected.width, height: selected.height }, selected.adjust.rotation);
    const scale = Math.min(1, 1000 / Math.max(space.width, space.height));
    const job: RenderJob = {
      target: { width: Math.max(1, Math.round(space.width * scale)), height: Math.max(1, Math.round(space.height * scale)) },
      rotation: selected.adjust.rotation,
      crop: null,
      fit: 'stretch',
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      background: '#ffffff',
      colorMode: 'color',
      autoTone: false,
      brightness: 0,
      contrast: 0,
      invert: false,
      levels: 256,
      dither: 'none',
      ...(overlay ? { preserveAlpha: true } : {}),
    };
    client
      .preview(selected.id, job, ctrl.signal)
      .then((r) => setCropFrame({ bitmap: r.bitmap, width: r.width, height: r.height }))
      .catch((e: unknown) => {
        if (!isAbort(e)) setCropOpen(false);
      });
  }, [client, selected, overlay]);

  const closeCrop = () => {
    // An unfinished render is discarded; the client closes its bitmap when it arrives.
    cropAbort.current?.abort();
    cropAbort.current = null;
    cropFrame?.bitmap.close();
    setCropFrame(null);
    setCropOpen(false);
  };

  // ---------------------------------------------------------------- export
  const outputName = (item: ImageItem) => outputMode === NICKEL_SCREENSAVER_METHOD
    ? nickelPngNames([item.name])[0]!
    : `${sanitizeBaseName(deviceExport ? (method?.fileName ?? item.name) : item.name)}.${extensionFor(item)}`;

  const downloadOne = async () => {
    const item = selected;
    if (!client || exportAbort.current || !item || item.status !== 'ready') return;
    const job = jobFor(item);
    if (!job) return setMessage(t('error.outputTooLarge', { max: LIMITS.maxOutputSide }));
    const format = formatFor(item);
    const name = outputName(item);
    const { jpegQuality } = effectiveSettings(stateRef.current, item);
    const ctrl = new AbortController();
    exportAbort.current = ctrl;
    setMessage(null);
    setProgress({ done: 0, total: 1 });
    try {
      const r = await queue.run((signal) => client.export(item.id, job, format, jpegQuality, signal), ctrl.signal);
      saveBlob(r.blob, name);
      setMessage(t('download.done', { name }));
    } catch (e) {
      setMessage(isAbort(e) ? t('download.cancelled') : t('error.render'));
    } finally {
      setProgress(null);
      exportAbort.current = null;
    }
  };

  /**
   * One EPUB whose cover is the selected image, rendered by the same pipeline as the image
   * export. Everything the result depends on is captured before rendering starts, so changing
   * the image, settings or e-reader meanwhile cannot mix into the file or its metadata.
   */
  const downloadEpub = async () => {
    const item = selected;
    if (!client || exportAbort.current || !item || item.status !== 'ready') return;
    const s = effectiveSettings(stateRef.current, item);
    // Tone follows the chosen format, as in the preview (a 2-bit BMP keeps its 4 grays);
    // only the container encoding switches to PNG or JPEG.
    const chosen = resolveFormat(s.format, method);
    const format = epubImageFormat(chosen);
    const built = buildJob({ width: item.width, height: item.height }, s, item.adjust, device, chosen);
    if (!built.ok) return setMessage(t('error.outputTooLarge', { max: LIMITS.maxOutputSide }));
    const base = sanitizeBaseName(item.name);
    const fileName = `${base}.epub`;
    const title = item.name.trim() || base;
    const language = locale;
    const ctrl = new AbortController();
    exportAbort.current = ctrl;
    setMessage(null);
    setProgress({ done: 0, total: 1 });
    try {
      const r = await queue.run((signal) => client.export(item.id, built.job, format, s.jpegQuality, signal), ctrl.signal);
      const data = new Uint8Array(await r.blob.arrayBuffer());
      if (ctrl.signal.aborted) throw new AbortedError();
      const epub = createCoverEpub({
        title,
        language,
        identifier: `urn:uuid:${crypto.randomUUID()}`,
        modified: new Date(),
        image: { data, format },
      });
      saveBlob(new Blob(epub as BlobPart[], { type: EPUB_MIME }), fileName);
      setMessage(t('download.done', { name: fileName }));
    } catch (e) {
      setMessage(isAbort(e) ? t('download.cancelled') : t('error.render'));
    } finally {
      setProgress(null);
      exportAbort.current = null;
    }
  };

  function zipNames(items: ImageItem[]) {
    if (outputMode === NICKEL_SCREENSAVER_METHOD) {
      return nickelPngNames(items.map((item) => item.name)).map((name) => NICKEL_SCREENSAVER_DIR + name);
    }
    if (sleep) return sleepZipNames(items.map((item) => item.name));
    if (overlay) return overlayZipNames(items.map((item) => item.file.name));
    return uniqueNames(items.map(outputName));
  }

  const downloadAll = async () => {
    if (!client || exportAbort.current) return;
    const items = stateRef.current.images.filter((i) => i.status === 'ready');
    if (!items.length) return setMessage(t('download.nothing'));
    const names = zipNames(items);
    const zipName = `inkdoze-${device?.id ?? 'custom'}${sleep ? '-sleep' : overlay ? '-overlays' : ''}.zip`;
    const jobs = items.map((item, i) => ({
      id: item.id,
      name: names[i]!,
      job: jobFor(item),
      format: formatFor(item),
      jpegQuality: effectiveSettings(stateRef.current, item).jpegQuality,
    }));

    const ctrl = new AbortController();
    const sources = batchSources.current;
    if (deviceExport) for (const { id } of jobs) sources.set(id, false);
    exportAbort.current = ctrl;
    setMessage(null);
    let done = 0;
    setProgress({ done, total: items.length });
    try {
      const results = await Promise.all(
        jobs.map(async ({ id, name, job, format, jpegQuality }) => {
          try {
            if (!job) return null;
            const r = await queue.run((signal) => client.export(id, job, format, jpegQuality, signal), ctrl.signal);
            const data = new Uint8Array(await r.blob.arrayBuffer());
            return { name, data };
          } catch (e) {
            if (isAbort(e)) throw e;
            return null;
          } finally {
            done++;
            if (!ctrl.signal.aborted) setProgress({ done, total: items.length });
          }
        }),
      );
      if (ctrl.signal.aborted) throw new AbortedError();
      const entries = results.filter((r) => r !== null);
      if (!entries.length) {
        setMessage(deviceExport ? tp('download.failed', jobs.length) : t('download.nothing'));
        return;
      }
      const zip = createZip(entries);
      saveBlob(new Blob(zip as BlobPart[], { type: 'application/zip' }), zipName);
      const failed = jobs.length - entries.length;
      setMessage(failed ? tp('download.failed', failed) : t('download.done', { name: zipName }));
    } catch (e) {
      setMessage(isAbort(e) ? t('download.cancelled') : t('error.render'));
    } finally {
      for (const [id, removed] of sources) {
        if (removed) client.release(id);
      }
      sources.clear();
      setProgress(null);
      exportAbort.current = null;
    }
  };

  const cancelExport = () => exportAbort.current?.abort();

  const previewMatchesMode = frame && (overlay
    ? 'url' in frame && frame.imageId === selected?.id
    : 'bitmap' in frame && (!sleep || frame.key === previewKey));

  // What the download will contain, so the defaults can be trusted without opening the settings.
  const summary = (() => {
    if (!selected || selected.status !== 'ready') return null;
    const job = jobFor(selected);
    if (!job) return null;
    return [
      t('preview.size', { w: String(job.target.width), h: String(job.target.height) }),
      t(`format.${formatFor(selected)}`),
      t(overlay ? 'overlay.transparent' : job.colorMode === 'color' ? 'settings.color' : 'settings.grayscale'),
    ].join(' · ');
  })();

  // ---------------------------------------------------------------- render
  const step = (delta: number) => {
    const list = stateRef.current.images;
    if (!list.length) return;
    const i = (selectedIndex + delta + list.length) % list.length;
    dispatch({ type: 'select', id: list[i]?.id ?? null });
  };

  const setAdjust = (patch: Partial<Adjustments>) => selected && dispatch({ type: 'setAdjust', id: selected.id, patch });

  const openTool = (tool: AppTool) => {
    if (tool !== 'manual') {
      setDialog(tool);
      return;
    }
    if (manualOpen) document.getElementById('manual-title')?.focus();
    else setManualOpen(true);
  };
  const closeTool = () => setDialog(null);
  const hasOffline = isOfflinePage();

  const cropAspect = (() => {
    if (!selected || selected.status !== 'ready') return 1;
    const job = jobFor(selected);
    return job ? job.target.width / job.target.height : 1;
  })();

  if (!client) {
    return (
      <I18nContext.Provider value={tr}>
        <main class="unsupported">
          <p role="alert">{t('error.noWorker')}</p>
        </main>
      </I18nContext.Provider>
    );
  }

  return (
    <I18nContext.Provider value={tr}>
      <a class="skip-link" href="#preview">
        {t('app.skip')}
      </a>
      <AppHeader locale={locale} hasOffline={hasOffline} hasInstallGuide={!!device} onLocale={setLocale} onTool={openTool} />

      <main class={review ? 'layout reviewing' : 'layout'}>
        <div class="col col-device">
          <DevicePanel state={state} device={device} dispatch={dispatch} onCustom={() => {
            dispatch({ type: 'selectDevice', id: null });
            openTool('manual');
          }} />
        </div>
        <div class="col col-work">
          {canReview && device && (
            <BatchPreview images={state.images} size={device.resolution} client={client} jobFor={jobFor}
              review={review} onClose={() => {
                setReview(null);
                document.getElementById('preview-batch')?.focus();
              }} onEdit={(id) => {
                dispatch({ type: 'select', id });
                dispatch({ type: 'setScope', scope: 'one' });
                setManualOpen(true);
                setReview('editing');
              }} />
          )}
          {!gridOpen && <PreviewStage
            item={selected}
            index={selectedIndex}
            total={state.images.length}
            frame={previewMatchesMode ? frame : null}
            overlay={overlay ? outputMode : null}
            simulate={simulate}
            busy={previewBusy}
            error={previewError ?? (selected?.error ? t(selected.error.key, selected.error.params) : null)}
            onAdjust={setAdjust}
            onResetAdjust={() => selected && dispatch({ type: 'resetAdjust', id: selected.id })}
            onCrop={openCrop}
            onStep={step}
            onBack={review === 'editing' ? () => setReview('grid') : undefined}
          />}
          <FilesPanel
            images={state.images}
            selectedId={state.selectedId}
            extension={extensionFor}
            outputMode={outputMode}
            dispatch={dispatch}
            onAdd={addFiles}
            onRemove={removeImage}
            onRemoveAll={removeAll}
            notice={notice}
          />
        </div>
        <div class="col col-output">
          {manualOpen && (
            <SettingsPanel settings={settings} scope={state.scope} selected={selected} device={device} method={method}
              outputMode={outputMode} dispatch={dispatch} onClose={() => setManualOpen(false)}
              previewControls={<PreviewControls item={selected} overlay={overlay} simulate={simulate} onAdjust={setAdjust} onSimulate={setSimulate} />}
            />
          )}
          <DownloadPanel
            selected={selected}
            fileName={selected ? outputName(selected) : null}
            summary={summary}
            readyCount={readyCount}
            progress={progress}
            message={message}
            epub={method?.coverEpub === true}
            outputMode={outputMode}
            availableModes={availableModes}
            waitingForPreview={deviceExport && frame?.key !== previewKey}
            onMode={(mode) => dispatch({ type: 'setOutputMode', mode })}
            onInstall={device ? () => openTool('install') : undefined}
            onOne={downloadOne}
            onEpub={downloadEpub}
            onAll={downloadAll}
            reviewOpen={gridOpen}
            onReview={canReview ? () => setReview(gridOpen ? null : 'grid') : undefined}
            onCancel={cancelExport}
          />
        </div>
      </main>

      <ToolDialog title={t(TOOL_LABELS.profiles)} open={dialog === 'profiles'} onClose={closeTool}>
        <ProfilesPanel deviceId={state.deviceId} outputMode={profileMode(outputMode)} batch={effectiveSettings(state, undefined)}
          onApply={(profile) => dispatch({ type: 'applyProfile', profile })} />
      </ToolDialog>
      <DraftDialog open={draftOpen} workspace={state} onRestore={restoreWorkspace} onClose={closeTool} />
      {device && (
        <ToolDialog title={t(TOOL_LABELS.install)} open={dialog === 'install'} onClose={closeTool}>
          <InstallGuide device={device} method={method} onMethod={(id) => dispatch({ type: 'selectMethod', id })}
            onUseName={selected && !deviceExport ? (name) => dispatch({ type: 'updateImage', id: selected.id, patch: { name } }) : undefined} />
        </ToolDialog>
      )}
      {hasOffline && (
        <ToolDialog title={t(TOOL_LABELS.offline)} open={dialog === 'offline'} onClose={closeTool}>
          <OfflineControl />
        </ToolDialog>
      )}

      {dragging && (
        <div class="drop-overlay" aria-hidden="true">
          <p>{t('files.dropActive')}</p>
        </div>
      )}

      {cropOpen && selected && (
        <CropDialog
          frame={cropFrame}
          space={rotatedSize({ width: selected.width, height: selected.height }, selected.adjust.rotation)}
          aspect={cropAspect}
          initial={selected.adjust.crop}
          onApply={(crop: NormRect | null) => {
            setAdjust({ crop, zoom: 1, offsetX: 0, offsetY: 0 });
            closeCrop();
          }}
          onClose={closeCrop}
        />
      )}
    </I18nContext.Provider>
  );
}
