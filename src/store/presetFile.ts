import type { TextKey } from '../i18n';
import { normalizeSettings, type Settings } from './settings';
import type { UserPreset } from './userPresets';

/**
 * Portable JSON preset files (user presets, curves included).
 *
 * Versioned envelope: `{ format, version: 1, presets: [{ name, settings }] }`.
 * Legacy files containing a bare array of `{ name, settings }` (the shape kept
 * in localStorage) are accepted for backward compatibility. Imported settings
 * pass through the same `normalizeSettings` as storage, so missing `curves`
 * default to neutral and out-of-range values are clamped.
 */
const PRESET_FILE_FORMAT = 'pixelgitch-error-presets';
const PRESET_FILE_VERSION = 1;
const PRESET_FILE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT = 50;

interface PresetFileV1 {
  format: typeof PRESET_FILE_FORMAT;
  version: typeof PRESET_FILE_VERSION;
  presets: { name: string; settings: Settings }[];
}

type PresetParseResult = { ok: true; presets: UserPreset[] } | { ok: false; error: TextKey };

export function serializePresetFile(presets: UserPreset[]): string {
  const file: PresetFileV1 = {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    presets: presets.slice(0, MAX_IMPORT).map((p) => ({ name: p.name, settings: p.settings })),
  };
  return JSON.stringify(file, null, 2);
}

function parsePresetFile(text: unknown): PresetParseResult {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'Invalid preset file' };
  if (text.length > PRESET_FILE_MAX_BYTES) return { ok: false, error: 'Invalid preset file' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Invalid preset file' };
  }

  let rawList: unknown;
  if (Array.isArray(parsed)) {
    // Legacy bare array (backward compatible import).
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    if (rec.format !== PRESET_FILE_FORMAT) return { ok: false, error: 'Invalid preset file' };
    if (typeof rec.version !== 'number' || !Number.isInteger(rec.version) || rec.version < 1) {
      return { ok: false, error: 'Invalid preset file' };
    }
    if (rec.version !== PRESET_FILE_VERSION) return { ok: false, error: 'Unsupported preset file version' };
    rawList = rec.presets;
  } else {
    return { ok: false, error: 'Invalid preset file' };
  }

  if (!Array.isArray(rawList)) return { ok: false, error: 'Invalid preset file' };
  if (rawList.length === 0) return { ok: false, error: 'No presets in file' };

  const out: UserPreset[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (out.length >= MAX_IMPORT) break;
    if (!item || typeof item !== 'object') return { ok: false, error: 'Invalid preset file' };
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== 'string') return { ok: false, error: 'Invalid preset file' };
    const name = rec.name.trim().slice(0, 60);
    if (!name) return { ok: false, error: 'Invalid preset file' };
    const settings = normalizeSettings(rec.settings);
    if (!settings) return { ok: false, error: 'Invalid preset file' };
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, settings });
  }
  if (out.length === 0) return { ok: false, error: 'No presets in file' };
  return { ok: true, presets: out };
}

/** Parses a browser File with a size guard (used by the panel import control). */
export async function readPresetFile(file: File): Promise<PresetParseResult> {
  try {
    if (file.size > PRESET_FILE_MAX_BYTES) return { ok: false, error: 'Invalid preset file' };
    const text = await file.text();
    return parsePresetFile(text);
  } catch {
    return { ok: false, error: 'Invalid preset file' };
  }
}
