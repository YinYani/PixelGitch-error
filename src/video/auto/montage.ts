import { layerEnd, removeLayers } from '../edit';
import { effectKey, newEffect } from '../effects';
import { defaultValues, exactFps, isLocked, newId, newTrack, type Asset, type Composition, type Key, type Layer, type Track, type ValueKey } from '../model';
import { shownTime } from '../time';
import type { Sight } from './look';
import { STYLE, type Style, type StyleId } from './styles';

/** Puts a montage together: plain layers from the files, the places for the cuts and a source of chance. */

type Draft = Omit<Layer, 'trackId'>;

export interface Montage {
  /** Frames. */
  length: number;
  /** Tracks from top to bottom. */
  pictures: Draft[][];
  sound: Draft[];
}

export interface Wish {
  /** Videos, pictures and GIFs. */
  assets: readonly Asset[];
  /** What is known about the videos, by the id of the asset. */
  sights: ReadonlyMap<string, readonly Sight[]>;
  music?: Asset;
  /** Places for the cuts, seconds. */
  beats: readonly number[];
  seconds: number;
  style: StyleId;
  /** Name of the layers that flash. */
  flash: string;
  /** Gives numbers from 0 to 1. */
  random: () => number;
}

/** Darker than this nothing is seen, 0..255. */
const DARK = 20;
/** Less than this is only the noise of the video, 0..255. */
const STILL = 4;
/** Random places in a video that are compared for one piece, besides the good ones. */
const TRIES = 8;
/** The last frames of a video are often missing, seconds. */
const TAIL = 0.05;
/** A video too short for its piece is slowed down to this at most; then it is repeated. */
const SLOWEST = 0.5;
/** Seconds. */
const DISSOLVE = 0.8;
const FLASH = 0.2;
const PUNCH = 0.25;
const GHOST = [0.15, 0.5] as const;
const BURST = [0.15, 0.4] as const;
const FADE_OUT = 1;
/** Flashes that follow each other faster are bad for the eyes, seconds. */
const FLASH_PAUSE = 1;

/** How good a moment of a video is, 0..1. */
const worth = ({ light, move }: Sight) => (light < DARK ? 0 : move < STILL ? 0.5 : 1);

function dice(random: () => number) {
  const between = ([min, max]: readonly [number, number]) => min + random() * (max - min);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const shuffle = <T>(list: readonly T[]): T[] =>
    list
      .map((value) => ({ value, order: random() }))
      .sort((a, b) => a.order - b.order)
      .map((x) => x.value);
  return { between, pick, shuffle, chance: (share: number) => random() < share };
}
type Dice = ReturnType<typeof dice>;

/** Chooses beats for the cuts, seconds; the first piece begins at 0 and the last one ends with the montage. */
export function chooseCuts(beats: readonly number[], seconds: number, [min, max]: Style['piece'], { between }: Pick<Dice, 'between'>): number[] {
  const cuts = [0];
  for (;;) {
    const last = cuts[cuts.length - 1];
    const wanted = last + between([min, max]);
    const fit = beats.filter((b) => b >= last + min && b <= seconds - min);
    if (!fit.length) return cuts;
    cuts.push(fit.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a)));
  }
}

/** Gives the files one after another in a random order; none comes twice in a row if there are others. */
function dealer(assets: readonly Asset[], { shuffle }: Dice): () => Asset {
  let deck: Asset[] = [];
  let last: Asset | undefined;
  return () => {
    if (!deck.length) {
      deck = shuffle(assets);
      if (deck.length > 1 && deck[0] === last) deck.push(deck.shift()!);
    }
    return (last = deck.shift()!);
  };
}

/** Files with something to see. When all are dark or still, all of them. */
function worthy({ assets, sights }: Wish): readonly Asset[] {
  const good = assets.filter((a) => {
    const seen = sights.get(a.id);
    return !seen?.length || seen.some((s) => worth(s) === 1);
  });
  return good.length ? good : assets;
}

/** Chooses the part of a video that is shown, away from dark, still and already used places. */
function partOf(asset: Asset, need: number, sights: readonly Sight[], used: [number, number][], { between, shuffle }: Dice): number {
  const room = asset.duration - need - TAIL;
  if (room <= 0) return 0;
  const good = shuffle(sights.filter((s) => worth(s) === 1));
  const starts = [...Array.from({ length: TRIES }, () => between([0, room])), ...good.map((s) => Math.min(room, s.at))];
  const rate = (from: number) => {
    const inside = sights.filter((s) => s.at >= from && s.at <= from + need);
    const near = [...sights].sort((a, b) => Math.abs(a.at - from) - Math.abs(b.at - from)).slice(0, 1);
    const worst = Math.min(1, ...(inside.length ? inside : near).map(worth));
    const seen = used.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, from + need) - Math.max(a, from)), 0);
    // What is seen matters more than that it is new.
    return 4 * worst - Math.min(1, seen / need);
  };
  const best = starts.map((from) => ({ from, rate: rate(from) })).reduce((a, b) => (b.rate > a.rate ? b : a)).from;
  used.push([best, best + need]);
  return best;
}

export function makeMontage(comp: Pick<Composition, 'width' | 'height' | 'fps'>, wish: Wish): Montage {
  const chances = dice(wish.random);
  const { between, pick, shuffle, chance } = chances;
  const style = STYLE[wish.style];
  const fps = exactFps(comp.fps);
  const frames = (seconds: number) => Math.max(1, Math.round(seconds * fps));
  const length = frames(wish.seconds);
  const used = new Map<string, [number, number][]>();
  const next = dealer(worthy(wish), chances);
  const key = (at: number, value: number): Key => ({ id: newId(), at, value });
  const withKey = (l: Draft, name: ValueKey, keys: Key[]): Draft => ({ ...l, keys: { ...l.keys, [name]: [...(l.keys?.[name] ?? []), ...keys] } });

  const blank = (start: number, size: number) => ({ id: newId(), start, length: size, offset: 0, values: defaultValues(comp.width / 2, comp.height / 2) });

  /** A random part of the next file that fills the whole frame. */
  const piece = (start: number, size: number, plain = false): Draft => {
    const asset = next();
    const { id: assetId, kind, name, width, height } = asset;
    const scale = Math.max(comp.width / width, comp.height / height) * 100;
    const base = blank(start, size);
    const layer: Draft = { ...base, kind, name, assetId, muted: plain || !!wish.music, values: { ...base.values, scaleX: scale, scaleY: scale } };
    if (kind === 'gif') return { ...layer, offset: between([0, asset.duration]) };
    if (kind !== 'video') return layer;
    const seconds = size / fps;
    const longest = (asset.duration - TAIL) / seconds;
    if (longest < SLOWEST) return { ...layer, loop: { from: 0, to: asset.duration } };
    const speed = Math.min(Math.floor(longest * 100) / 100, plain ? 1 : pick(style.speeds));
    const spans = used.get(assetId) ?? [];
    used.set(assetId, spans);
    const offset = partOf(asset, seconds * speed, wish.sights.get(assetId) ?? [], spans, chances);
    return { ...layer, offset, ...(speed !== 1 && { speed }), ...(!plain && chance(style.reverse) && { reverse: true }) };
  };

  const zoom = (l: Draft, from: number, to: number, till: number): Draft => {
    const keys = () => [{ ...key(0, l.values.scaleX * from), ease: [0, 0, 0.58, 1] as const }, key(till, l.values.scaleX * to)];
    return till < 1 ? l : withKey(withKey(l, 'scaleX', keys()), 'scaleY', keys());
  };

  /** Pictures move slowly by themselves; with luck anything jumps on the cut. */
  const move = (l: Draft): Draft => {
    if (chance(style.punch)) return zoom(l, between([1.1, 1.3]), 1, Math.min(l.length - 1, frames(PUNCH)));
    if (l.kind !== 'image') return l;
    const [near, far] = [between([1.06, 1.15]), 1];
    return chance(0.5) ? zoom(l, near, far, l.length - 1) : zoom(l, far, near, l.length - 1);
  };

  const affect = (l: Draft): Draft => {
    if (!chance(style.affected)) return l;
    const refs = shuffle(style.effects).slice(0, 1 + Math.floor(wish.random() * style.most));
    return refs.reduce((layer, ref) => {
      const fresh = newEffect(ref);
      const effect = { ...fresh, seed: 1 + Math.floor(wish.random() * 999_999), values: { ...fresh.values, '@strength': Math.round(between(style.strength)) } };
      const made = { ...layer, effects: [...(layer.effects ?? []), effect] };
      const over = frames(between(BURST));
      return chance(style.burst) && over < l.length - 1 ? withKey(made, effectKey(effect.id, '@opacity'), [key(0, 100), key(over - 1, 100), key(over, 0)]) : made;
    }, l);
  };

  /** Lets the last frame of a piece stand still for a part of its time. */
  const freeze = (l: Draft): Draft[] => {
    if (l.kind !== 'video' || !chance(style.freeze)) return [l];
    const still = Math.round(l.length * between([0.25, 0.5]));
    const moving = l.length - still;
    if (still < 2 || moving < 2) return [l];
    // Backwards the part that is shown first is the end of the source.
    const first: Draft = { ...l, length: moving, offset: l.reverse ? l.offset + (still * (l.speed ?? 1)) / fps : l.offset };
    const moment = shownTime({ ...first, trackId: '' }, l.start + moving - 1, fps);
    const place = { id: newId(), start: l.start + moving, length: still, offset: 0 };
    return [first, { ...l, ...place, speed: undefined, reverse: undefined, loop: undefined, freeze: moment }];
  };

  const cuts = chooseCuts(wish.beats, wish.seconds, style.piece, chances).map((s) => Math.round(s * fps));
  const ends = [...cuts.slice(1), length];
  /** Frames for which a piece and the one before are seen together; always even, so the beat is in the middle. */
  const joins = cuts.map((from, i) => {
    if (!i || !chance(style.dissolve)) return 0;
    const shortest = Math.min(from - cuts[i - 1], ends[i] - from);
    return 2 * Math.floor(Math.min(frames(DISSOLVE), shortest / 2) / 2);
  });

  const over: Draft[] = [];
  const lanes: [upper: Draft[], lower: Draft[]] = [[], []];
  let lane = 1;
  let flashed = -Infinity;
  cuts.forEach((from, i) => {
    const to = ends[i];
    const [join, leave] = [joins[i], joins[i + 1] ?? 0];
    if (join) lane = 1 - lane;
    const whole = piece(from - join / 2, to - from + (join + leave) / 2);
    // The upper one of two pieces becomes visible or disappears; the lower one stays as it is.
    const parts = leave ? [whole] : freeze(whole);
    const shown = parts.map((l, k) => {
      let made = affect(k ? l : move(l));
      if (lane === 0 && !k && join) made = withKey(made, 'opacity', [key(0, 0), key(join, 100)]);
      if (lane === 0 && leave) made = withKey(made, 'opacity', [key(l.length - leave, 100), key(l.length - 1, 0)]);
      if (made.muted || made.kind !== 'video') return made;
      return { ...made, ...(!k && join && { fadeIn: join / fps }), ...(leave && { fadeOut: leave / fps }) };
    });
    lanes[lane].push(...shown);

    if (i && !join && from - flashed >= FLASH_PAUSE * fps && chance(style.flash)) {
      flashed = from;
      const size = Math.min(to - from, frames(FLASH));
      const flash: Draft = { ...blank(from, size), kind: 'solid', name: wish.flash, color: '#ffffff', muted: true, blend: 'add' };
      over.push(withKey(flash, 'opacity', size > 1 ? [key(0, 70), key(size - 1, 0)] : [key(0, 70)]));
    } else if (chance(style.ghost)) {
      const size = Math.min(to - from, frames(between(GHOST)));
      const ghost = piece(from + Math.round(wish.random() * (to - from - size)), size, true);
      over.push({ ...ghost, blend: pick(style.blends), values: { ...ghost.values, opacity: Math.round(between(style.shine)) } });
    }
  });

  return { length, pictures: [over, ...lanes], sound: wish.music ? musicLayers(wish.music, length, fps) : [] };
}

/** Whole frames of a music that is played once. */
export const lapFrames = (music: Pick<Asset, 'duration'>, fps: number) => Math.max(1, Math.floor(music.duration * fps));

/** A music that is too short begins again. */
function musicLayers(music: Asset, length: number, fps: number): Draft[] {
  const lap = lapFrames(music, fps);
  return Array.from({ length: Math.ceil(length / lap) }, (_, i) => {
    const size = Math.min(lap, length - i * lap);
    const last = (i + 1) * lap >= length;
    const { id: assetId, name } = music;
    return {
      ...{ id: newId(), kind: 'audio' as const, name, assetId, start: i * lap, length: size, offset: 0, muted: false, values: defaultValues(0, 0) },
      ...(last && { fadeOut: Math.min(FADE_OUT, size / fps / 2) }),
    };
  });
}

/* On the timeline */

/** A montage as it was put on the timeline. */
interface Laid {
  layers: Layer[];
  start: number;
  end: number;
  /** Length of the composition without it and with it. */
  before: number;
  after: number;
}
/** Finds the montage of a layer. A layer changed by hand is a new object and is not in here. */
const laid = new WeakMap<Layer, Laid>();

/** The last montage nobody has changed yet. */
function untouched(comp: Composition): Laid | undefined {
  const there = new Set(comp.layers);
  const own = [...comp.layers].reverse().find((l) => laid.get(l)?.layers.every((x) => there.has(x) && !isLocked(comp, x)));
  return own && laid.get(own);
}

/**
 * Lays a montage on tracks of its own behind everything that is there. It takes
 * the place of the last one, unless that was changed by hand or locked.
 */
export function layMontage(comp: Composition, { length, pictures, sound }: Montage): { comp: Composition; start: number } {
  const old = untouched(comp);
  const rest = old ? removeLayers(comp, new Set(old.layers.map((l) => l.id))) : comp;
  const ends = Math.max(0, ...rest.layers.map(layerEnd));
  // A longer one must not cover what was put behind the old one.
  const fits = old && (length <= old.end - old.start || ends <= old.end);
  const start = fits ? old.start : ends;
  const layers: Layer[] = [];
  const lay = (kind: Track['kind'], drafts: readonly Draft[]): Track[] => {
    if (!drafts.length) return [];
    const track = newTrack(kind);
    layers.push(...drafts.map((l) => ({ ...l, start: l.start + start, trackId: track.id })));
    return [track];
  };
  const above = pictures.flatMap((drafts) => lay('picture', drafts));
  const below = lay('sound', sound);
  const before = old && comp.length === old.after ? old.before : comp.length;
  const end = start + length;
  const after = rest.layers.length ? Math.max(before, end) : end;
  const made: Laid = { layers, start, end, before, after };
  for (const l of layers) laid.set(l, made);
  return { comp: { ...rest, tracks: [...above, ...rest.tracks, ...below], layers: [...rest.layers, ...layers], length: after }, start };
}
