import { create } from 'zustand';
import { laneCount } from '../gif/pool';
import { currentComp, useVideo } from '../store/video';
import { layersAt, usesEffects } from './compose';
import { hasEffects } from './effects';
import { FrameMaker } from './export';
import { runsByItself } from './generate/ask';
import { maskOf } from './generate/mask';
import { budget, deviceMemory } from './memory';
import { isSound, type Composition, type Project } from './model';

/**
 * Finished frames of the open composition. While nothing is changed, frames that are
 * too slow to be drawn during playback (effects, fractals, backgrounds) are made in full
 * quality and kept packed; playback takes them from here, even the first time.
 */

/** Nothing was changed for so long, ms. */
const REST_MS = 700;
/** Longer side of a finished frame, px: more than a screen shows. */
const SIDE = 1920;
const QUALITY = 0.92;
/** Frames unpacked before their turn. */
const DECODED = 8;
const MOST_BYTES = budget(256);
/** A small device has enough to do with what is seen now, and a phone lives on its battery. */
const canFill = () => laneCount() > 2 && deviceMemory >= 4 && !matchMedia('(pointer: coarse)').matches;

/** Finished parts of the open composition, frames: from … to (not with it). */
export const useReady = create<{ parts: [from: number, to: number][] }>(() => ({ parts: [] }));

interface Shown {
  project: Project;
  comp: Composition;
  detail: number;
}

/** Everything about a composition that is seen, except its layers. */
const frameOf = ({ width, height, fps, background, tracks }: Composition) => [width, height, fps, background, tracks] as const;

/** Frames that look different after a change; null = all of them. */
function changedParts(old: Shown, now: Shown): [number, number][] | null {
  if (old.comp.id !== now.comp.id || old.detail !== now.detail) return null;
  const same = old.comp === now.comp;
  const nested = now.comp.layers.some((l) => l.kind === 'comp') || old.comp.layers.some((l) => l.kind === 'comp');
  if (nested && old.project.comps !== now.project.comps && now.project.comps.some((c) => c.id !== now.comp.id && !old.project.comps.includes(c))) return null;
  if (same) return [];
  const [a, b] = [frameOf(old.comp), frameOf(now.comp)];
  if (a.some((v, i) => v !== b[i])) return null;
  const before = new Map(old.comp.layers.map((l) => [l.id, l]));
  const after = new Map(now.comp.layers.map((l) => [l.id, l]));
  const stayed = (list: Composition['layers'], other: Map<string, unknown>) => list.filter((l) => other.has(l.id)).map((l) => l.id);
  if (stayed(old.comp.layers, after).join() !== stayed(now.comp.layers, before).join()) return null;
  const changed = [...old.comp.layers.filter((l) => after.get(l.id) !== l), ...now.comp.layers.filter((l) => before.get(l.id) !== l)].filter((l) => !isSound(l));
  if (!changed.length) return [];
  // These look at more than their own moment: at the whole clip below them, or at another layer.
  if ([...old.comp.layers, ...now.comp.layers].some((l) => (l.kind === 'adjust' && hasEffects(l)) || maskOf(l))) return null;
  return changed.map((l) => [Math.floor(l.start), Math.ceil(l.start + l.length)]);
}

/** Whether playback cannot draw a frame in time. */
const isSlow = (p: Project, comp: Composition, at: number) =>
  usesEffects(p, comp, at) || layersAt(p, comp, at).some(({ seen, shot, layer }) => seen && shot && (runsByItself(layer) || layer.keys));

export class ReadyFrames {
  private readonly packed = new Map<number, Blob>();
  private bytes = 0;
  private readonly open = new Map<number, { picture: ImageBitmap | null; done: Promise<void> }>();
  private shown: Shown | null = null;
  private timer = 0;
  /** Every filling gets a number; an older one ends. */
  private turn = 0;
  private maker: FrameMaker | null = null;
  /** A project whose frames cannot be made: it is not tried again and again. */
  private failed: Project | null = null;

  /** `busy` = the preview is still drawing what is seen now. */
  constructor(private readonly busy: () => boolean) {}

  /** Takes over the present state and forgets the frames that look different now. */
  update(): void {
    const s = useVideo.getState();
    const now = { project: s.project, comp: currentComp(s), detail: s.detail };
    const old = this.shown;
    if (old && old.project === now.project && old.comp === now.comp && old.detail === now.detail) return;
    this.shown = now;
    this.stop();
    const parts = old ? changedParts(old, now) : null;
    if (parts && !parts.length) return;
    for (const at of [...this.packed.keys()]) if (!parts || parts.some(([from, to]) => at >= from && at < to)) this.drop(at);
    this.tell();
  }

  private drop(at: number): void {
    this.bytes -= this.packed.get(at)?.size ?? 0;
    this.packed.delete(at);
    this.shut(at);
  }

  private shut(at: number): void {
    this.open.get(at)?.picture?.close();
    this.open.delete(at);
  }

  private tell(): void {
    const parts: [number, number][] = [];
    for (const at of [...this.packed.keys()].sort((a, b) => a - b)) {
      const last = parts.at(-1);
      if (last?.[1] === at) last[1]++;
      else parts.push([at, at + 1]);
    }
    useReady.setState({ parts });
  }

  /** Begins to fill as soon as nothing has changed for a while. */
  rest(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      const { playing, exporting, project } = useVideo.getState();
      if (playing || exporting.status === 'busy' || document.hidden || project === this.failed || this.maker || !canFill()) return;
      if (this.busy()) this.rest();
      else void this.fill();
    }, REST_MS);
  }

  stop(): void {
    this.turn++;
    clearTimeout(this.timer);
    this.maker?.close();
    this.maker = null;
  }

  private async fill(): Promise<void> {
    this.update();
    const { project, comp, detail } = this.shown!;
    if (!project.comps.some((c) => c.layers.some((l) => hasEffects(l) || l.gen))) return;
    const from = Math.min(useVideo.getState().frame, comp.length - 1);
    const todo = Array.from({ length: Math.ceil(comp.length) }, (_, i) => (from + i) % Math.ceil(comp.length)).filter(
      (at) => !this.packed.has(at) && isSlow(project, comp, at),
    );
    if (!todo.length || this.bytes >= MOST_BYTES) return;
    const mine = ++this.turn;
    const live = () => mine === this.turn;
    const k = Math.min(detail, SIDE / Math.max(comp.width, comp.height));
    const maker = new FrameMaker(project, comp, Math.max(1, Math.round(comp.width * k)), Math.max(1, Math.round(comp.height * k)), false, true);
    this.maker = maker;
    const coming: { at: number; frame: Awaited<ReturnType<FrameMaker['begin']>> }[] = [];
    try {
      for (let next = 0; live() && this.bytes < MOST_BYTES && (next < todo.length || coming.length); ) {
        while (live() && next < todo.length && coming.length < maker.ahead) {
          const at = todo[next++];
          coming.push({ at, frame: await maker.begin(at, todo.slice(next, next + 1)) });
        }
        const { at, frame } = coming.shift()!;
        await frame.done;
        if (!live()) return;
        const blob = await new Promise<Blob | null>((resolve) => frame.canvas.toBlob(resolve, 'image/webp', QUALITY));
        if (!live()) return;
        if (!blob) throw new Error('memory');
        maker.give(frame);
        this.packed.set(at, blob);
        this.bytes += blob.size;
        this.tell();
      }
    } catch (err) {
      if (!live()) return;
      // The preview goes on without them, and the panel says which effect has failed.
      this.failed = project;
      console.warn(err);
    } finally {
      if (live()) this.stop();
    }
  }

  has(at: number): boolean {
    return this.packed.has(at);
  }

  /** Whether the frames from here on are finished for a moment. */
  covers(at: number, frames: number): boolean {
    const end = Math.min(at + frames, Math.ceil(this.shown?.comp.length ?? 0));
    for (let i = at; i < end; i++) if (!this.packed.has(i)) return false;
    return true;
  }

  /** Unpacks the frames that come next and forgets those that are over; ends when the first one is there. */
  async unpack(at: number, loop: boolean): Promise<void> {
    const length = Math.ceil(this.shown?.comp.length ?? 0);
    const near = new Set<number>();
    for (let i = 0; i < DECODED; i++) if (at + i < length || loop) near.add((at + i) % length);
    for (const i of [...this.open.keys()]) if (!near.has(i)) this.shut(i);
    for (const i of near) {
      const blob = this.packed.get(i);
      if (!blob || this.open.has(i)) continue;
      const item = { picture: null as ImageBitmap | null, done: Promise.resolve() };
      item.done = createImageBitmap(blob).then(
        (picture) => {
          if (this.open.get(i) === item) item.picture = picture;
          else picture.close();
        },
        () => {
          if (this.open.get(i) === item) this.drop(i);
        },
      );
      this.open.set(i, item);
    }
    await this.open.get(at)?.done;
  }

  picture(at: number): ImageBitmap | null {
    return this.open.get(at)?.picture ?? null;
  }

  /** Playback is over: unpacked frames only take room. */
  pack(): void {
    for (const at of [...this.open.keys()]) this.shut(at);
  }

  close(): void {
    this.stop();
    this.pack();
    this.packed.clear();
    this.bytes = 0;
    this.shown = null;
    this.tell();
  }
}
