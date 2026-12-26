import type { Brand } from '../catalog/types.ts';
import { getDevice } from '../catalog/index.ts';
import { CROSSPOINT_OVERLAY_METHOD, CROSSPOINT_SLEEP_METHOD, NICKEL_SCREENSAVER_METHOD } from '../catalog/install.ts';
import { DEFAULT_ADJUST, DEFAULT_SETTINGS, type Adjustments, type OutputSettings } from '../pipeline/types.ts';
import type { TextKey } from '../i18n/keys.ts';
import type { HeicDecoder } from '../worker/protocol.ts';
import { profileMode, sameProfileContext, type ProcessingProfile } from './profiles.ts';

export type FileStatus = 'loading' | 'ready' | 'error';

export interface ImageItem {
  id: string;
  file: File;
  /** Editable base name without extension. */
  name: string;
  status: FileStatus;
  error?: { key: TextKey; params?: Record<string, string | number> };
  width: number;
  height: number;
  thumbUrl?: string;
  /** HEIC only: which decoder produced the pixels. */
  decoder?: HeicDecoder;
  overrides: Partial<OutputSettings>;
  adjust: Adjustments;
}

export type Scope = 'all' | 'one';
export const DEVICE_OUTPUT_MODES = [CROSSPOINT_SLEEP_METHOD, CROSSPOINT_OVERLAY_METHOD, NICKEL_SCREENSAVER_METHOD] as const;
export type OutputMode = 'standard' | (typeof DEVICE_OUTPUT_MODES)[number];

const MODE_SETTINGS = {
  [CROSSPOINT_SLEEP_METHOD]: ['fit', 'background', 'autoTone', 'brightness', 'contrast', 'invert', 'dither'],
  [CROSSPOINT_OVERLAY_METHOD]: ['fit'],
  [NICKEL_SCREENSAVER_METHOD]: ['fit'],
} as const satisfies Record<Exclude<OutputMode, 'standard'>, readonly (keyof OutputSettings)[]>;

export interface Workspace {
  images: ImageItem[];
  selectedId: string | null;
  deviceId: string | null;
  methodId: string | null;
  outputMode: OutputMode;
  batch: OutputSettings;
  scope: Scope;
}

export interface AppState extends Workspace {
  query: string;
  brands: Brand[];
  colorFilter: 'any' | 'color' | 'grayscale';
}

export const DEFAULT_DEVICE = 'xteink-x4';

export const initialState: AppState = {
  images: [],
  selectedId: null,
  deviceId: DEFAULT_DEVICE,
  methodId: null,
  outputMode: 'standard',
  batch: DEFAULT_SETTINGS,
  scope: 'all',
  query: '',
  brands: [],
  colorFilter: 'any',
};

export type Action =
  | { type: 'addImages'; items: ImageItem[] }
  | { type: 'restoreWorkspace'; workspace: Workspace }
  | { type: 'updateImage'; id: string; patch: Partial<ImageItem> }
  | { type: 'removeImage'; id: string }
  | { type: 'removeAll' }
  | { type: 'select'; id: string | null }
  | { type: 'selectDevice'; id: string | null }
  | { type: 'selectMethod'; id: string | null }
  | { type: 'setOutputMode'; mode: OutputMode }
  | { type: 'setScope'; scope: Scope }
  | { type: 'setSettings'; patch: Partial<OutputSettings> }
  | { type: 'applyProfile'; profile: ProcessingProfile }
  | { type: 'resetOverrides'; id: string }
  | { type: 'setAdjust'; id: string; patch: Partial<Adjustments> }
  | { type: 'resetAdjust'; id: string }
  | { type: 'setQuery'; query: string }
  | { type: 'toggleBrand'; brand: Brand }
  | { type: 'setColorFilter'; value: AppState['colorFilter'] }
  | { type: 'clearFilters' };

export function effectiveSettings(state: Pick<AppState, 'batch' | 'outputMode'>, item: ImageItem | undefined): OutputSettings {
  const settings = item ? { ...state.batch, ...item.overrides } : state.batch;
  return state.outputMode === CROSSPOINT_SLEEP_METHOD
    ? { ...settings, target: 'device', format: 'bmp2', colorMode: 'grayscale', levels: 4 }
    : settings;
}

export function hasOverrides(item: ImageItem, mode: OutputMode): boolean {
  return mode === 'standard'
    ? Object.keys(item.overrides).length > 0
    : MODE_SETTINGS[mode].some((key) => item.overrides[key] !== undefined);
}

function availableMode(deviceId: string | null, mode: OutputMode): OutputMode {
  if (mode === 'standard') return mode;
  return deviceId && getDevice(deviceId)?.install.includes(mode) ? mode : 'standard';
}

function patchImage(state: AppState, id: string, fn: (item: ImageItem) => ImageItem): AppState {
  return { ...state, images: state.images.map((i) => (i.id === id ? fn(i) : i)) };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'addImages': {
      const images = [...state.images, ...action.items];
      return { ...state, images, selectedId: state.selectedId ?? action.items[0]?.id ?? null };
    }
    case 'restoreWorkspace':
      return { ...state, ...action.workspace };
    case 'updateImage':
      return patchImage(state, action.id, (i) => ({ ...i, ...action.patch }));
    case 'removeImage': {
      const index = state.images.findIndex((i) => i.id === action.id);
      const images = state.images.filter((i) => i.id !== action.id);
      let selectedId = state.selectedId;
      if (selectedId === action.id) selectedId = images[Math.min(index, images.length - 1)]?.id ?? null;
      return { ...state, images, selectedId, scope: images.length ? state.scope : 'all' };
    }
    case 'removeAll':
      return { ...state, images: [], selectedId: null, scope: 'all' };
    case 'select':
      return { ...state, selectedId: action.id };
    case 'selectDevice':
      return {
        ...state,
        deviceId: action.id,
        methodId: null,
        outputMode: availableMode(action.id, state.outputMode),
        batch: action.id ? { ...state.batch, target: 'device' } : { ...state.batch, target: 'custom' },
      };
    case 'selectMethod': {
      const mode = DEVICE_OUTPUT_MODES.find((id) => id === action.id);
      return mode
        ? { ...state, outputMode: availableMode(state.deviceId, mode) }
        : { ...state, methodId: action.id, outputMode: 'standard' };
    }
    case 'setOutputMode':
      return { ...state, outputMode: availableMode(state.deviceId, action.mode) };
    case 'setScope':
      return { ...state, scope: action.scope };
    case 'setSettings': {
      if (state.scope === 'one' && state.selectedId) {
        return patchImage(state, state.selectedId, (i) => ({ ...i, overrides: { ...i.overrides, ...action.patch } }));
      }
      return { ...state, batch: { ...state.batch, ...action.patch } };
    }
    case 'applyProfile': {
      const { profile } = action;
      if (!sameProfileContext({ deviceId: state.deviceId, outputMode: profileMode(state.outputMode) }, profile)) return state;
      if (state.outputMode === CROSSPOINT_SLEEP_METHOD && profile.outputMode === 'standard') {
        const { settings } = profile;
        const patch = Object.fromEntries(MODE_SETTINGS[CROSSPOINT_SLEEP_METHOD].map((key) => [key, settings[key]]));
        return { ...state, batch: { ...state.batch, ...patch } };
      }
      return { ...state, batch: { ...state.batch, ...profile.settings } };
    }
    case 'resetOverrides':
      return patchImage(state, action.id, (i) => {
        if (state.outputMode === 'standard') return { ...i, overrides: {} };
        const overrides = { ...i.overrides };
        for (const key of MODE_SETTINGS[state.outputMode]) delete overrides[key];
        return { ...i, overrides };
      });
    case 'setAdjust':
      return patchImage(state, action.id, (i) => ({ ...i, adjust: { ...i.adjust, ...action.patch } }));
    case 'resetAdjust':
      return patchImage(state, action.id, (i) => ({ ...i, adjust: DEFAULT_ADJUST }));
    case 'setQuery':
      return { ...state, query: action.query };
    case 'toggleBrand': {
      const has = state.brands.includes(action.brand);
      return { ...state, brands: has ? state.brands.filter((b) => b !== action.brand) : [...state.brands, action.brand] };
    }
    case 'setColorFilter':
      return { ...state, colorFilter: action.value };
    case 'clearFilters':
      return { ...state, query: '', brands: [], colorFilter: 'any' };
  }
}
