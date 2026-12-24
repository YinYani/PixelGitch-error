import { create } from 'zustand';
import {
  BACKGROUND_DEFAULTS,
  BACKGROUND_SEED_MAX,
  nextBackgroundSeed,
  normalizeBackgroundParams,
  randomizeBackgroundParams,
  type BackgroundParams,
  type BackgroundStyle,
} from '../engine/background';
import type { TextKey } from '../i18n';
import {
  BACKGROUND_HISTORY_LIMIT,
  backgroundHistoryKey,
  loadBackgroundHistory,
  newBackgroundHistoryId,
  persistBackgroundHistory,
  type BackgroundHistoryEntry,
} from './backgroundHistory';
import type { ExportFormat } from './ui';

interface BackgroundPreset {
  name: TextKey;
  params: BackgroundParams;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  {
    name: 'Midnight Petals',
    params: { style: 'crystal', density: 62, hue: 58, grain: 24, seamless: false, seed: 1337 },
  },
  {
    name: 'Lavender Haze',
    params: { style: 'haze', density: 48, hue: 34, grain: 30, seamless: true, seed: 4242 },
  },
  {
    name: 'Neon Grid',
    params: { style: 'liquid', density: 72, hue: 62, grain: 18, seamless: true, seed: 9001 },
  },
  {
    name: 'Acid Circuit',
    params: { style: 'circuit', density: 66, hue: 44, grain: 22, seamless: false, seed: 777 },
  },
  {
    name: 'Soft Horizon',
    params: { style: 'spectral', density: 38, hue: 40, grain: 16, seamless: true, seed: 2026 },
  },
  {
    name: 'Ashen Collapse',
    params: { style: 'apocalypse', density: 72, hue: 30, grain: 28, seamless: false, seed: 666 },
  },
  {
    name: 'Heat Death',
    params: { style: 'entropy', density: 55, hue: 65, grain: 22, seamless: false, seed: 404 },
  },
  {
    name: 'Sulfur Surge',
    params: { style: 'cataclysm', density: 80, hue: 50, grain: 35, seamless: true, seed: 7777 },
  },
  {
    name: 'Event Horizon',
    params: { style: 'void', density: 68, hue: 45, grain: 18, seamless: false, seed: 999 },
  },
];

export const BACKGROUND_STYLE_KEYS: Record<BackgroundStyle, TextKey> = {
  spectral: 'Spectral Drift',
  liquid: 'Liquid Grid',
  crystal: 'Crystal Bloom',
  haze: 'Violet Haze',
  circuit: 'Pink Circuit',
  monolith: 'Monolith',
  apocalypse: 'Apocalypse',
  entropy: 'Entropy',
  cataclysm: 'Cataclysm',
  void: 'Void',
};

interface BackgroundResolution {
  label: TextKey;
  width: number;
  height: number;
}

export const BACKGROUND_RESOLUTIONS: BackgroundResolution[] = [
  { label: '1920×1080', width: 1920, height: 1080 },
  { label: '2560×1440', width: 2560, height: 1440 },
  { label: '3840×2160', width: 3840, height: 2160 },
  { label: '1080×1920', width: 1080, height: 1920 },
  { label: '1080×1080', width: 1080, height: 1080 },
];

interface BackgroundState {
  params: BackgroundParams;
  width: number;
  height: number;
  format: ExportFormat;
  quality: number;
  exporting: boolean;
  history: BackgroundHistoryEntry[];
  setParams: (patch: Partial<BackgroundParams>) => void;
  setSize: (width: number, height: number) => void;
  setFormat: (format: ExportFormat) => void;
  setQuality: (quality: number) => void;
  setExporting: (exporting: boolean) => void;
  applyPreset: (name: string) => void;
  randomizeBackground: () => void;
  recordHistory: (params: BackgroundParams, width: number, height: number) => void;
  restoreHistory: (id: string) => boolean;
  deleteHistory: (id: string) => void;
  clearHistory: () => void;
}

export const useBackground = create<BackgroundState>((set, get) => {
  const addHistory = (rawParams: BackgroundParams, rawWidth: number, rawHeight: number) => {
    const params = normalizeBackgroundParams(rawParams);
    params.seed = Math.max(0, Math.min(BACKGROUND_SEED_MAX, Math.floor(params.seed)));
    const width = Number.isFinite(rawWidth) ? Math.max(1, Math.floor(rawWidth)) : get().width;
    const height = Number.isFinite(rawHeight) ? Math.max(1, Math.floor(rawHeight)) : get().height;
    const history = get().history;
    const key = backgroundHistoryKey(params, width, height);
    if (history.some((entry) => backgroundHistoryKey(entry.params, entry.width, entry.height) === key)) return;
    const entry: BackgroundHistoryEntry = {
      id: newBackgroundHistoryId(),
      createdAt: Date.now(),
      params,
      width,
      height,
    };
    const next = [entry, ...history].slice(0, BACKGROUND_HISTORY_LIMIT);
    persistBackgroundHistory(next);
    set({ history: next });
  };

  return {
    params: { ...BACKGROUND_DEFAULTS },
    width: 1920,
    height: 1080,
    format: 'png',
    quality: 92,
    exporting: false,
    history: loadBackgroundHistory(),
    setParams: (patch) =>
      set((s) => {
        const next = { ...s.params, ...patch };
        // Keep params within the documented ranges even for programmatic edits.
        next.density = Math.max(0, Math.min(100, Number.isFinite(next.density) ? next.density : 0));
        next.hue = Math.max(0, Math.min(100, Number.isFinite(next.hue) ? next.hue : 0));
        next.grain = Math.max(0, Math.min(100, Number.isFinite(next.grain) ? next.grain : 0));
        next.seed = Math.max(0, Math.min(BACKGROUND_SEED_MAX, Math.floor(Number.isFinite(next.seed) ? next.seed : 0)));
        return { params: next };
      }),
    setSize: (width, height) => set({ width, height }),
    setFormat: (format) => set({ format }),
    setQuality: (quality) => set({ quality: Math.max(10, Math.min(100, quality)) }),
    setExporting: (exporting) => set({ exporting }),
    applyPreset: (name) => {
      const preset = BACKGROUND_PRESETS.find((p) => p.name === name);
      if (!preset) return;
      const params = normalizeBackgroundParams(preset.params);
      const cur = get();
      set({ params });
      addHistory(params, cur.width, cur.height);
    },
    randomizeBackground: () => {
      const cur = get();
      // Every click takes a fresh seed; the displayed seed fully defines the new combo.
      const params = randomizeBackgroundParams(nextBackgroundSeed(cur.params.seed, Math.random()));
      set({ params });
      addHistory(params, cur.width, cur.height);
    },
    recordHistory: (params, width, height) => addHistory(params, width, height),
    restoreHistory: (id) => {
      const entry = get().history.find((item) => item.id === id);
      if (!entry) return false;
      set({
        params: { ...entry.params },
        width: entry.width,
        height: entry.height,
      });
      return true;
    },
    deleteHistory: (id) => {
      const history = get().history.filter((entry) => entry.id !== id);
      if (history.length === get().history.length) return;
      persistBackgroundHistory(history);
      set({ history });
    },
    clearHistory: () => {
      persistBackgroundHistory([]);
      set({ history: [] });
    },
  };
});
