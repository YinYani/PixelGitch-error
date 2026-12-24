import { normalizeSettings, type Settings } from './settings';

const USER_PRESETS_KEY = 'pixelgitch-error.userPresets.v1';
const MAX_PRESETS = 50;

export interface UserPreset {
  name: string;
  settings: Settings;
}

/** Loads saved user presets, ignoring corrupted storage or invalid entries. */
export function loadUserPresets(): UserPreset[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(USER_PRESETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: UserPreset[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 60) : '';
      if (!name || seen.has(name)) continue;
      const settings = normalizeSettings(rec.settings);
      if (!settings) continue;
      seen.add(name);
      out.push({ name, settings });
      if (out.length >= MAX_PRESETS) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Saves presets; storage failures are non-fatal (session-only presets). */
export function persistUserPresets(list: UserPreset[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(list.slice(0, MAX_PRESETS)));
  } catch {
    // Storage may be blocked or full.
  }
}
