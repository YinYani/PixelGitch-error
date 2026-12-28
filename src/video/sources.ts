import type { Shot } from './generate/ask';
import { Computed } from './generate/engine';
import { mediaOf } from './media';
import type { Sides } from './loudness';
import type { Layer } from './model';
import type { SoundOut } from './soundOut';

/**
 * Where the pictures of the layers come from. A set of sources belongs to one
 * consumer: the preview has its own players, and an export has others.
 */

/** A playing layer this far from its place is a little faster or slower until it is there again. */
const DRIFT_SECONDS = 0.04;
/** Further away it jumps, but not all the time: a jump takes a moment too. */
const JUMP_SECONDS = 0.4;
const JUMP_PAUSE_MS = 1500;
/** Slower, faster or backwards no browser plays: such a layer is shown frame by frame, and without the sound of its player. */
const STEADY = { min: 1 / 16, max: 16 };
export const isSteady = (rate: number) => rate >= STEADY.min && rate <= STEADY.max;
/** A player that was started moves within this time. */
const MOVE_MS = 1000;
/** A frame kept for the time until the next one is there is not bigger than this, px. */
const STILL_SIDE = 1920;

/** The browser tells about a new frame within this time; in a hidden tab it does not tell at all. Without any frame there is more reason to wait. */
const PAINT_MS = { seen: 1500, again: 400, hidden: 60, empty: 10000 };
/** Stamps of one frame differ less than this, microseconds. */
const SAME_STAMP = 2000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The time of the frame a player really holds; null = there is none, or the browser does not say. */
function stampOf(el: HTMLVideoElement): number | null {
  if (typeof VideoFrame === 'undefined' || !el.videoWidth || el.readyState < 2) return null;
  try {
    const frame = new VideoFrame(el);
    const { timestamp } = frame;
    frame.close();
    return timestamp;
  } catch {
    return null;
  }
}

/** One player of a video or a sound. Layers have a player each, for they show different moments. */
class Player {
  readonly el: HTMLVideoElement;
  private wanted: number | null = null;
  private seeking: Promise<void> | null = null;
  private broken = false;
  private loaded = false;
  /** Seeks so far, and the last one the browser has told about. */
  private seeks = 0;
  private told = 0;
  private jumped = 0;
  /** The last whole frame, shown while the player looks for another. */
  private still: HTMLCanvasElement | null = null;
  private stepping = false;
  private stepped = -1;
  private awake = false;
  constructor(url: string) {
    this.el = document.createElement('video');
    this.el.preload = 'auto';
    this.el.playsInline = true;
    // Faster is higher, as on a tape; the sound of the file is made the same way.
    this.el.preservesPitch = false;
    this.el.addEventListener('error', () => (this.broken = true));
    this.el.addEventListener('loadeddata', () => (this.loaded = true), { once: true });
    this.el.src = url;
  }
  get ready() {
    return !this.broken && this.el.readyState >= 2;
  }
  get picture(): CanvasImageSource | null {
    if (this.still && (this.stepping || this.seeking)) return this.still;
    return this.ready ? this.el : null;
  }
  private keepStill(): void {
    const { videoWidth: w, videoHeight: h } = this.el;
    if (!this.ready || !w) return;
    const k = Math.min(1, STILL_SIDE / Math.max(w, h));
    this.still ??= document.createElement('canvas');
    const [width, height] = [Math.round(w * k), Math.round(h * k)];
    if (this.still.width !== width || this.still.height !== height) Object.assign(this.still, { width, height });
    this.still.getContext('2d')!.drawImage(this.el, 0, 0, width, height);
  }
  /** Shows exactly the moment `t`. */
  show(t: number): Promise<void> {
    this.stepping = false;
    return this.seek(t);
  }
  /** Shows moments one after another while playing, as fast as they can be found. */
  step(t: number): void {
    if (!this.el.paused) this.el.pause();
    if (!this.stepping) {
      this.stepping = true;
      this.stepped = -1;
      if (!this.seeking) this.keepStill();
    }
    if (Math.abs(t - this.stepped) < 0.0005) return;
    this.stepped = t;
    void this.seek(t);
  }
  /** Shows the moment `t`. Of several wishes only the last one is carried out. */
  private seek(t: number): Promise<void> {
    this.wanted = t;
    return (this.seeking ??= this.run().finally(() => (this.seeking = null)));
  }
  private async run(): Promise<void> {
    // It comes only once: later a player that is not ready is just looking for its place.
    if (!this.loaded) await this.event('loadeddata');
    while (this.wanted !== null && !this.broken) {
      const t = Math.min(this.wanted, Math.max(0, this.el.duration - 0.001));
      this.wanted = null;
      if (Math.abs(this.el.currentTime - t) < 0.0005 && !this.el.seeking) continue;
      const done = this.event('seeked');
      const old = stampOf(this.el);
      const painted = this.watchPaint(old);
      this.el.currentTime = t;
      await done;
      if (this.stepping) {
        this.keepStill();
        continue;
      }
      // A busy browser may say that it is there while it still holds the old frame.
      const began = performance.now();
      const waiting = () => {
        const spent = performance.now() - began;
        if (this.el.readyState < 2) return spent < PAINT_MS.empty;
        // A sound has no picture to wait for.
        if (!this.el.videoWidth) return false;
        return !painted() && stampOf(this.el) === old && spent < (document.hidden ? PAINT_MS.hidden : PAINT_MS.seen);
      };
      while (!this.broken && waiting()) await sleep(4);
    }
  }
  /**
   * Tells whether the frame of the seek that begins now has come. The browser's
   * word about the frame before, which holds `old`, may be late and does not count.
   */
  private watchPaint(old: number | null): () => boolean {
    const mine = ++this.seeks;
    const owed = this.told < mine - 1;
    let came = false;
    let again = 0;
    const listen = () =>
      this.el.requestVideoFrameCallback?.((_, { mediaTime }) => {
        if (owed && !again && old !== null && Math.abs(mediaTime * 1e6 - old) < SAME_STAMP) {
          again = performance.now();
          listen();
          return;
        }
        this.told = Math.max(this.told, mine);
        came = true;
      });
    listen();
    // Both words may come as one, and then there is no second.
    return () => came || (again > 0 && performance.now() - again > PAINT_MS.again);
  }
  /**
   * A second after nobody has asked for its frames, Chrome stops renewing those of a
   * player outside the page, and the picture stands still until it notices.
   */
  private keepAwake(): void {
    if (this.awake || !this.el.requestVideoFrameCallback) return;
    this.awake = true;
    this.el.requestVideoFrameCallback(() => (this.awake = false));
  }
  /** Keeps a running player at the moment `t`, when `speed` seconds of it pass in a second. */
  follow(t: number, speed: number): void {
    const { el } = this;
    this.stepping = false;
    this.keepAwake();
    if (this.seeking) return;
    const late = (t - el.currentTime) / speed;
    if (Math.abs(late) > JUMP_SECONDS && performance.now() - this.jumped > JUMP_PAUSE_MS) {
      this.jumped = performance.now();
      this.keepStill();
      void this.seek(t);
      return;
    }
    const rate = Math.min(STEADY.max, Math.max(STEADY.min, speed * (Math.abs(late) < DRIFT_SECONDS ? 1 : late > 0 ? 1.08 : 0.92)));
    if (el.playbackRate !== rate) el.playbackRate = rate;
  }
  private event(name: string): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        this.el.removeEventListener(name, end);
        this.el.removeEventListener('error', end);
        this.el.removeEventListener('emptied', end);
        resolve();
      };
      this.el.addEventListener(name, end);
      this.el.addEventListener('error', end);
      this.el.addEventListener('emptied', end);
      if (this.broken) end();
    });
  }
  close(): void {
    this.broken = true;
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
  }
}

export interface Wanted {
  /** Names the layer together with the compositions around it. */
  path: string;
  layer: Layer;
  /** Seconds of the source. */
  time: number;
  /** Seconds of the source for a second of the whole; below 0 it runs backwards. */
  rate: number;
  /** Loudness together with everything around, 1 = as it is. */
  level: number;
  /** Balance together with everything around. */
  sides: Sides;
  /** The track of the open composition it belongs to. */
  bus: string;
  /** The round of a repeated part. */
  lap: number;
  /** Its sound is on. */
  heard: boolean;
  seen: boolean;
  /** The picture of a computed layer. */
  shot?: Shot | null;
}

export class Sources {
  /** Fractals and backgrounds. */
  readonly computed = new Computed();
  private players = new Map<string, Player>();

  /** Without a way for the sound the players stay silent. `light` = light copies of big videos will do. */
  constructor(
    private readonly out?: SoundOut,
    private readonly light = false,
  ) {}

  private urlOf(layer: Layer): string | undefined {
    const file = mediaOf(layer.assetId);
    return (this.light && file?.light) || file?.url;
  }
  private readonly keyOf = ({ path, layer }: Pick<Wanted, 'path' | 'layer'>) => `${path}|${this.urlOf(layer)}`;

  private player({ path, layer }: Pick<Wanted, 'path' | 'layer'>): Player | null {
    const key = this.keyOf({ path, layer });
    let p = this.players.get(key);
    const url = this.urlOf(layer);
    if (!p && url) {
      p = new Player(url);
      this.players.set(key, p);
    }
    return p ?? null;
  }

  /** Brings every layer to its moment. */
  async prepare(wanted: readonly Pick<Wanted, 'path' | 'layer' | 'time' | 'shot'>[]): Promise<void> {
    await Promise.all(
      wanted.map(async (w) => {
        if (w.shot) return this.computed.prepare(w.path, w.shot);
        if (w.layer.kind === 'video' || w.layer.kind === 'audio') await this.player(w)?.show(w.time);
        else if (w.layer.kind === 'gif') await mediaOf(w.layer.assetId)?.frames?.frame(w.time);
      }),
    );
  }

  /** What a layer looks like now; null while nothing is there. */
  picture(w: Pick<Wanted, 'path' | 'layer' | 'time' | 'shot'>): CanvasImageSource | null {
    if (w.shot) return this.computed.picture(w.path, w.shot);
    const file = mediaOf(w.layer.assetId);
    if (w.layer.kind === 'image') return file?.image ?? null;
    if (w.layer.kind === 'gif') {
      const now = file?.frames?.ready(w.time);
      if (!now) void file?.frames?.frame(w.time).catch(() => {});
      return now ?? file?.image ?? null;
    }
    return this.players.get(this.keyOf(w))?.picture ?? null;
  }

  /** Lets the players of these layers run and stops the others. Called again and again while playing. */
  play(wanted: readonly Wanted[]): Promise<unknown> {
    const on = new Set<Player>();
    const starting: Promise<unknown>[] = [];
    for (const w of wanted) {
      const p = this.player(w);
      if (!p) continue;
      on.add(p);
      const { el } = p;
      if (!isSteady(w.rate)) {
        p.step(w.time);
        continue;
      }
      if (w.heard) this.out?.set(el, w);
      if (el.muted === w.heard) el.muted = !w.heard;
      if (w.time >= el.duration) continue;
      p.follow(w.time, w.rate);
      if (el.paused) starting.push(el.play().catch(() => {}));
    }
    for (const p of this.players.values()) if (!on.has(p) && !p.el.paused) p.el.pause();
    return Promise.all(starting);
  }

  /** Starts these layers and waits until one of them really moves; gives the seconds they are ahead by then. */
  async begin(wanted: readonly Wanted[]): Promise<number> {
    const lead = wanted.find((w) => isSteady(w.rate) && (w.layer.kind === 'video' || w.layer.kind === 'audio'));
    const el = lead && this.player(lead)?.el;
    const from = el?.currentTime ?? 0;
    await this.play(wanted);
    if (!lead || !el) return 0;
    const patience = performance.now() + MOVE_MS;
    while (el.currentTime <= from && !el.paused && performance.now() < patience) await sleep(4);
    return Math.max(0, el.currentTime - from) / lead.rate;
  }

  pause(): void {
    this.computed.playing = false;
    for (const { el } of this.players.values()) {
      el.pause();
      el.playbackRate = 1;
    }
  }

  /** Closes the players of layers that are not near any more. */
  keepOnly(near: readonly Wanted[]): void {
    this.computed.keepOnly(new Set(near.map((w) => w.path)));
    const keys = new Set(near.map(this.keyOf));
    for (const [key, p] of this.players) {
      if (keys.has(key)) continue;
      this.out?.drop(p.el);
      p.close();
      this.players.delete(key);
    }
  }

  close(): void {
    this.computed.close();
    this.keepOnly([]);
  }
}
