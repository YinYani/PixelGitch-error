import { create } from 'zustand';
import { createLayer, type Layer } from '../gif/layers';
import type { Settings } from './settings';

interface GifSettings {
  fps: number;
  /** Seconds. */
  duration: number;
  /** Long side of the GIF in pixels. */
  longSide: number;
  quality: number;
  loop: boolean;
  /** 0 = forever. */
  loopCount: number;
  /** null keeps transparency. */
  matte: string | null;
  seed: number;
}

export const GIF_LIMITS = {
  fps: { min: 1, max: 50 },
  duration: { min: 0.1, max: 20 },
  frames: { min: 2, max: 240 },
  longSide: { min: 16, max: 1920 },
  quality: { min: 1, max: 100 },
  loopCount: { min: 0, max: 1000 },
} as const;

/** Phones get a smaller GIF to begin with: it is drawn faster and takes less memory. */
const startSide = () => (typeof window !== 'undefined' && window.innerWidth < 600 ? 480 : 720);

const clamp = (v: number, { min, max }: { min: number; max: number }) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

export function frameCount(s: Pick<GifSettings, 'fps' | 'duration'>): number {
  return clamp(Math.round(s.fps * s.duration), GIF_LIMITS.frames);
}

interface GifState {
  /** In render order: each layer works on the ones before it. */
  layers: Layer[];
  selected: string | null;
  settings: GifSettings;
  toggle: (kind: Layer['kind'], ref: string) => void;
  select: (uid: string) => void;
  update: (uid: string, patch: Partial<Layer>) => void;
  setParam: (uid: string, key: string, value: number) => void;
  move: (uid: string, step: -1 | 1) => void;
  remove: (uid: string) => void;
  clear: () => void;
  /** Adds the effects switched on in the editor, with their parameters. */
  importEditor: (editor: Settings) => void;
  set: (patch: Partial<GifSettings>) => void;
  setFrames: (frames: number) => void;
}

export const useGif = create<GifState>((set, get) => ({
  layers: [],
  selected: null,
  settings: { fps: 12, duration: 2, longSide: startSide(), quality: 80, loop: true, loopCount: 0, matte: null, seed: 1337 },
  toggle: (kind, ref) => {
    const found = get().layers.find((l) => l.kind === kind && l.ref === ref);
    if (found) get().remove(found.uid);
    else {
      const layer = createLayer(kind, ref);
      set({ layers: [...get().layers, layer], selected: layer.uid });
    }
  },
  select: (selected) => set({ selected }),
  update: (uid, patch) => set({ layers: get().layers.map((l) => (l.uid === uid ? { ...l, ...patch } : l)) }),
  setParam: (uid, key, value) =>
    set({ layers: get().layers.map((l) => (l.uid === uid ? { ...l, params: { ...l.params, [key]: value } } : l)) }),
  move: (uid, step) => {
    const layers = [...get().layers];
    const i = layers.findIndex((l) => l.uid === uid);
    const j = i + step;
    if (i < 0 || j < 0 || j >= layers.length) return;
    [layers[i], layers[j]] = [layers[j], layers[i]];
    set({ layers });
  },
  remove: (uid) => {
    const layers = get().layers.filter((l) => l.uid !== uid);
    set({ layers, selected: get().selected === uid ? (layers.at(-1)?.uid ?? null) : get().selected });
  },
  clear: () => set({ layers: [], selected: null }),
  importEditor: (editor) => {
    const have = new Set(
      get()
        .layers.filter((l) => l.kind === 'effect')
        .map((l) => l.ref),
    );
    const added = Object.entries(editor.effects)
      .filter(([id, st]) => st.enabled && !have.has(id))
      .map(([id, st]) => createLayer('effect', id, { params: { ...st.params } }));
    if (!added.length) return;
    set({ layers: [...get().layers, ...added], selected: added[0].uid });
  },
  set: (patch) => {
    const next = { ...get().settings, ...patch };
    for (const key of ['fps', 'duration', 'longSide', 'quality', 'loopCount'] as const) {
      next[key] = clamp(next[key], GIF_LIMITS[key]);
    }
    set({ settings: next });
  },
  setFrames: (frames) => {
    const count = Math.round(clamp(frames, GIF_LIMITS.frames));
    get().set({ duration: count / get().settings.fps });
  },
}));
