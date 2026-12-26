import { create } from 'zustand';
import type { Ease } from '../video/curve';
import { newGen, type GenKind } from '../video/generate/kinds';
import { RU, useLang, type TextKey } from '../i18n';
import type { NewDrawn } from '../video/drawn';
import type { Exported, ExportSettings } from '../video/export';
import {
  addLayer,
  changeFps,
  changeSize,
  duplicateLayers,
  fitNested,
  removeLayers,
  replaceComp,
  sourceFrames,
  splitLayers,
} from '../video/edit';
import {
  copyKeys,
  keyFrames,
  keyRef,
  localFrame,
  pasteKeys,
  putValues,
  removeKeys,
  setKeys,
  switchKeys,
  valuesOf,
  limitsOf,
  type CopiedKeys,
  type KeyRef,
} from '../video/keys';
import {
  defaultValues,
  exactFps,
  findComp,
  holds,
  isLocked,
  LIMITS,
  newComp,
  newId,
  STILL_SECONDS,
  valueKeys,
  within,
  type Asset,
  type Composition,
  type Layer,
  type Project,
  type Track,
  type ValueKey,
} from '../video/model';

const HISTORY = 100;
/** Changes of the same thing within this time are one step back. */
const MERGE_MS = 900;

/** What the timeline shows: layers, keys of the selected ones, or the curves between the keys. */
export type TimelineView = 'layers' | 'keys' | 'curves';
export type SideTab = 'layer' | 'comp' | 'sound' | 'export';

/** What is being saved, or how it ended. It lives here so that another tab may be opened meanwhile. */
export type ExportState =
  | { status: 'idle' }
  | { status: 'busy'; label: TextKey; value: number | null; detail?: string; /** Seconds, once they can be judged. */ left?: number }
  | { status: 'done'; result: Exported; name: string }
  | { status: 'failed'; text: TextKey; detail?: string };

/** What is not part of the project but is found again when it is opened. */
export type View = Pick<VideoState, 'compId' | 'frame' | 'exportSettings'>;

interface VideoState {
  project: Project;
  /** The open composition. */
  compId: string;
  selected: string[];
  /** Frame under the playhead. */
  frame: number;
  playing: boolean;
  loop: boolean;
  snap: boolean;
  /** Timeline zoom, px for a second; null = everything is seen. */
  zoom: number | null;
  /** Share of the full size the preview is drawn in. */
  detail: number;
  side: SideTab;
  view: TimelineView;
  /** Selected keys. */
  keys: KeyRef[];
  copied: CopiedKeys;
  past: Project[];
  future: Project[];
  exportSettings: ExportSettings;
  exporting: ExportState;
  set: (patch: Partial<Pick<VideoState, 'playing' | 'loop' | 'snap' | 'zoom' | 'detail' | 'side' | 'view' | 'keys' | 'exporting'>>) => void;
  /** Changes the project. Calls with the same key that follow each other are undone together. */
  edit: (change: (p: Project) => Project, key?: string) => void;
  editComp: (change: (comp: Composition, p: Project) => Composition, key?: string) => void;
  undo: () => void;
  redo: () => void;
  seek: (frame: number) => void;
  openComp: (id: string) => void;
  addComp: (name: string) => void;
  removeComp: (id: string) => void;
  setComp: (patch: Partial<Pick<Composition, 'name' | 'width' | 'height' | 'fps' | 'length' | 'background'>>) => void;
  addAsset: (asset: Asset) => void;
  renameAsset: (id: string, name: string) => void;
  /** Also takes away the layers made from it. */
  removeAsset: (id: string) => void;
  /** Puts an asset, a composition, a colour, a text, a shape, an adjustment layer or a computed one with this name on the timeline; without `at` under the playhead. */
  place: (what: { assetId: string } | { compId: string } | { color: string; name: string } | { drawn: NewDrawn } | { adjust: string } | { gen: GenKind; name: string }, at?: { frame: number; trackId?: string }) => void;
  /** Selects a layer with its group; `add` = keep the others, or let go of it if it was selected. */
  select: (id: string | null, add?: boolean) => void;
  setLayers: (patch: Partial<Pick<Layer, 'name' | 'muted' | 'color' | 'blend'>>) => void;
  /** Sets values of the selected layers as they are under the playhead: animated ones get a key there. */
  setValues: (patch: Partial<Record<ValueKey, number>>, key?: string) => void;
  /** Puts or takes away keys of the selected layers under the playhead. */
  switchKeys: (values: readonly ValueKey[], on: boolean) => void;
  setKeys: (patch: { value?: number; ease?: Ease }) => void;
  removeKeys: () => void;
  copyKeys: () => void;
  pasteKeys: () => void;
  /** To the nearest key of the selected layers before or after the playhead. */
  goToKey: (way: -1 | 1) => void;
  /** Changes one layer in a way that may move others on its track. */
  editLayer: (id: string, change: (p: Project, comp: Composition, l: Layer) => Composition, key?: string) => void;
  setTrack: (id: string, patch: Partial<Pick<Track, 'locked' | 'hidden' | 'solo'>>) => void;
  split: () => void;
  duplicate: () => void;
  remove: () => void;
  group: (on: boolean) => void;
  toggleMarker: () => void;
  setExport: (patch: Partial<ExportSettings>) => void;
  /** Puts another project in place of this one; there is no way back to it. */
  load: (project: Project, view?: Partial<View>) => void;
}

export const currentComp = (s: Pick<VideoState, 'project' | 'compId'>): Composition => findComp(s.project, s.compId) ?? s.project.comps[0];

/** How much a picture has to shrink to be seen whole; small ones keep their size. */
const startScale = (comp: Composition, width: number, height: number) =>
  Math.min(100, (Math.min(comp.width / width, comp.height / height) || 1) * 100);

export const emptyProject = (): Project => ({ version: 1, assets: [], comps: [newComp(`${useLang.getState().lang === 'ru' ? RU.Composition : 'Composition'} 1`)] });
export const EXPORT_START: ExportSettings = { format: 'mp4', size: 100, fps: 0, quality: 60, from: 0, to: 0, sound: true, soundRate: 192 };
const first = emptyProject();
let lastKey: string | undefined;
let lastAt = 0;

export const useVideo = create<VideoState>((set, get) => {
  /** After undo or a deletion the open composition and the selection may be gone. */
  const settle = (project: Project): Partial<VideoState> => {
    const comp = findComp(project, get().compId) ?? project.comps[0];
    const ids = new Set(comp.layers.map((l) => l.id));
    const { keys } = get();
    const before = findComp(get().project, comp.id);
    // With other frames per second the playhead stays at its moment.
    const k = before && before.fps !== comp.fps ? exactFps(comp.fps) / exactFps(before.fps) : 1;
    const there = new Set(
      keys.length ? comp.layers.flatMap((l) => valueKeys(l).flatMap((v) => (l.keys?.[v] ?? []).map((k) => keyRef(l, v, k)))) : [],
    );
    return {
      project,
      compId: comp.id,
      selected: get().selected.filter((id) => ids.has(id)),
      keys: keys.length ? keys.filter((x) => there.has(x)) : keys,
      frame: Math.min(Math.round(get().frame * k), comp.length - 1),
    };
  };
  const chosen = () => new Set(get().selected);
  /** Changes the selected layers, but not those on locked tracks. */
  const changeChosen = (change: (l: Layer, p: Project) => Layer, key?: string) => {
    const ids = chosen();
    get().editComp((c, p) => {
      const free = new Set(c.layers.filter((l) => ids.has(l.id) && !isLocked(c, l)));
      return free.size ? { ...c, layers: c.layers.map((l) => (free.has(l) ? change(l, p) : l)) } : c;
    }, key);
  };
  return {
    project: first,
    compId: first.comps[0].id,
    selected: [],
    frame: 0,
    playing: false,
    loop: false,
    snap: true,
    zoom: null,
    detail: typeof window !== 'undefined' && window.innerWidth < 1024 ? 0.5 : 1,
    side: 'comp',
    view: 'layers',
    keys: [],
    copied: [],
    past: [],
    future: [],
    exportSettings: EXPORT_START,
    exporting: { status: 'idle' },
    set: (patch) => set(patch),
    edit: (change, key) => {
      const { project, past } = get();
      const next = change(project);
      if (next === project) return;
      const now = performance.now();
      const joined = key !== undefined && key === lastKey && now - lastAt < (key.startsWith('drag') ? Infinity : MERGE_MS);
      lastKey = key;
      lastAt = now;
      set({ ...settle(next), past: joined ? past : [...past.slice(1 - HISTORY), project], future: [] });
    },
    editComp: (change, key) =>
      get().edit((p) => {
        const comp = currentComp(get());
        const next = change(comp, p);
        return next === comp ? p : fitNested(replaceComp(p, next), next.id);
      }, key),
    undo: () => {
      const { past, future, project } = get();
      if (!past.length) return;
      lastKey = undefined;
      set({ ...settle(past.at(-1)!), past: past.slice(0, -1), future: [project, ...future] });
    },
    redo: () => {
      const { past, future, project } = get();
      if (!future.length) return;
      lastKey = undefined;
      set({ ...settle(future[0]), past: [...past, project], future: future.slice(1) });
    },
    seek: (frame) => set({ frame: Math.round(within(frame, { min: 0, max: currentComp(get()).length - 1 })) }),
    openComp: (compId) => {
      if (compId !== get().compId) set({ compId, selected: [], keys: [], frame: 0, playing: false, zoom: null });
    },
    addComp: (name) => {
      const { width, height, fps } = currentComp(get());
      const comp = newComp(name, { width, height, fps, length: Math.round(10 * exactFps(fps)) });
      get().edit((p) => ({ ...p, comps: [...p.comps, comp] }));
      get().openComp(comp.id);
      set({ side: 'comp' });
    },
    removeComp: (id) => {
      if (get().project.comps.length < 2) return;
      set({ playing: false });
      get().edit((p) => {
        const comps = p.comps.filter((c) => c.id !== id);
        return { ...p, comps: comps.map((c) => dropLayers(c, (l) => l.compId === id)) };
      });
    },
    setComp: (patch) =>
      get().editComp(
        (comp) => {
          let next = comp;
          if (patch.fps && patch.fps !== comp.fps) next = changeFps(next, patch.fps);
          const width = Math.round(within(patch.width ?? next.width, LIMITS.side));
          const height = Math.round(within(patch.height ?? next.height, LIMITS.side));
          if (width !== next.width || height !== next.height) next = changeSize(next, width, height);
          if (patch.length) next = { ...next, length: Math.max(1, Math.round(patch.length)) };
          if (patch.name !== undefined) next = { ...next, name: patch.name };
          if (patch.background !== undefined) next = { ...next, background: patch.background };
          return next;
        },
        `comp:${Object.keys(patch).join()}`,
      ),
    addAsset: (asset) => get().edit((p) => ({ ...p, assets: [...p.assets, asset] })),
    renameAsset: (id, name) =>
      get().edit((p) => ({ ...p, assets: p.assets.map((a) => (a.id === id ? { ...a, name } : a)) }), `rename:${id}`),
    removeAsset: (id) =>
      get().edit((p) => ({
        ...p,
        assets: p.assets.filter((a) => a.id !== id),
        comps: p.comps.map((c) => dropLayers(c, (l) => l.assetId === id)),
      })),
    place: (what, at) => {
      const { project, frame } = get();
      const comp = currentComp(get());
      const fps = exactFps(comp.fps);
      const base = { id: newId(), start: Math.max(0, Math.round(at?.frame ?? frame)), offset: 0, muted: false };
      const still = Math.round(STILL_SECONDS * fps);
      const values = defaultValues(comp.width / 2, comp.height / 2);
      let layer: Omit<Layer, 'trackId'>;
      if ('color' in what) layer = { ...base, kind: 'solid', name: what.name, color: what.color, length: still, values };
      else if ('drawn' in what) layer = { ...base, ...what.drawn, length: still, values: { ...values, ...what.drawn.values } };
      else if ('adjust' in what) layer = { ...base, kind: 'adjust', name: what.adjust, length: still, values };
      else if ('gen' in what) {
        const { gen, values: own } = newGen(what.gen);
        layer = { ...base, kind: what.gen, name: what.name, gen, length: still, values: { ...values, ...own } };
      } else if ('compId' in what) {
        const inner = findComp(project, what.compId);
        if (!inner || holds(project, inner.id, comp.id)) return;
        const scale = startScale(comp, inner.width, inner.height);
        const source = { kind: 'comp' as const, compId: inner.id, offset: 0 };
        const length = sourceFrames(project, comp, source);
        layer = { ...base, ...source, name: inner.name, length, values: { ...values, scaleX: scale, scaleY: scale } };
      } else {
        const asset = project.assets.find((a) => a.id === what.assetId);
        if (!asset) return;
        // A video fills the frame; a small picture is not blown up.
        const whole = asset.width ? Math.min(comp.width / asset.width, comp.height / asset.height) * 100 : 100;
        const scale = asset.kind === 'video' ? whole : Math.min(100, whole);
        const source = { kind: asset.kind, assetId: asset.id, offset: 0 };
        const timed = asset.kind === 'video' || asset.kind === 'audio';
        const length = timed
          ? sourceFrames(project, comp, source)
          : asset.kind === 'gif'
            ? Math.max(1, Math.round(Math.max(asset.duration, 1) * fps))
            : still;
        layer = { ...base, ...source, name: asset.name, length, values: { ...values, scaleX: scale, scaleY: scale } };
      }
      get().editComp((c) => {
        const next = addLayer(c, layer, at?.trackId);
        // The first clip sets the length; later ones only make the composition longer.
        const begins = !c.layers.length && (layer.kind === 'video' || layer.kind === 'audio');
        return begins ? { ...next, length: layer.start + layer.length } : next;
      });
      set({ selected: [layer.id], side: 'layer' });
    },
    select: (id, add) => {
      if (id === null) return set({ selected: [], keys: [] });
      const { layers } = currentComp(get());
      const group = layers.find((l) => l.id === id)?.group;
      const ids = group ? layers.filter((l) => l.group === group).map((l) => l.id) : [id];
      const { selected } = get();
      const keep = ids.length === get().selected.length && ids.every((x) => get().selected.includes(x));
      if (!add) return set({ selected: ids, side: 'layer', ...(!keep && { keys: [] }) });
      const off = selected.includes(id);
      set({ selected: [...selected.filter((x) => !ids.includes(x)), ...(off ? [] : ids)], side: 'layer' });
    },
    setLayers: (patch) => changeChosen((l) => ({ ...l, ...patch }), `layer:${Object.keys(patch).join()}:${get().selected.join()}`),
    setValues: (patch, key) => {
      const { frame, selected } = get();
      changeChosen(
        (l, p) => {
          const fits = valuesOf(p, l);
          const own: typeof patch = {};
          for (const [k, v] of Object.entries(patch) as [ValueKey, number][]) if (fits.includes(k)) own[k] = within(v, limitsOf(p, l, k));
          return putValues(l, own, localFrame(l, frame));
        },
        key ?? `value:${Object.keys(patch).join()}:${selected.join()}:${frame}`,
      );
    },
    switchKeys: (values, on) => {
      const ids = chosen();
      const { frame } = get();
      get().editComp((c, p) => ({
        ...c,
        layers: c.layers.map((l) => {
          if (!ids.has(l.id) || isLocked(c, l)) return l;
          const fits = valuesOf(p, l);
          const next = switchKeys(
            l,
            values.filter((v) => fits.includes(v)),
            localFrame(l, frame),
            on,
          );
          return fitTime(p, c, next);
        }),
      }));
    },
    setKeys: (patch) => {
      const refs = new Set(get().keys);
      get().editComp((c, p) => setKeys(p, c, refs, patch), `keys:${Object.keys(patch).join()}:${[...refs].join()}`);
    },
    removeKeys: () => {
      const refs = new Set(get().keys);
      get().editComp((c, p) => {
        const next = removeKeys(c, refs);
        return next === c ? c : { ...next, layers: next.layers.map((l) => fitTime(p, c, l)) };
      });
    },
    copyKeys: () => {
      const { keys } = get();
      if (keys.length) set({ copied: copyKeys(currentComp(get()), new Set(keys)) });
    },
    pasteKeys: () => {
      const { copied, frame, project } = get();
      const { comp, made } = pasteKeys(project, currentComp(get()), chosen(), copied, frame);
      if (!made.length) return;
      get().editComp(() => comp);
      set({ keys: made });
    },
    goToKey: (way) => {
      const { frame } = get();
      const frames = keyFrames(currentComp(get()), chosen());
      const to = way > 0 ? frames.find((f) => f > frame) : frames.filter((f) => f < frame).at(-1);
      if (to === undefined) return;
      set({ playing: false });
      get().seek(to);
    },
    editLayer: (id, change, key) =>
      get().editComp((c, p) => {
        const l = c.layers.find((x) => x.id === id);
        return l && !isLocked(c, l) ? change(p, c, l) : c;
      }, key),
    setTrack: (id, patch) => get().editComp((c) => ({ ...c, tracks: c.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
    split: () => {
      const { frame, selected } = get();
      const comp = currentComp(get());
      // With nothing selected everything under the playhead is cut.
      const ids = new Set(selected.length ? selected : comp.layers.map((l) => l.id));
      const { comp: next, made } = splitLayers(comp, ids, frame);
      if (!made.length) return;
      get().editComp(() => next);
      set({ selected: made });
    },
    duplicate: () => {
      const { comp, made } = duplicateLayers(currentComp(get()), chosen());
      if (!made.length) return;
      get().editComp(() => comp);
      set({ selected: made });
    },
    remove: () => get().editComp((c) => removeLayers(c, chosen())),
    group: (on) => {
      const group = on ? newId() : undefined;
      changeChosen((l) => ({ ...l, group }));
    },
    toggleMarker: () => {
      const { frame } = get();
      get().editComp((c) => ({
        ...c,
        markers: c.markers.includes(frame) ? c.markers.filter((m) => m !== frame) : [...c.markers, frame].sort((a, b) => a - b),
      }));
    },
    setExport: (patch) => set({ exportSettings: { ...get().exportSettings, ...patch } }),
    load: (project, view = {}) => {
      const comp = findComp(project, view.compId) ?? project.comps[0];
      lastKey = undefined;
      set({
        ...{ project, compId: comp.id, frame: Math.min(view.frame ?? 0, comp.length - 1), exportSettings: view.exportSettings ?? EXPORT_START },
        ...{ selected: [], keys: [], copied: [], past: [], future: [], playing: false, zoom: null, side: 'comp', view: 'layers' },
        exporting: { status: 'idle' },
      });
    },
  };
});

/** Without its last key of time a layer runs like before, and then it cannot be longer than its source. */
const fitTime = (p: Project, comp: Composition, l: Layer): Layer => {
  const most = sourceFrames(p, comp, l);
  return l.length > most ? { ...l, length: most } : l;
};

function dropLayers(comp: Composition, gone: (l: Layer) => boolean): Composition {
  const layers = comp.layers.filter((l) => !gone(l));
  if (layers.length === comp.layers.length) return comp;
  const used = new Set(layers.map((l) => l.trackId));
  return { ...comp, layers, tracks: comp.tracks.filter((t) => used.has(t.id)) };
}
