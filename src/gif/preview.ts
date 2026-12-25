import type { Img } from '../effects/types';
import { toImageData } from '../engine/source';
import type { Layer } from './layers';
import { Pool, Stopped } from './pool';
import { coveredLayers, type LayerCheck } from './render';
import type { GifSource } from './source';

/** Long side of the quick frames that follow a slider. */
const DRAFT_SIDE = 320;
/** Quick frames drawn first; they are enough to see the movement. */
const FIRST_FRAMES = 24;
/** More frames than this look the same on the screen. */
const MAX_FRAMES = 240;
const FULL_SIDE = 1200;
const FULL_BYTES = 256 * 1024 * 1024;

export interface Scene {
  source: GifSource;
  layers: Layer[];
  seed: number;
  /** Frames of the whole GIF. */
  count: number;
}

interface Take {
  scene: Scene;
  /** Frames of the preview: at most MAX_FRAMES, spread over the whole GIF. */
  count: number;
  draft: (ImageData | undefined)[];
  full: (ImageData | undefined)[];
  fullReady: number;
}

export interface PreviewState {
  /** Grows with every new frame. */
  version: number;
  ready: number;
  total: number;
  /** Layers that do nothing or stand still, with the reason. */
  checks: LayerCheck[];
  /** Whether anything changes from frame to frame; null = not known yet. */
  moves: boolean | null;
  /** The same for the part that is left after cutting. */
  cutMoves: boolean | null;
  error: string | null;
  /** Finished passes at full quality. */
  done: number;
}

export const EMPTY: PreviewState = { version: 0, ready: 0, total: 0, checks: [], moves: null, cutMoves: null, error: null, done: 0 };

/** Any difference between the frames that an eye could catch. */
function differ(frames: readonly (ImageData | undefined)[]): boolean {
  const drawn = frames.filter((f) => !!f);
  const a = drawn[0]?.data;
  return drawn.slice(1).some(({ data }) => {
    let n = 0;
    for (let i = 0; i < data.length; i++) if (Math.abs(data[i] - a[i]) > 6 && ++n > 12) return true;
    return false;
  });
}

/**
 * Keeps the preview alive while settings change. A quick small version of the loop
 * follows every change; the exact one is drawn after it. Frames of different
 * settings are never mixed in one loop.
 */
export class GifPreview {
  private quick = new Pool();
  private exact = new Pool();
  private wanted: Scene | null = null;
  private running = false;
  private closed = false;
  private paused = false;
  /** What is on the screen, and what is being prepared. */
  private shown: Take | null = null;
  private next: Take | null = null;
  private state = EMPTY;
  /** The part that is left after cutting, 0..1. */
  private cut: readonly [number, number] = [0, 1];
  private checked = new Map<string, LayerCheck | null>();

  /** `focus` tells the frame a paused player shows, or null while it plays. */
  constructor(
    private readonly onChange: (s: PreviewState) => void,
    private readonly focus: () => number | null,
  ) {}

  update(scene: Scene | null): void {
    this.wanted = scene;
    this.exact.stop();
    if (!scene) {
      this.shown = this.next = null;
      this.emit({ ready: 0, total: 0, checks: [], moves: null, cutMoves: null, error: null });
      return;
    }
    if (this.state.moves === false) this.emit({ moves: null, cutMoves: null });
    if (!this.running) void this.run();
  }

  setCut(from: number, to: number): void {
    this.cut = [from, to];
    if (this.shown) this.emit({ ...this.movement(this.shown), ...(this.shown.scene === this.wanted ? {} : { moves: this.state.moves }) });
  }

  private movement({ draft, count }: Take): Pick<PreviewState, 'moves' | 'cutMoves'> {
    const known = (frames: Take['draft']) => differ(frames) || (frames.includes(undefined) ? null : false);
    const [from, to] = this.cut;
    const all = Array.from(draft);
    return { moves: known(all), cutMoves: known(all.slice(Math.floor(from * count), Math.max(1, Math.ceil(to * count)))) };
  }

  /** While a GIF is being saved, the processor belongs to it: only the quick version goes on. */
  pause(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    if (on) this.exact.stop();
    else if (this.shown && !this.running && this.shown.scene === this.wanted && this.shown.fullReady < this.shown.count) {
      void this.refine(this.shown);
    }
  }

  /** The best picture there is for frame `i` of the GIF. */
  frame(i: number, paused: boolean): ImageData | undefined {
    const place = (t: Take) => Math.min(t.count - 1, Math.floor((i * t.count) / t.scene.count));
    if (paused && this.next) {
      const early = this.next.draft[place(this.next)];
      if (early) return early;
    }
    const take = this.shown ?? this.next;
    if (!take) return undefined;
    let p = place(take);
    if (take.full[p] && (paused || take.fullReady === take.count)) return take.full[p];
    while (p > 0 && !take.draft[p]) p--;
    return take.draft[p];
  }

  close(): void {
    this.closed = true;
    this.wanted = null;
    this.quick.close();
    this.exact.close();
  }

  private emit(patch: Partial<PreviewState>): void {
    if (this.closed) return;
    this.state = { ...this.state, ...patch, version: this.state.version + 1 };
    this.onChange(this.state);
  }

  /** A quick pass always runs to its end, so a slider that keeps moving keeps showing results. */
  private async run(): Promise<void> {
    this.running = true;
    let scene: Scene | null = null;
    while (this.wanted && this.wanted !== scene) {
      scene = this.wanted;
      try {
        const take = await this.first(scene);
        this.next = null;
        if (!this.wanted) break;
        this.shown = take;
        const same = this.wanted === scene;
        const found = this.movement(take);
        // While it is not known, a loop that moved is taken as moving.
        this.emit({
          ready: 0,
          total: same ? take.count : 0,
          error: null,
          moves: found.moves ?? this.state.moves,
          cutMoves: found.cutMoves ?? this.state.cutMoves,
        });
        if (same) void this.refine(take);
      } catch (err) {
        this.next = null;
        this.fail(err);
      }
    }
    this.running = false;
  }

  private fail(err: unknown): void {
    if (!(err instanceof Stopped))
      this.emit({ ready: 0, total: 0, moves: null, cutMoves: null, error: err instanceof Error ? err.message : String(err) });
  }

  private ask({ scene, count }: Take, p: number, side: number, keep: boolean) {
    const t = p / count;
    const i = scene.source.index(t);
    const base: Img = scene.source.at(i, side);
    return { base, layers: scene.layers, seed: scene.seed, t, key: keep ? `${scene.source.id}:${i}` : undefined };
  }

  private async first(scene: Scene): Promise<Take> {
    const moves = scene.source.frames.length > 1 || scene.layers.some((l) => l.enabled);
    const count = moves ? Math.min(MAX_FRAMES, scene.count) : 1;
    const take: Take = { scene, count, draft: new Array(count), full: new Array(count), fullReady: 0 };
    this.next = take;
    const picks = new Set(
      Array.from({ length: Math.min(count, FIRST_FRAMES) }, (_, i) => Math.floor((i * count) / Math.min(count, FIRST_FRAMES))),
    );
    const at = this.focus();
    if (at !== null) {
      // The frame on the screen comes first.
      const p = Math.min(count - 1, Math.floor((at * count) / scene.count));
      take.draft[p] = toImageData(await this.quick.one('frame', this.ask(take, p, DRAFT_SIDE, true)));
      this.emit({});
      picks.delete(p);
    }
    await this.quick.each(
      [...picks],
      'frame',
      (p) => this.ask(take, p, DRAFT_SIDE, true),
      (p, img) => void (take.draft[p] = toImageData(img)),
      { fixed: true },
    );
    return take;
  }

  /** Finds the layers that do nothing here; what was looked at once is not looked at again. */
  private async check({ source, layers, seed }: Scene, live: () => boolean): Promise<void> {
    const base = source.at(0, DRAFT_SIDE);
    const name = (l: Layer) => `${source.id}|${seed}|${JSON.stringify(l)}`;
    const active = layers.filter((l) => l.enabled);
    await this.quick.each(
      active.filter((l) => !this.checked.has(name(l))),
      'check',
      (layer) => ({ base, layer, seed }),
      (layer, found) => void this.checked.set(name(layer), found),
      { live },
    );
    if (!live()) return;
    const covered = coveredLayers(layers);
    this.emit({
      checks: active.flatMap((l): LayerCheck[] => {
        if (covered.includes(l.uid)) return [{ uid: l.uid, trouble: 'covered' }];
        const found = this.checked.get(name(l));
        // On a moving picture an effect that stands still is fine.
        return found && (source.frames.length < 2 || !['motion0', 'still'].includes(found.trouble)) ? [found] : [];
      }),
    });
    if (this.checked.size > 500) this.checked.clear();
  }

  private async refine(take: Take): Promise<void> {
    const { scene, count } = take;
    const live = () => this.wanted === scene && !this.closed && !this.paused;
    try {
      const rest = Array.from({ length: count }, (_, p) => p).filter((p) => !take.draft[p]);
      await this.quick.each(
        rest,
        'frame',
        (p) => this.ask(take, p, DRAFT_SIDE, false),
        (p, img) => {
          take.draft[p] = toImageData(img);
          this.emit({});
        },
        { live },
      );
      if (!live()) return;
      this.emit(this.movement(take));
      await this.check(scene, live);
      if (!live()) return;
      const { width, height } = scene.source;
      const long = Math.max(width, height);
      const side = Math.min(long, FULL_SIDE, Math.floor(long * Math.sqrt(FULL_BYTES / (width * height * 4 * count))));
      const at = Math.floor(((this.focus() ?? 0) * count) / scene.count);
      const order = Array.from({ length: count }, (_, k) => (at + k) % count).filter((p) => !take.full[p]);
      await this.exact.each(
        order,
        'frame',
        (p) => this.ask(take, p, side, false),
        (p, img) => {
          take.full[p] = toImageData(img);
          this.emit({ ready: ++take.fullReady });
        },
        { live },
      );
      if (!live()) return;
      this.emit({ done: this.state.done + 1 });
    } catch (err) {
      if (live()) this.fail(err);
    }
  }
}
