import { getDevice } from '../catalog/index.ts';
import { LIMITS } from '../io/limits.ts';
import { MAX_ZOOM, MIN_CROP, MIN_ZOOM } from '../pipeline/geometry.ts';
import { inRange, isOneOf, isRecord, readOutputSettings } from '../pipeline/settings.ts';
import { DEFAULT_SETTINGS, type Adjustments } from '../pipeline/types.ts';
import { CROSSPOINT_OUTPUT_MODES, type ImageItem, type Workspace } from './state.ts';

export const DRAFT_DB_NAME = 'inkdoze.draft';
const STORE = 'draft';
const KEY = 'current';
const VERSION = 1;

export type DraftImage = Pick<ImageItem, 'file' | 'name' | 'overrides' | 'adjust'>;
export type BatchDraft = Omit<Workspace, 'images' | 'selectedId'> & { images: DraftImage[]; selectedIndex: number };
type StoredImage = Omit<DraftImage, 'file'> & {
  source: { bytes: ArrayBuffer; name: string; type: string; lastModified: number };
};
export type DraftRecord = Omit<BatchDraft, 'images'> & { version: number; images: StoredImage[] };
type SaveResult = 'replace' | 'draft.saved' | 'draft.notReady' | 'draft.tooLarge' | 'draft.quota' | 'draft.saveFailed';

function readAdjustments(value: unknown): Adjustments | null {
  if (!isRecord(value)) return null;
  const { rotation, zoom, offsetX, offsetY, crop } = value;
  if (!isOneOf(rotation, [0, 90, 180, 270] as const) || !inRange(zoom, MIN_ZOOM, MAX_ZOOM)
    || !inRange(offsetX, -1, 1) || !inRange(offsetY, -1, 1)) return null;
  if (crop === null) return { rotation, zoom, offsetX, offsetY, crop };
  if (!isRecord(crop)) return null;
  const { x, y, w, h } = crop;
  if (!inRange(w, MIN_CROP, 1) || !inRange(h, MIN_CROP, 1) || !inRange(x, 0, 1 - w) || !inRange(y, 0, 1 - h)) return null;
  return { rotation, zoom, offsetX, offsetY, crop: { x, y, w, h } };
}

function readImage(value: unknown): StoredImage | null {
  if (!isRecord(value)) return null;
  const { source, name, overrides, adjust: rawAdjust } = value;
  if (!isRecord(source) || typeof name !== 'string') return null;
  const { bytes, name: sourceName, type, lastModified } = source;
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > LIMITS.maxFileBytes
    || typeof sourceName !== 'string' || typeof type !== 'string'
    || typeof lastModified !== 'number' || !Number.isSafeInteger(lastModified)) return null;
  if (!isRecord(overrides) || Object.keys(overrides).some((key) => !Object.hasOwn(DEFAULT_SETTINGS, key))
    || !readOutputSettings({ ...DEFAULT_SETTINGS, ...overrides })) return null;
  const adjust = readAdjustments(rawAdjust);
  return adjust ? {
    source: { bytes, name: sourceName, type, lastModified }, name, overrides: overrides as DraftImage['overrides'], adjust,
  } : null;
}

function readDraft(raw: unknown): BatchDraft | null {
  if (!isRecord(raw) || raw.version !== VERSION) return null;
  const { deviceId, methodId, outputMode, scope, selectedIndex, images: rawImages } = raw;
  if (deviceId !== null && typeof deviceId !== 'string') return null;
  const device = deviceId === null ? undefined : getDevice(deviceId);
  if (deviceId !== null && !device) return null;
  if (methodId !== null && (typeof methodId !== 'string' || !device?.install.includes(methodId))) return null;
  if (outputMode !== 'standard' && (!isOneOf(outputMode, CROSSPOINT_OUTPUT_MODES) || !device?.install.includes(outputMode))) return null;
  if (scope !== 'all' && scope !== 'one') return null;
  if (!Array.isArray(rawImages) || rawImages.length > LIMITS.maxFiles
    || !inRange(selectedIndex, 0, rawImages.length - 1) || !Number.isInteger(selectedIndex)) return null;
  const batch = readOutputSettings(raw.batch);
  if (!batch) return null;
  const stored: StoredImage[] = [];
  let total = 0;
  for (const rawImage of rawImages) {
    const image = readImage(rawImage);
    if (!image) return null;
    total += image.source.bytes.byteLength;
    if (total > LIMITS.maxDraftBytes) return null;
    stored.push(image);
  }
  const images = stored.map(({ source, ...image }) => ({
    ...image,
    file: new File([source.bytes], source.name, { type: source.type, lastModified: source.lastModified }),
  }));
  return { deviceId, methodId, outputMode, batch, scope, selectedIndex, images };
}

function openDraftDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DRAFT_DB_NAME, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('The draft database is blocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

async function withDraft<T>(mode: 'readonly' | 'readwrite', handle: (entries: readonly unknown[], store: IDBObjectStore) => T): Promise<T> {
  const db = await openDraftDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode, { durability: 'strict' });
      const store = tx.objectStore(STORE);
      // Mutations can check for a replacement without reading the old files.
      const request = mode === 'readonly' ? store.getAll(KEY) : store.getAllKeys(KEY);
      let result: T;
      request.onsuccess = () => {
        try {
          result = handle(request.result, store);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveDraft(
  { images, selectedId, deviceId, methodId, outputMode, batch, scope }: Workspace,
  confirmReplace: () => boolean,
): Promise<SaveResult> {
  if (images.length === 0 || images.some((image) => image.status !== 'ready')) return 'draft.notReady';
  if (images.reduce((total, { file }) => total + file.size, 0) > LIMITS.maxDraftBytes) return 'draft.tooLarge';
  try {
    const record: DraftRecord = {
      version: VERSION, deviceId, methodId, outputMode, batch, scope,
      selectedIndex: Math.max(0, images.findIndex(({ id }) => id === selectedId)),
      // Some WebKit contexts cannot store Blob or File values in IndexedDB.
      images: await Promise.all(images.map(async ({ file, name, overrides, adjust }) => ({
        name, overrides, adjust,
        source: { bytes: await file.arrayBuffer(), name: file.name, type: file.type, lastModified: file.lastModified },
      }))),
    };
    const write = (replace: boolean) => withDraft('readwrite', (keys, store) => {
      if (keys.length && !replace) return 'replace' as const;
      store.put(record, KEY);
      return 'draft.saved' as const;
    });
    const result = await write(false);
    return result === 'replace' && confirmReplace() ? await write(true) : result;
  } catch (error) {
    return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'draft.quota' : 'draft.saveFailed';
  }
}

export async function loadDraft(): Promise<BatchDraft | 'draft.empty' | 'draft.invalid' | 'draft.readFailed'> {
  try {
    return await withDraft('readonly', (records) => {
      // A missing entry yields an empty array, even when undefined is a valid stored value.
      if (records.length === 0) return 'draft.empty';
      return readDraft(records[0]) ?? 'draft.invalid';
    });
  } catch {
    return 'draft.readFailed';
  }
}

export async function deleteDraft() {
  try {
    return await withDraft('readwrite', (keys, store) => {
      if (keys.length === 0) return 'draft.empty' as const;
      store.delete(KEY);
      return 'draft.deleted' as const;
    });
  } catch {
    return 'draft.deleteFailed';
  }
}
