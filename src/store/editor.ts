import { create } from 'zustand';
import { defaultCurve, type CurveKey, type CurvePoint } from '../engine/curves';
import { defaultSettings, normalizeSettings, type Settings } from './settings';
import { HYBRID_PRESETS, PRESETS } from './presets';
import { loadUserPresets, persistUserPresets, type UserPreset } from './userPresets';
import { EFFECTS } from '../effects/registry';
import { registerPart } from './works';

const HISTORY_LIMIT = 100;
/** Slider drags on the same control within this window collapse into one undo step. */
const COALESCE_MS = 700;

interface EditorState {
  settings: Settings;
  past: Settings[];
  future: Settings[];
  activePreset: string | null;
  lastKey: string | null;
  lastTime: number;
  userPresets: UserPreset[];
  setCurve: (key: CurveKey, points: CurvePoint[]) => void;
  resetCurve: (key: CurveKey) => void;
  resetCurves: () => void;
  importUserPresets: (presets: UserPreset[]) => number;
  setGlobal: (value: number) => void;
  setHybrid: (value: number) => void;
  setSeed: (value: number) => void;
  toggleEffect: (id: string) => void;
  toggleEffectLock: (id: string) => void;
  setParam: (id: string, key: string, value: number) => void;
  resetParam: (id: string, key: string) => void;
  reseed: () => void;
  randomize: () => void;
  applyPreset: (name: string) => void;
  applyUserPreset: (name: string) => void;
  saveUserPreset: (name: string) => boolean;
  deleteUserPreset: (name: string) => void;
  /** Everything back to the start: effects, parameters, distortion, seed. */
  reset: () => void;
  undo: () => void;
  redo: () => void;
}

const clampNumber = (v: number, min: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

/** Curves received from imported files go through the same normalisation as settings. */
function normalizeImported(settings: Settings): Settings {
  return normalizeSettings(settings) ?? defaultSettings();
}

export const useEditor = create<EditorState>((set, get) => {
  /** Replace settings, recording the previous ones for undo. */
  const commit = (next: Settings, key: string | null, activePreset: string | null = null) => {
    const st = get();
    const now = Date.now();
    const merge = key !== null && key === st.lastKey && now - st.lastTime < COALESCE_MS;
    set({
      settings: next,
      past: merge ? st.past : [...st.past, st.settings].slice(-HISTORY_LIMIT),
      future: [],
      activePreset,
      lastKey: key,
      lastTime: now,
    });
  };

  const edit = (key: string | null, fn: (s: Settings) => void) => {
    const next = structuredClone(get().settings);
    fn(next);
    commit(next, key);
  };

  return {
    settings: defaultSettings(),
    past: [],
    future: [],
    activePreset: null,
    lastKey: null,
    lastTime: 0,
    userPresets: loadUserPresets(),
    setCurve: (key, points) => {
      edit(`curve.${key}`, (s) => void (s.curves[key] = points.map((p) => ({ x: p.x, y: p.y }))));
    },
    resetCurve: (key) => edit(`curve.reset.${key}`, (s) => void (s.curves[key] = defaultCurve())),
    resetCurves: () =>
      edit('curves.reset', (s) => {
        for (const key of Object.keys(s.curves) as CurveKey[]) s.curves[key] = defaultCurve();
      }),
    importUserPresets: (incoming) => {
      const current = [...get().userPresets];
      let changed = 0;
      for (const entry of incoming) {
        const name = entry.name.trim().slice(0, 60);
        if (!name) continue;
        const normalized: UserPreset = { name, settings: normalizeImported(entry.settings) };
        const idx = current.findIndex((p) => p.name === name);
        if (idx >= 0) current[idx] = normalized;
        else current.unshift(normalized);
        changed++;
      }
      const trimmed = current.slice(0, 50);
      persistUserPresets(trimmed);
      set({ userPresets: trimmed });
      return changed;
    },
    setGlobal: (value) => edit('global', (s) => void (s.global = clampNumber(value, 0, 100))),
    setHybrid: (value) => edit('hybrid', (s) => void (s.hybrid = clampNumber(value, 0, 100))),
    setSeed: (value) => edit('seed', (s) => void (s.seed = Math.floor(clampNumber(value, 0, 0x7fffffff)))),
    toggleEffect: (id) => {
      if (!get().settings.effects[id]) return;
      edit(null, (s) => void (s.effects[id].enabled = !s.effects[id].enabled));
    },
    toggleEffectLock: (id) => {
      if (!get().settings.effects[id]) return;
      edit(null, (s) => void (s.effects[id].locked = !s.effects[id].locked));
    },
    setParam: (id, key, value) => {
      const def = EFFECTS.find((e) => e.id === id);
      const param = def?.params.find((p) => p.key === key);
      if (!def || !param || !get().settings.effects[id]) return;
      const normalized = clampNumber(value, param.min, param.max);
      edit(`${id}.${key}`, (s) => void (s.effects[id].params[key] = normalized));
    },
    resetParam: (id, key) => {
      const def = EFFECTS.find((e) => e.id === id);
      const param = def?.params.find((p) => p.key === key);
      if (!def || !param || !get().settings.effects[id]) return;
      edit(`reset.${id}.${key}`, (s) => void (s.effects[id].params[key] = param.value));
    },
    reseed: () => edit(null, (s) => void (s.seed = Math.floor(Math.random() * 1e9))),
    randomize: () => {
      const next = structuredClone(get().settings);
      // Randomize global and hybrid distortion
      next.global = Math.floor(Math.random() * 101);
      next.hybrid = Math.floor(Math.random() * 101);
      // Randomize seed
      next.seed = Math.floor(Math.random() * 1e9);
      // For each effect, randomly enable and set random params (skip locked effects)
      for (const effect of EFFECTS) {
        if (next.effects[effect.id].locked) continue; // Skip locked effects
        const enabled = Math.random() < 0.4; // ~40% chance to enable
        next.effects[effect.id].enabled = enabled;
        if (enabled) {
          for (const param of effect.params) {
            next.effects[effect.id].params[param.key] = Math.floor(Math.random() * (param.max - param.min + 1)) + param.min;
          }
        }
      }
      commit(next, 'randomize');
    },
    applyPreset: (name) => {
      const preset = [...PRESETS, ...HYBRID_PRESETS].find((p) => p.name === name);
      if (!preset) return;
      commit(preset.settings(), null, name);
    },
    applyUserPreset: (name) => {
      const preset = get().userPresets.find((p) => p.name === name);
      if (!preset) return;
      commit(structuredClone(preset.settings), null, name);
    },
    saveUserPreset: (rawName) => {
      const name = rawName.trim().slice(0, 60);
      if (!name) return false;
      const entry: UserPreset = { name, settings: structuredClone(get().settings) };
      const list = get().userPresets.filter((p) => p.name !== name);
      list.unshift(entry);
      const trimmed = list.slice(0, 50);
      persistUserPresets(trimmed);
      set({ userPresets: trimmed, activePreset: name });
      return true;
    },
    deleteUserPreset: (name) => {
      const list = get().userPresets.filter((p) => p.name !== name);
      persistUserPresets(list);
      set({
        userPresets: list,
        activePreset: get().activePreset === name ? null : get().activePreset,
      });
    },
    reset: () => commit(defaultSettings(), null),
    undo: () => {
      const { past, future, settings } = get();
      if (!past.length) return;
      set({ settings: past[past.length - 1], past: past.slice(0, -1), future: [settings, ...future], lastKey: null, activePreset: null });
    },
    redo: () => {
      const { past, future, settings } = get();
      if (!future.length) return;
      set({ settings: future[0], past: [...past, settings], future: future.slice(1), lastKey: null, activePreset: null });
    },
  };
});

registerPart<Pick<EditorState, 'settings'> & Partial<Pick<EditorState, 'past' | 'future'>>>('editor', {
  read: () => {
    const { settings, past, future } = useEditor.getState();
    return { settings, past, future };
  },
  write: (saved) =>
    useEditor.setState({
      settings: normalizeSettings(saved?.settings) ?? defaultSettings(),
      past: saved?.past ?? [],
      future: saved?.future ?? [],
      activePreset: null,
      lastKey: null,
    }),
  pass: ({ settings }) => ({ settings }),
  slim: ({ settings }) => ({ settings }),
  watch: (changed) => void useEditor.subscribe((now, old) => now.settings !== old.settings && changed()),
});
