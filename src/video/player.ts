import { laneCount } from '../gif/pool';
import { currentComp, useVideo } from '../store/video';
import { BackSound } from './backSound';
import { Composer, layersAt, usesEffects } from './compose';
import { FrameSlots } from './frames';
import { useLights } from './light';
import { LateScreen } from './lateScreen';
import { exactFps, hasSound, type Composition, type Project } from './model';
import { SoundOut } from './soundOut';
import { ReadyFrames } from './ready';
import { Sources, type Wanted } from './sources';

/** Preview Engine: keeps the picture on the screen up to date and plays the composition. FFmpeg takes no part in it. */

/** Players of layers that begin within this time are made ready. */
const AHEAD_SECONDS = 1.5;
/** Effects are drawn on smaller pictures while something moves, px; when they are too slow, on the next smaller ones. */
const LIVE_SIDES = [640, 480, 320, 240];
/** A picture that comes later than this is too slow, ms. */
const LATE_MS = 200;
/** Effects that take longer are shown small first, ms. */
const SLOW_MS = 200;
/** Rough pictures of computed layers begin so many frames before the finished frames end. */
const HANDOVER = 12;

export class Preview {
  private readonly out = new SoundOut();
  private readonly sources = new Sources(this.out, true);
  private readonly composer = new Composer(this.sources);
  private readonly backSound = new BackSound(this.out);
  private readonly late: LateScreen;
  private readonly finished = new ReadyFrames(() => this.drawing);
  private readonly slots = new FrameSlots(this.sources, laneCount());
  private readonly stopWatching: () => void;
  private readonly stopLights = useLights.subscribe(() => !useVideo.getState().playing && this.refresh());
  private drawing = false;
  private dirty = false;
  private closed = false;
  private loopId = 0;
  /** Every start and stop gets a number; what belongs to an older one is dropped. */
  private turn = 0;
  /** The frame this class put into the store itself. */
  private shown = -1;
  private ready = new Set<string>();
  /** Pictures with effects may be finished out of their order; an older one never covers a newer one. */
  private begun = 0;
  private painted = 0;
  /** How long the effects took the last time, ms. */
  private cost = 0;
  /** Which of the live sizes is used, and for which project it was found. */
  private live = 0;
  private liveFor: Project | null = null;
  private wake = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.late = new LateScreen(canvas);
    this.stopWatching = useVideo.subscribe((now, old) => {
      if (now.exporting.status !== old.exporting.status) {
        if (now.exporting.status === 'busy') this.finished.stop();
        else this.finished.rest();
      }
      if (now.playing !== old.playing || now.compId !== old.compId) return now.playing ? void this.start() : this.stop();
      if (now.playing) {
        // The playhead was moved by hand: go on from there.
        if (now.frame !== old.frame && now.frame !== this.shown) void this.start();
        return;
      }
      if (now.frame !== old.frame || now.project !== old.project || now.detail !== old.detail) this.refresh();
    });
    document.addEventListener('visibilitychange', this.onHide);
    this.sources.computed.onBetter = () => !useVideo.getState().playing && this.refresh();
    this.refresh();
  }

  private readonly onHide = () => {
    if (!document.hidden) return this.finished.rest();
    useVideo.getState().set({ playing: false });
    this.finished.stop();
  };

  close(): void {
    this.closed = true;
    this.turn++;
    cancelAnimationFrame(this.loopId);
    this.stopWatching();
    this.stopLights();
    document.removeEventListener('visibilitychange', this.onHide);
    this.wake();
    this.finished.close();
    this.sources.close();
    this.slots.close();
    this.backSound.stop();
    this.out.close();
  }

  /** A finished picture goes to the screen together with its sound, which is heard `late` seconds after `began`. */
  private present(began: number, late: number, draw: (ctx: CanvasRenderingContext2D) => unknown): void {
    // Less than a frame of the screen nobody sees.
    if (late > 0.016) this.late.show(began + late * 1000, draw);
    else {
      this.late.clear();
      draw(this.canvas.getContext('2d')!);
    }
  }

  /** Without effects the picture is there at once. With them it comes later; while playing, frames without a free place are left out. */
  private async paint(p: Project, comp: Composition, at: number, detail: number, effectSide = LIVE_SIDES[this.live], sound = 0): Promise<void> {
    const { canvas } = this;
    const width = Math.max(1, Math.round(comp.width * detail));
    const height = Math.max(1, Math.round(comp.height * detail));
    const fit = (c: HTMLCanvasElement) => {
      if (c.width !== width || c.height !== height) Object.assign(c, { width, height });
    };
    const mine = ++this.begun;
    if (!usesEffects(p, comp, at)) {
      this.painted = mine;
      fit(canvas);
      let drawn: Promise<void> | undefined;
      this.present(performance.now(), sound, (ctx) => (drawn = this.composer.draw(ctx, p, comp, at, width / comp.width)));
      canvas.dataset.frame = String(Math.floor(at));
      return drawn;
    }
    const slot = useVideo.getState().playing ? this.slots.tryTake() : await this.slots.take();
    if (!slot) return;
    const { turn } = this;
    const began = performance.now();
    try {
      fit(slot.canvas);
      slot.composer.effectSide = effectSide;
      await slot.composer.draw(slot.ctx, p, comp, at, width / comp.width);
      const late = (performance.now() - began) / LATE_MS;
      // Twice as late, one size smaller.
      if (effectSide === LIVE_SIDES[this.live] && late > 1) this.live = Math.min(LIVE_SIDES.length - 1, this.live + Math.ceil(Math.log2(late)));
      if (this.closed || turn !== this.turn || mine < this.painted) return;
      this.painted = mine;
      fit(canvas);
      this.present(began, sound, (ctx) => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(slot.canvas, 0, 0);
      });
      canvas.dataset.frame = String(Math.floor(at));
      canvas.dataset.effects = String(effectSide);
    } catch {
      // The panel says which effect has failed; the last picture stays.
    } finally {
      this.slots.give(slot);
    }
  }

  /** Shows a finished frame while playing; false = there is none. */
  private showFinished(comp: Composition, at: number, detail: number): boolean {
    if (!this.finished.has(at)) return false;
    const { canvas } = this;
    const picture = this.finished.picture(at);
    // It is being unpacked; the frame before stays for this moment.
    if (!picture || canvas.dataset.frame === String(at)) return true;
    this.painted = ++this.begun;
    const [width, height] = [Math.max(1, Math.round(comp.width * detail)), Math.max(1, Math.round(comp.height * detail))];
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    this.present(performance.now(), this.out.late, (ctx) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(picture, 0, 0, width, height);
    });
    canvas.dataset.frame = String(at);
    canvas.dataset.effects = 'ready';
    return true;
  }

  /** Draws the current frame as soon as its pictures are there; of several calls the last one counts. */
  refresh(): void {
    this.dirty = true;
    this.finished.update();
    this.finished.rest();
    this.wake();
    if (!this.drawing) void this.drawLatest();
  }

  private async drawLatest(): Promise<void> {
    this.drawing = true;
    try {
      while (this.dirty && !this.closed && !useVideo.getState().playing) {
        this.dirty = false;
        const { project, frame, detail } = useVideo.getState();
        const comp = currentComp(useVideo.getState());
        const near = layersAt(project, comp, frame);
        this.sources.computed.scale = detail;
        this.sources.keepOnly(near);
        await this.sources.prepare(near.filter((w) => w.seen));
        if (this.closed || useVideo.getState().playing) return;
        if (!usesEffects(project, comp, frame)) {
          await this.paint(project, comp, frame, detail);
          continue;
        }
        if (this.cost > SLOW_MS) {
          await this.paint(project, comp, frame, detail);
          if (this.dirty) continue;
        }
        const changed = new Promise<void>((resolve) => (this.wake = resolve));
        const began = performance.now();
        const full = this.paint(project, comp, frame, detail, Infinity).then(() => {
          const took = performance.now() - began;
          // A remembered picture says nothing about the work.
          if (took > SLOW_MS / 4) this.cost = took;
          if (took < LATE_MS) this.live = 0;
        });
        // A newer change does not wait for the end of this picture.
        await Promise.race([full, changed]);
      }
    } finally {
      this.drawing = false;
    }
  }

  private async start(): Promise<void> {
    const mine = ++this.turn;
    cancelAnimationFrame(this.loopId);
    this.sources.pause();
    this.backSound.stop();
    this.ready.clear();
    this.late.clear();
    this.finished.update();
    this.finished.stop();
    const { project, frame, seek, loop } = useVideo.getState();
    if (project !== this.liveFor) this.live = 0;
    this.liveFor = project;
    let comp = currentComp(useVideo.getState());
    let from = frame >= comp.length - 1 ? 0 : frame;
    this.shown = from;
    if (from !== frame) seek(from);
    const now = layersAt(project, comp, from);
    await Promise.all([this.sources.prepare(now), this.backSound.prepare(project, comp, from), this.finished.unpack(from, loop)]);
    if (mine !== this.turn) return;
    if (hasSound(project, comp)) await this.out.ready();
    if (mine !== this.turn) return;
    // Players need a moment to get going: the clock goes by what they have really played.
    const ahead = await this.sources.begin(now);
    if (mine !== this.turn) return;
    let began = performance.now() - ahead * 1000;
    let fps = comp.fps;
    let sounding = project;
    this.backSound.start(ahead * 1000);
    const tick = (time: number) => {
      if (mine !== this.turn) return;
      const s = useVideo.getState();
      comp = currentComp(s);
      if (comp.fps !== fps) {
        // The speed was changed on the way.
        from = s.frame;
        began = time;
        fps = comp.fps;
      }
      const at = from + (Math.max(0, time - began) / 1000) * exactFps(comp.fps);
      if (at >= comp.length) {
        if (!s.loop) {
          this.shown = comp.length - 1;
          s.seek(comp.length - 1);
          s.set({ playing: false });
          return;
        }
        this.shown = 0;
        s.seek(0);
        void this.start();
        return;
      }
      if (s.project !== sounding) {
        sounding = s.project;
        void this.backSound.prepare(s.project, comp, at).then(() => {
          if (mine === this.turn && useVideo.getState().project === sounding) this.backSound.start(performance.now() - time);
        });
      }
      const whole = Math.floor(at);
      const near = layersAt(s.project, comp, whole, { ahead: AHEAD_SECONDS });
      const current = layersAt(s.project, comp, at);
      this.sources.keepOnly(near);
      this.finished.update();
      void this.finished.unpack(whole, s.loop);
      if (!this.finished.covers(whole, HANDOVER)) this.sources.computed.play(near);
      this.makeReady(near, current);
      void this.sources.play(current);
      if (whole !== this.shown) {
        this.shown = whole;
        s.seek(whole);
      }
      if (!this.showFinished(comp, whole, s.detail)) void this.paint(s.project, comp, whole, s.detail, LIVE_SIDES[this.live], this.out.late);
      this.loopId = requestAnimationFrame(tick);
    };
    this.loopId = requestAnimationFrame(tick);
  }

  /** Puts the players of coming layers at their first moment, once. */
  private makeReady(near: readonly Wanted[], current: readonly Wanted[]): void {
    const running = new Set(current.map((w) => w.path));
    const coming = near.filter((w) => !running.has(w.path) && !this.ready.has(w.path));
    for (const w of coming) this.ready.add(w.path);
    // The next round of a repeated part comes back to the same player.
    for (const path of running) this.ready.delete(path);
    if (coming.length) void this.sources.prepare(coming);
  }

  private stop(): void {
    this.turn++;
    cancelAnimationFrame(this.loopId);
    this.sources.pause();
    this.backSound.stop();
    this.late.clear();
    this.finished.pack();
    this.refresh();
  }
}
