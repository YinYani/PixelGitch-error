import type { ParamDef, Params } from '../effects/types';

/**
 * Unified parameter normalisation: every effect receives finite, in-range values
 * with defaults filled in. Keeps math predictable for presets, direct calls and
 * corrupted settings.
 */

function normalizeParamValue(def: Pick<ParamDef, 'min' | 'max' | 'value'>, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return def.value;
  return value < def.min ? def.min : value > def.max ? def.max : value;
}

export function normalizeParams(defs: readonly ParamDef[], params: Params | undefined): Params {
  const out: Params = {};
  for (const def of defs) {
    out[def.key] = normalizeParamValue(def, params?.[def.key]);
  }
  return out;
}
