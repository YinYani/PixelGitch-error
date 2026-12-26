import { mixSound, SOUND_RATE } from './mixer';
import { canSound, exactFps, findComp, type Composition, type Project } from './model';
import type { SoundOut } from './soundOut';
import { isRemapped } from './time';

/** Sound of layers that run backwards in the preview: no player can do it, so it comes from the mixer of the export. */

const STRETCH = 3;
/** The preview does not wait longer for the first stretch. */
const PATIENCE_MS = 5000;
/** Work for the preview is never stopped halfway: that would end FFmpeg, and the next play needs the same sound. */
const never = new AbortController().signal;

const runsBack = (p: Project, comp: Composition, depth = 0): boolean =>
  comp.layers.some((l) => {
    if (l.muted || !canSound(p, l)) return false;
    if (l.reverse || isRemapped(l)) return true;
    const inner = depth < 8 ? findComp(p, l.compId) : undefined;
    return !!inner && runsBack(p, inner, depth + 1);
  });

export class BackSound {
  private playing = new Set<AudioBufferSourceNode>();
  private turn = 0;
  private stretches: Promise<Float32Array<ArrayBuffer> | null>[] = [];
  private make: (i: number) => Promise<Float32Array<ArrayBuffer> | null> = () => Promise.resolve(null);
  private count = 0;

  constructor(private readonly out: SoundOut) {}

  /** Gets the sound from frame `from` on; resolves when its beginning is there or takes too long. */
  async prepare(p: Project, comp: Composition, from: number): Promise<void> {
    this.stop();
    if (!runsBack(p, comp)) return;
    const [begin, end] = [from / exactFps(comp.fps), comp.length / exactFps(comp.fps)];
    this.count = Math.ceil((end - begin) / STRETCH);
    this.make = (i) => {
      const at = begin + i * STRETCH;
      return mixSound(p, comp, at, Math.min(end, at + STRETCH), (w) => w.rate < 0, never).catch(() => null);
    };
    const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
    await Promise.race([this.stretch(0), late]);
  }

  private stretch(i: number) {
    return (this.stretches[i] ??= this.make(i));
  }

  /** Begins; the frame given to `prepare` was shown `ago` ms before. */
  start(ago = 0): void {
    if (!this.count) return;
    const mine = ++this.turn;
    const { context, input } = this.out.start();
    const zero = context.currentTime - ago / 1000;
    void (async () => {
      for (let i = 0; i < this.count; i++) {
        const sound = await this.stretch(i);
        if (mine !== this.turn) return;
        if (sound) this.play(context, input, sound, zero + i * STRETCH);
        // One stretch is always ready before it is needed.
        const spare = zero + (i - 0.5) * STRETCH - context.currentTime;
        if (spare > 0) await new Promise((resolve) => setTimeout(resolve, spare * 1000));
        if (mine !== this.turn) return;
      }
    })();
  }

  private play(context: AudioContext, input: AudioNode, sound: Float32Array<ArrayBuffer>, when: number): void {
    const length = sound.length / 2;
    const late = Math.max(0, context.currentTime - when);
    if (late >= length / SOUND_RATE) return;
    const buffer = context.createBuffer(2, length, SOUND_RATE);
    for (const side of [0, 1]) {
      const to = buffer.getChannelData(side);
      for (let i = 0; i < length; i++) to[i] = sound[i * 2 + side];
    }
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(input);
    node.onended = () => this.playing.delete(node);
    node.start(Math.max(when, context.currentTime), late);
    this.playing.add(node);
  }

  stop(): void {
    this.turn++;
    this.count = 0;
    this.stretches = [];
    for (const node of this.playing) node.stop();
    this.playing.clear();
  }
}
