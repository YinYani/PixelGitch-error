import {
  BACKGROUND_SEED_MAX,
  BACKGROUND_STYLES,
  backgroundSignature,
  normalizeBackgroundParams,
  type BackgroundParams,
  type BackgroundStyle,
} from '../engine/background';

/** New key: existing preset/settings keys are left untouched. */
const BACKGROUND_HISTORY_KEY = 'pixelgitch-error.backgroundHistory.v1';
export const BACKGROUND_HISTORY_LIMIT = 24;
const MAX_DIMENSION = 16384;

export interface BackgroundHistoryEntry {
  id: string;
  createdAt: number;
  params: BackgroundParams;
  width: number;
  height: number;
}

let idSequence = 0;

export function newBackgroundHistoryId(now = Date.now()): string {
  idSequence = (idSequence + 1) % 1_000_000;
  return `bgh-${now.toString(36)}-${idSequence.toString(36)}`;
}

export function backgroundHistoryKey(params: Partial<BackgroundParams>, width: number, height: number): string {
  return `${backgroundSignature(params)}@${width}x${height}`;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function normalizeStoredParams(raw: unknown): BackgroundParams | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.style !== 'string' || !(BACKGROUND_STYLES as readonly string[]).includes(rec.style)) return null;
  if (!isFiniteNumber(rec.density) || !isFiniteNumber(rec.hue) || !isFiniteNumber(rec.grain) || !isFiniteNumber(rec.seed)) {
    return null;
  }
  return normalizeBackgroundParams({
    style: rec.style as BackgroundStyle,
    density: Math.max(0, Math.min(100, rec.density)),
    hue: Math.max(0, Math.min(100, rec.hue)),
    grain: Math.max(0, Math.min(100, rec.grain)),
    seamless: rec.seamless === true,
    seed: Math.max(0, Math.min(BACKGROUND_SEED_MAX, Math.floor(rec.seed))),
  });
}

function normalizeDimension(raw: unknown): number | null {
  if (!isFiniteNumber(raw)) return null;
  const n = Math.floor(raw);
  return n >= 1 && n <= MAX_DIMENSION ? n : null;
}

/**
 * Loads persisted background history. Corrupted JSON, blocked storage, invalid
 * entries and duplicates are ignored instead of throwing.
 */
export function loadBackgroundHistory(): BackgroundHistoryEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(BACKGROUND_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: BackgroundHistoryEntry[] = [];
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 80) : '';
      if (!id || seenIds.has(id)) continue;
      const params = normalizeStoredParams(rec.params);
      if (!params) continue;
      const width = normalizeDimension(rec.width);
      const height = normalizeDimension(rec.height);
      if (!width || !height) continue;
      const createdAt = isFiniteNumber(rec.createdAt) && rec.createdAt >= 0 ? Math.floor(rec.createdAt) : 0;
      const key = backgroundHistoryKey(params, width, height);
      if (seenKeys.has(key)) continue;
      seenIds.add(id);
      seenKeys.add(key);
      out.push({ id, createdAt, params, width, height });
      if (out.length >= BACKGROUND_HISTORY_LIMIT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Persists only compact metadata/params (no thumbnails or data URLs). */
export function persistBackgroundHistory(entries: BackgroundHistoryEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const compact = entries.slice(0, BACKGROUND_HISTORY_LIMIT).map((entry) => ({
      id: entry.id,
      createdAt: entry.createdAt,
      width: entry.width,
      height: entry.height,
      params: {
        style: entry.params.style,
        density: entry.params.density,
        hue: entry.params.hue,
        grain: entry.params.grain,
        seamless: entry.params.seamless,
        seed: entry.params.seed,
      },
    }));
    localStorage.setItem(BACKGROUND_HISTORY_KEY, JSON.stringify(compact));
  } catch {
    // Storage may be blocked or full; history still works for this session.
  }
}
