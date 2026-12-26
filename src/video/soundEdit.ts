import { addLayer, layerEnd } from './edit';
import { longestFade } from './loudness';
import { newId, within, type Composition, type Layer, type Track } from './model';

/** Changes of the sound on the timeline. Like in edit.ts, every function leaves the old composition as it was. */

/** Sets the length of a fade, seconds; 0 = none. */
export const setFade = (comp: Composition, l: Layer, end: 'fadeIn' | 'fadeOut', seconds: number): Composition => {
  const fade = within(Math.round(seconds * 100) / 100, { min: 0, max: longestFade(comp, l, end) }) || undefined;
  return { ...comp, layers: comp.layers.map((x) => (x.id === l.id ? { ...x, [end]: fade } : x)) };
};

/** The sound of a video becomes a layer of its own on a sound track; both stay in one group and move together. */
export function detachSound(comp: Composition, l: Layer): { comp: Composition; made: string } {
  const group = l.group ?? newId();
  const sound: Omit<Layer, 'trackId'> = { ...l, id: newId(), kind: 'audio', group };
  const { volume, pan, ...keys } = l.keys ?? {};
  const silent: Layer = { ...l, group, muted: true, fadeIn: undefined, fadeOut: undefined, keys: Object.keys(keys).length ? keys : undefined };
  // Of the animated values the sound keeps only those that are heard.
  const own = { ...(volume && { volume }), ...(pan && { pan }), ...(keys.time && { time: keys.time }) };
  const free = comp.tracks.find(
    (t) => t.kind === 'sound' && !t.locked && !comp.layers.some((x) => x.trackId === t.id && x.start < layerEnd(l) && layerEnd(x) > l.start),
  );
  const next = { ...comp, layers: comp.layers.map((x) => (x.id === l.id ? silent : x)) };
  return { comp: addLayer(next, { ...sound, keys: Object.keys(own).length ? own : undefined }, free?.id), made: sound.id };
}

export const setTrackSound = (comp: Composition, id: string, patch: Partial<Pick<Track, 'volume' | 'silent' | 'soundSolo'>>): Composition => ({
  ...comp,
  tracks: comp.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
});
