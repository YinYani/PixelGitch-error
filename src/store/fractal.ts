import { create } from 'zustand';
import { isFractalId } from '../fractals/catalog';
import type { FractalPicture } from '../fractals/client';
import type { FractalChoice } from '../fractals/scene';
import type { ExportFormat } from './ui';

const FRACTAL_HISTORY_KEY = 'pixelgitch-error.fractalHistory.v1';
const FRACTAL_HISTORY_LIMIT = 24;
export const FRACTAL_SEED_MAX = 0x7fffffff;

interface FractalHistoryEntry {
  seed: number;
  fractal: FractalChoice;
  /** Width and height are part of the picture: the camera depends on the proportions. */
  width: number;
  height: number;
  /** Small JPEG as a data URL, about 2 KB. */
  thumb: string;
}

const randomFractalSeed = () => Math.floor(Math.random() * (FRACTAL_SEED_MAX + 1));

const normalizeFractalSeed = (v: number) => (Number.isFinite(v) ? Math.min(FRACTAL_SEED_MAX, Math.max(0, Math.floor(v))) : 0);

const sameEntry = (a: Omit<FractalHistoryEntry, 'thumb'>, b: Omit<FractalHistoryEntry, 'thumb'>) =>
  a.seed === b.seed && a.fractal === b.fractal && a.width === b.width && a.height === b.height;

function loadFractalHistory(): FractalHistoryEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FRACTAL_HISTORY_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const out: FractalHistoryEntry[] = [];
    for (const raw of parsed as Partial<FractalHistoryEntry>[]) {
      if (!raw || typeof raw !== 'object') continue;
      const { seed, fractal, width, height, thumb } = raw;
      const size = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 8192;
      if (typeof seed !== 'number' || normalizeFractalSeed(seed) !== seed || !size(width) || !size(height)) continue;
      if (fractal !== 'hybrid' && !isFractalId(fractal)) continue;
      const entry = { seed, fractal, width, height, thumb: typeof thumb === 'string' && thumb.startsWith('data:image/jpeg') ? thumb : '' };
      if (!out.some((e) => sameEntry(e, entry))) out.push(entry);
    }
    return out.slice(0, FRACTAL_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

function persist(history: FractalHistoryEntry[]): void {
  try {
    localStorage.setItem(FRACTAL_HISTORY_KEY, JSON.stringify(history));
  } catch {
    // Storage may be blocked or full; history still works for this session.
  }
}

interface FractalState {
  seed: number;
  fractal: FractalChoice;
  width: number;
  height: number;
  format: ExportFormat;
  quality: number;
  /** The last finished preview, kept so that switching tabs does not draw it again. */
  shown: { key: string; picture: FractalPicture } | null;
  history: FractalHistoryEntry[];
  /** A new random picture. */
  generate: () => void;
  set: (patch: Partial<Pick<FractalState, 'seed' | 'fractal' | 'width' | 'height' | 'format' | 'quality' | 'shown'>>) => void;
  remember: (entry: FractalHistoryEntry) => void;
  clearHistory: () => void;
}

export const useFractal = create<FractalState>((set, get) => ({
  // Another picture on every visit.
  seed: randomFractalSeed(),
  fractal: 'hybrid',
  width: 1920,
  height: 1080,
  format: 'png',
  quality: 92,
  shown: null,
  history: loadFractalHistory(),
  generate: () => {
    let seed = randomFractalSeed();
    while (seed === get().seed) seed = randomFractalSeed();
    set({ seed });
  },
  set: (patch) => set(patch.seed === undefined ? patch : { ...patch, seed: normalizeFractalSeed(patch.seed) }),
  remember: (entry) => {
    if (get().history.some((e) => sameEntry(e, entry))) return;
    const history = [entry, ...get().history].slice(0, FRACTAL_HISTORY_LIMIT);
    persist(history);
    set({ history });
  },
  clearHistory: () => {
    persist([]);
    set({ history: [] });
  },
}));
