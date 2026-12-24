import { EFFECTS } from '../effects/registry';
import { defaultCurves, normalizeCurves, type HybridCurves } from '../engine/curves';
import { normalizeParams } from '../engine/params';

export interface EffectState {
  enabled: boolean;
  locked: boolean;
  params: Record<string, number>;
}

export interface Settings {
  /** Global distortion 0–100; 50 = effects exactly as set. */
  global: number;
  /** Hybrid Distortion master 0–100; 0 = untouched, 100 = full hybrid transformation. */
  hybrid: number;
  seed: number;
  effects: Record<string, EffectState>;
  /** User-editable Hybrid Distortion coefficient curves (multiplier vs h). */
  curves: HybridCurves;
}

const DEFAULT_SEED = 1337;
const DEFAULT_GLOBAL = 50;
const DEFAULT_HYBRID = 50;

export function defaultSettings(): Settings {
  const effects: Record<string, EffectState> = {};
  for (const e of EFFECTS) {
    effects[e.id] = {
      enabled: false,
      locked: false,
      params: Object.fromEntries(e.params.map((p) => [p.key, p.value])),
    };
  }
  return { global: DEFAULT_GLOBAL, hybrid: DEFAULT_HYBRID, seed: DEFAULT_SEED, effects, curves: defaultCurves() };
}

/** Partial description used by presets: enabled effects with param overrides. */
export interface SettingsPatch {
  global: number;
  hybrid?: number;
  effects: Record<string, Record<string, number>>;
  /** Optional custom Hybrid Distortion coefficient curves. */
  curves?: HybridCurves;
}

function clamp(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < min ? min : v > max ? max : v;
}

export function settingsFromPatch(patch: SettingsPatch, seed = DEFAULT_SEED): Settings {
  const s = defaultSettings();
  s.global = clamp(patch.global, DEFAULT_GLOBAL, 0, 100);
  s.hybrid = clamp(patch.hybrid, DEFAULT_HYBRID, 0, 100);
  s.seed = clamp(seed, DEFAULT_SEED, 0, 0x7fffffff);
  if (patch.curves) s.curves = normalizeCurves(patch.curves);
  for (const [id, params] of Object.entries(patch.effects)) {
    const def = EFFECTS.find((e) => e.id === id);
    const e = s.effects[id];
    if (!def || !e) throw new Error(`Unknown effect in preset: ${id}`);
    e.enabled = true;
    Object.assign(e.params, params);
    e.params = normalizeParams(def.params, e.params);
  }
  return s;
}

/**
 * Validates and normalises untrusted settings (saved presets, storage).
 * Returns null when the shape is not an object at all.
 */
export function normalizeSettings(raw: unknown): Settings | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const s = defaultSettings();
  s.global = clamp(obj.global, DEFAULT_GLOBAL, 0, 100);
  s.hybrid = clamp(obj.hybrid, DEFAULT_HYBRID, 0, 100);
  s.seed = Math.floor(clamp(obj.seed, DEFAULT_SEED, 0, 0x7fffffff));
  s.curves = normalizeCurves(obj.curves);
  const effects = obj.effects;
  if (effects && typeof effects === 'object') {
    const fx = effects as Record<string, unknown>;
    for (const def of EFFECTS) {
      const rawState = fx[def.id];
      if (!rawState || typeof rawState !== 'object') continue;
      const st = rawState as Record<string, unknown>;
      const target = s.effects[def.id];
      target.enabled = st.enabled === true;
      target.locked = st.locked === true;
      const rawParams = st.params;
      if (rawParams && typeof rawParams === 'object') {
        target.params = normalizeParams(def.params, rawParams as Record<string, number>);
      }
    }
  }
  return s;
}
