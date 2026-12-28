import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useI18n } from '../i18n/index.ts';
import { LIMITS } from '../io/limits.ts';
import { sleepZipNames } from '../io/names.ts';
import type { RenderJob, Size } from '../pipeline/types.ts';
import type { RenderClient } from '../worker/client.ts';
import { Icon } from './Icon.tsx';
import type { ImageItem } from './state.ts';

interface Task {
  card: HTMLElement;
  run: () => Promise<void>;
}

// Pick again whenever a slot opens. Scrolling never leaves a FIFO of offscreen work in the worker.
function createScheduler(getBounds: () => DOMRect) {
  const waiting = new Set<Task>();
  let running = 0;
  function pump() {
    while (running < LIMITS.concurrency && waiting.size) {
      let next: Task | undefined;
      let distance = Infinity;
      const bounds = getBounds();
      const top = Math.max(0, bounds.top);
      const bottom = Math.min(window.innerHeight, bounds.bottom);
      for (const task of waiting) {
        const rect = task.card.getBoundingClientRect();
        const gap = Math.max(top - rect.bottom, rect.top - bottom, 0);
        if (gap < distance) {
          distance = gap;
          next = task;
          if (!gap) break;
        }
      }
      if (!next) return;
      waiting.delete(next);
      running++;
      void next.run().finally(() => {
        running--;
        pump();
      });
    }
  }
  return (task: Task) => {
    waiting.add(task);
    queueMicrotask(pump);
    return () => waiting.delete(task);
  };
}

interface Props {
  client: RenderClient;
  images: ImageItem[];
  size: Size;
  jobFor: (item: ImageItem) => RenderJob | null;
  review: 'grid' | 'editing' | null;
  onEdit: (id: string) => void;
  onClose: () => void;
}

interface CardProps extends Pick<Props, 'client' | 'review' | 'onEdit' | 'size'> {
  item: ImageItem;
  name: string;
  job: RenderJob | null;
  schedule: ReturnType<typeof createScheduler>;
}

function BatchCard({ client, review, onEdit, size, item, name, job: initialJob, schedule }: CardProps) {
  const { t } = useI18n();
  const active = review !== null;
  const button = useRef<HTMLButtonElement>(null);
  const image = useRef<HTMLImageElement>(null);
  // The key includes the complete export job, so renaming or editing a neighbour preserves the result.
  const [job] = useState(initialJob);
  const [result, setResult] = useState<Blob | null>();

  useLayoutEffect(() => {
    if (review !== 'grid' || !button.current || !job || result !== undefined) return;
    const ctrl = new AbortController();
    const remove = schedule({
      card: button.current,
      async run() {
        try {
          const blob = await client.thumbnail(item.id, job, ctrl.signal);
          if (!ctrl.signal.aborted) setResult(blob);
        } catch {
          if (!ctrl.signal.aborted) setResult(null);
        }
      },
    });
    return () => {
      remove();
      ctrl.abort();
    };
  }, [review, job, client, item.id, result, schedule]);

  useLayoutEffect(() => {
    if (!active || !result || !image.current) return;
    const url = URL.createObjectURL(result);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [active, result]);

  if (!active) return null;
  const error = item.error ? t(item.error.key, item.error.params)
    : result === null || (!job && item.status === 'ready') ? t('error.render') : null;
  return (
    <button ref={button} class="button batch-card" type="button" data-id={item.id}
      disabled={item.status !== 'ready'} onClick={() => onEdit(item.id)}>
      <span class="batch-screen" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
        {result ? <img ref={image} alt="" /> : error ? <span class="file-error">{error}</span>
          : <span class="muted">{t(item.status === 'loading' ? 'files.loading' : 'preview.rendering')}</span>}
      </span>
      <span class="batch-name">{name}</span>
    </button>
  );
}

export function BatchPreview({ client, images, size, jobFor, review, onEdit, onClose }: Props) {
  const { t, tp } = useI18n();
  const open = review === 'grid';
  const grid = useRef<HTMLDivElement>(null);
  const position = useRef({ top: 0, id: '' });
  const schedule = useMemo(() => createScheduler(() => grid.current!.getBoundingClientRect()), []);
  const cards = useMemo(() => {
    const names = sleepZipNames(images.filter((item) => item.status === 'ready').map((item) => item.name));
    let index = 0;
    return images.map((item) => {
      const job = item.status === 'ready' ? jobFor(item) : null;
      const name = item.status === 'ready' ? names[index++]!.split('/').pop()! : item.file.name;
      return { item, job, name, key: item.id + JSON.stringify(job) };
    });
  }, [images, jobFor]);

  useLayoutEffect(() => {
    const list = grid.current;
    if (!open || !list) return;
    list.scrollTop = position.current.top;
    const card = list.querySelector<HTMLButtonElement>(`[data-id="${position.current.id}"]`);
    const section = list.closest('section')!;
    section.scrollIntoView({ block: 'start' });
    // A different column count or screen aspect can put the saved card outside the old viewport.
    if (card) {
      const bounds = list.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= Math.min(bounds.bottom, window.innerHeight)) {
        card.scrollIntoView({ block: 'center' });
      }
    }
    (card ?? section.querySelector('h2'))?.focus({ preventScroll: true });
  }, [open]);

  function edit(id: string) {
    position.current = { top: grid.current!.scrollTop, id };
    onEdit(id);
  }

  return (
    <section class="panel stage batch-preview" hidden={!open} id={open ? 'preview' : undefined}
      aria-labelledby="batch-title" onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}>
      <div class="panel-head">
        <h2 id="batch-title" tabIndex={-1}>{t('sleep.batchTitle')}</h2>
        <span class="muted small">{tp('files.count', images.length)}</span>
        <span class="spacer" />
        <button type="button" class="icon-button" aria-label={t('app.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <p class="hint">{t('sleep.batchHint')}</p>
      <div class="batch-grid" ref={grid}>
        {cards.map(({ item, job, name, key }) => (
          <BatchCard key={key} item={item} name={name} job={job} size={size}
            review={review} client={client} schedule={schedule} onEdit={edit} />
        ))}
      </div>
    </section>
  );
}
