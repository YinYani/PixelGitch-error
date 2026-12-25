import { create } from 'zustand';
import { createLayer, restoreLayer, type Layer } from '../gif/layers';
import type { GifSource } from '../gif/source';
import type { Settings } from './settings';
import { registerPart } from './works';

export interface GifSettings {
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
  /** The part of the timeline that is played and saved, 0..1. */
  from: number;
  to: number;
}

export const GIF_LIMITS = {
  fps: { min: 1, max: 50 },
  duration: { min: 0.1, max: 60 },
  frames: { min: 4, max: 1000 },
  longSide: { min: 16, max: 1920 },
  quality: { min: 1, max: 100 },
  loopCount: { min: 0, max: 1000 },
} as const;

/** Phones get a smaller GIF to begin with: it is drawn faster and takes less memory. */
const startSide = () => (typeof window !== 'undefined' && window.innerWidth < 600 ? 480 : 720);

export const clamp = (v: number, { min, max }: { min: number; max: number }) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;

export function frameCount(s: Pick<GifSettings, 'fps' | 'duration'>): number {
  return clamp(Math.round(s.fps * s.duration), GIF_LIMITS.frames);
}

/** Lengths and numbers of frames that a GIF of this speed can have; more would be cut off without a word. */
export function lengthLimits(fps: number) {
  const { frames, duration } = GIF_LIMITS;
  const tenth = (seconds: number) => Math.ceil(seconds * 10 - 1e-9) / 10;
  return {
    duration: { min: tenth(Math.max(duration.min, frames.min / fps)), max: Math.min(duration.max, tenth(frames.max / fps)) },
    frames: { min: Math.max(frames.min, Math.ceil(duration.min * fps)), max: Math.min(frames.max, duration.max * fps) },
  };
}

/** The frames that are left after cutting: [first, end). At least two always stay. */
export function trimRange(s: Pick<GifSettings, 'fps' | 'duration' | 'from' | 'to'>): [first: number, end: number] {
  const count = frameCount(s);
  const first = Math.min(count - 2, Math.round(s.from * count));
  return [first, Math.min(count, Math.max(first + 2, Math.round(s.to * count)))];
}

interface GifState {
  /** In render order: each layer works on the ones before it. */
  layers: Layer[];
  selected: string | null;
  /** Unticked effects, so that ticking one again brings its settings back. */
  shelf: Layer[];
  settings: GifSettings;
  /** The length of a moving picture was already taken over. */
  timed: boolean;
  /** A GIF is being saved. */
  saving: boolean;
  /** Adds a layer or takes it away; `start` changes the settings a new one begins with. */
  toggle: (kind: Layer['kind'], ref: string, start?: Partial<Layer>) => void;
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

const defaultGif = (): Pick<GifState, 'layers' | 'selected' | 'shelf' | 'settings' | 'timed'> => ({
  layers: [],
  selected: null,
  shelf: [],
  settings: { fps: 12, duration: 2, longSide: startSide(), quality: 80, loop: true, loopCount: 0, matte: null, seed: 1337, from: 0, to: 1 },
  timed: false,
});

export const limited = (s: GifSettings): GifSettings => {
  const next = { ...s };
  for (const key of ['fps', 'duration', 'longSide', 'quality', 'loopCount'] as const) next[key] = clamp(next[key], GIF_LIMITS[key]);
  return next;
};

/** The GIF lasts as long as the moving picture it is made from. */
export function ownTiming({ durationMs, total }: Pick<GifSource, 'durationMs' | 'total'>): Pick<GifSettings, 'duration' | 'fps' | 'from' | 'to'> {
  const seconds = durationMs / 1000;
  return { duration: seconds, fps: Math.round(total / seconds), from: 0, to: 1 };
}

export const useGif = create<GifState>((set, get) => ({
  ...defaultGif(),
  saving: false,
  toggle: (kind, ref, start) => {
    const found = get().layers.find((l) => l.kind === kind && l.ref === ref);
    if (found) get().remove(found.uid);
    else {
      const same = (l: Layer) => l.kind === kind && l.ref === ref;
      const layer = get().shelf.find(same) ?? createLayer(kind, ref, start);
      set({ layers: [...get().layers, layer], shelf: get().shelf.filter((l) => !same(l)), selected: layer.uid });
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
    const gone = get().layers.filter((l) => l.uid === uid);
    const layers = get().layers.filter((l) => l.uid !== uid);
    set({ layers, shelf: [...get().shelf, ...gone], selected: get().selected === uid ? (layers.at(-1)?.uid ?? null) : get().selected });
  },
  clear: () => set({ layers: [], selected: null, shelf: [] }),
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
  set: (patch) => set({ settings: limited({ ...get().settings, ...patch }) }),
  setFrames: (frames) => {
    const count = Math.round(clamp(frames, GIF_LIMITS.frames));
    get().set({ duration: count / get().settings.fps });
  },
}));

export type GifWork = Pick<GifState, 'layers' | 'selected' | 'shelf' | 'settings' | 'timed'>;

/** Saved GIF settings checked against this version of the app. */
export function restoreGif(saved: GifWork | undefined): GifWork {
  const fresh = defaultGif();
  if (!saved) return fresh;
  const place = saved.layers.findIndex((l) => l.uid === saved.selected);
  const layers = saved.layers.map(restoreLayer);
  return {
    layers: layers.filter((l) => l !== null),
    selected: layers[place]?.uid ?? null,
    shelf: saved.shelf.map(restoreLayer).filter((l) => l !== null),
    settings: limited({ ...fresh.settings, ...saved.settings }),
    timed: saved.timed,
  };
}

registerPart<GifWork>('gif', {
  read: () => {
    const { layers, selected, shelf, settings, timed } = useGif.getState();
    return { layers, selected, shelf, settings, timed };
  },
  write: (saved) => useGif.setState(restoreGif(saved)),
  // A moving picture brings its own length; effects that are already in the picture are not applied again.
  pass: (work, to) => (to?.hasGifEffects ? defaultGif() : { ...work, timed: false }),
  watch: (changed) =>
    void useGif.subscribe(
      (now, old) => (now.layers !== old.layers || now.settings !== old.settings || now.shelf !== old.shelf) && changed(),
    ),
});
