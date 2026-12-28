/// <reference lib="webworker" />
import { TaskQueue } from '../io/queue.ts';
import { LIMITS, overInputLimits } from '../io/limits.ts';
import { probeBlob, type ProbeResult } from '../io/probe.ts';
import { encodeRendered, renderPixels } from '../pipeline/render.ts';
import { LoadFailure, cancelHeic, decodeHeic } from './heic.ts';
import type { HeicDecoder, WorkerRequest, WorkerResponse } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

interface Loaded extends Pick<ProbeResult, 'width' | 'height' | 'heic'> {
  file: Blob;
}

const images = new Map<string, Loaded>();
/** Images being decoded, and those released before decoding finished. */
const loading = new Set<string>();
const releasedWhileLoading = new Set<string>();
// Previews and crops bypass the UI queue. Bound actual decodes even after a caller aborts.
const decodes = new TaskQueue(LIMITS.concurrency);
const thumbnails = new Map<number, AbortController>();
const cache = new Map<string, { bitmap: ImageBitmap; overlay: boolean }>();
let cachedBytes = 0;

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function decodeBitmap(file: Blob, premultiplyAlpha: 'none' | 'premultiply'): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha });
}

function evict(id: string) {
  const entry = cache.get(id);
  if (!entry) return;
  cache.delete(id);
  cachedBytes -= entry.bitmap.width * entry.bitmap.height * 4;
  entry.bitmap.close();
}

function retain(id: string, bitmap: ImageBitmap, overlay: boolean) {
  const bytes = bitmap.width * bitmap.height * 4;
  if (bytes > LIMITS.maxCachedBytes) return false;
  evict(id);
  for (const oldest of cache.keys()) {
    if (cache.size < LIMITS.maxCachedBitmaps && cachedBytes + bytes <= LIMITS.maxCachedBytes) break;
    evict(oldest);
  }
  cache.set(id, { bitmap, overlay });
  cachedBytes += bytes;
  return true;
}

type RenderRequest = Extract<WorkerRequest, { type: 'preview' | 'export' | 'thumbnail' }>;

async function render(req: RenderRequest, image: Loaded, signal?: AbortSignal) {
  const id = req.imageId;
  const released = () => signal?.aborted || images.get(id) !== image;
  if (released()) throw new LoadFailure('missing');
  const overlay = !!req.job.preserveAlpha;
  const hit = cache.get(id);
  // No await between looking up a bitmap and drawing it: eviction cannot race drawImage.
  if (hit && hit.overlay === overlay) {
    cache.delete(id);
    cache.set(id, hit);
    return renderPixels(hit.bitmap, image, req.job);
  }

  // Decode from the original for each alpha mode. Resampling straight alpha can
  // leak hidden RGB into transparent edges in WebKit.
  const alpha = overlay ? 'premultiply' : 'none';
  const bitmap = image.heic
    ? (await decodeHeic(id, image.file, image, released, alpha)).bitmap
    : await decodeBitmap(image.file, alpha);
  let retained = false;
  try {
    if (released()) throw new LoadFailure('missing');
    if (bitmap.width !== image.width || bitmap.height !== image.height) throw new LoadFailure('decode');
    retained = retain(id, bitmap, overlay);
    return renderPixels(bitmap, image, req.job);
  } finally {
    if (!retained) bitmap.close();
  }
}

async function thumbnail(bitmap: ImageBitmap | OffscreenCanvas, scale: number, quality: ImageSmoothingQuality): Promise<Blob> {
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.imageSmoothingQuality = quality;
  ctx.drawImage(bitmap, 0, 0, w, h);
  return c.convertToBlob({ type: 'image/png' });
}

async function load(req: Extract<WorkerRequest, { type: 'load' }>) {
  try {
    if (releasedWhileLoading.has(req.imageId)) return post({ type: 'error', reqId: req.reqId, code: 'missing' });
    const probe = await probeBlob(req.file);
    if (typeof probe === 'string') {
      post({ type: 'error', reqId: req.reqId, code: probe });
      return;
    }
    // Limits are checked on the container before any decoder allocates memory.
    if (overInputLimits(probe.width, probe.height, probe.heic?.decodePixels)) {
      post({ type: 'error', reqId: req.reqId, code: 'tooManyPixels', detail: `${probe.width}x${probe.height}` });
      return;
    }
    let bitmap: ImageBitmap;
    let decoder: HeicDecoder | undefined;
    try {
      if (probe.kind === 'heic') {
        ({ bitmap, decoder } = await decodeHeic(req.imageId, req.file, probe, () => releasedWhileLoading.has(req.imageId)));
      } else {
        bitmap = await decodeBitmap(req.file, 'none');
      }
    } catch (e) {
      if (e instanceof LoadFailure) post({ type: 'error', reqId: req.reqId, code: e.code, ...(e.detail ? { detail: e.detail } : {}) });
      else post({ type: 'error', reqId: req.reqId, code: 'decode', detail: String(e) });
      return;
    }
    if (releasedWhileLoading.has(req.imageId)) {
      // The file was removed while it was decoding: free it instead of keeping it.
      bitmap.close();
      post({ type: 'error', reqId: req.reqId, code: 'missing' });
      return;
    }
    if (overInputLimits(bitmap.width, bitmap.height)) {
      bitmap.close();
      post({ type: 'error', reqId: req.reqId, code: 'tooManyPixels', detail: `${bitmap.width}x${bitmap.height}` });
      return;
    }
    // Validate every input and obtain its oriented dimensions, but keep only
    // the thumbnail and original file until preview, crop or export needs it.
    const { width, height } = bitmap;
    let thumb: Blob;
    try {
      thumb = await thumbnail(bitmap, Math.min(1, 160 / Math.max(width, height)), 'high');
    } finally {
      bitmap.close();
    }
    if (releasedWhileLoading.has(req.imageId)) return post({ type: 'error', reqId: req.reqId, code: 'missing' });
    evict(req.imageId);
    images.set(req.imageId, { file: req.file, width, height, heic: probe.heic });
    post({ type: 'loaded', reqId: req.reqId, width, height, thumbnail: thumb, ...(decoder ? { decoder } : {}) });
  } finally {
    loading.delete(req.imageId);
    releasedWhileLoading.delete(req.imageId);
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'cancelThumbnail') {
      thumbnails.get(req.reqId)?.abort();
      return;
    }
    if (req.type === 'load') {
      loading.add(req.imageId);
      return await decodes.run(() => load(req));
    }
    if (req.type === 'release') {
      if (loading.has(req.imageId)) releasedWhileLoading.add(req.imageId);
      cancelHeic(req.imageId);
      evict(req.imageId);
      images.delete(req.imageId);
      return post({ type: 'released', reqId: req.reqId });
    }
    const img = images.get(req.imageId);
    if (!img) return post({ type: 'error', reqId: req.reqId, code: 'missing' });
    if (req.type === 'thumbnail') {
      const ctrl = new AbortController();
      thumbnails.set(req.reqId, ctrl);
      try {
        const rendered = await decodes.run((signal) => render(req, img, signal), ctrl.signal);
        // At half size, bilinear filtering averages each 2×2 block of final BMP palette values.
        const blob = await thumbnail(rendered.canvas, 0.5, 'low');
        if (!ctrl.signal.aborted) post({ type: 'thumbnail', reqId: req.reqId, blob });
      } finally {
        thumbnails.delete(req.reqId);
      }
      return;
    }
    const rendered = await decodes.run(() => render(req, img));
    if (req.type === 'preview') {
      const bitmap = rendered.canvas.transferToImageBitmap();
      return post({ type: 'preview', reqId: req.reqId, bitmap, width: rendered.width, height: rendered.height }, [bitmap]);
    }
    const blob = await encodeRendered(rendered, req.job.preserveAlpha ? 'png' : req.format, req.jpegQuality);
    post({ type: 'exported', reqId: req.reqId, blob, width: rendered.width, height: rendered.height });
  } catch (e) {
    post({ type: 'error', reqId: req.reqId, code: e instanceof LoadFailure ? e.code : 'render', detail: String(e) });
  }
};
