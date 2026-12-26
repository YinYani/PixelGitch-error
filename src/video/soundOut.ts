import type { Sides } from './loudness';
import { SOUND_RATE } from './mixer';

/**
 * Where the sound of the preview goes: every player through its own loudness and
 * balance to its track, and all of them through a limiter to the speakers. The
 * players alone could neither be louder than their files nor have a balance.
 */

/** Changes of loudness are spread over so many seconds, or they would crackle. */
const SMOOTH = 0.006;
/** The same border as in the file, dB; the browser makes everything louder by itself, which is taken back. */
const LIMIT = { threshold: -0.45, ratio: 20 };
const MAKEUP = 10 ** ((-LIMIT.threshold * (1 - 1 / LIMIT.ratio) * 0.6) / 20);

/** Peaks of the last moment on both sides, 1 = as loud as a file can be. */
class Meter {
  private readonly sides: AnalyserNode[];
  private readonly numbers = new Float32Array(2048);
  constructor(node: AudioNode) {
    const split = new ChannelSplitterNode(node.context, { numberOfOutputs: 2 });
    node.connect(split);
    this.sides = [0, 1].map((side) => {
      const look = new AnalyserNode(node.context, { fftSize: this.numbers.length });
      split.connect(look, side);
      return look;
    });
  }
  read(): Sides {
    const [left, right] = this.sides.map((look) => {
      look.getFloatTimeDomainData(this.numbers);
      return this.numbers.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    });
    return [left, right];
  }
}

interface Line {
  source: MediaElementAudioSourceNode;
  loud: GainNode;
  sides: GainNode[];
  end: ChannelMergerNode;
  bus: string;
}

const stereo = { channelCount: 2, channelCountMode: 'explicit' } as const;

/** The one that belongs to the open preview. */
let open: SoundOut | null = null;
/** Peaks of a track, or of everything together; null = nothing has been played yet. */
export const peaksOf = (bus?: string): Sides | null => open?.peaks(bus) ?? null;

export class SoundOut {
  private context: AudioContext | null = null;
  private whole!: { input: GainNode; meter: Meter };
  private buses = new Map<string, { input: GainNode; meter: Meter }>();
  private lines = new Map<HTMLMediaElement, Line>();

  constructor() {
    open = this;
  }

  /** Browsers let a page sound only after a press, so it is made at the first play. */
  start(): { context: AudioContext; input: AudioNode } {
    if (!this.context) {
      const context = (this.context = new AudioContext({ sampleRate: SOUND_RATE }));
      const input = new GainNode(context, stereo);
      const limiter = new DynamicsCompressorNode(context, { ...LIMIT, knee: 0, attack: 0.002, release: 0.05 });
      input
        .connect(limiter)
        .connect(new GainNode(context, { gain: 1 / MAKEUP }))
        .connect(context.destination);
      this.whole = { input, meter: new Meter(input) };
    }
    if (this.context.state === 'suspended') void this.context.resume();
    return { context: this.context, input: this.whole.input };
  }

  /** Resolves when the way to the speakers is open; a browser that does not open it is not waited for. */
  async ready(): Promise<void> {
    const { context } = this.start();
    if (context.state === 'running') return;
    await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 1000))]);
  }

  /** Seconds a sound is on its way to the ear. */
  get late(): number {
    const { context } = this;
    return context ? Math.min(0.4, context.baseLatency + (context.outputLatency || 0)) : 0;
  }

  private bus(name: string): AudioNode {
    let bus = this.buses.get(name);
    if (!bus) {
      const { context, input: whole } = this.start();
      const input = new GainNode(context, stereo);
      input.connect(whole);
      this.buses.set(name, (bus = { input, meter: new Meter(input) }));
    }
    return bus.input;
  }

  /** Sets how a player is heard. */
  set(el: HTMLMediaElement, { level, sides, bus }: { level: number; sides: Sides; bus: string }): void {
    const { context } = this.start();
    let line = this.lines.get(el);
    if (!line) {
      const source = new MediaElementAudioSourceNode(context, { mediaElement: el });
      // One channel goes to both sides as loud as it is.
      const loud = new GainNode(context, { ...stereo, gain: level });
      const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
      const end = new ChannelMergerNode(context, { numberOfInputs: 2 });
      source.connect(loud).connect(split);
      const gains = sides.map((gain, side) => {
        const node = new GainNode(context, { gain });
        split.connect(node, side);
        node.connect(end, 0, side);
        return node;
      });
      end.connect(this.bus(bus));
      this.lines.set(el, (line = { source, loud, sides: gains, end, bus }));
    }
    if (line.bus !== bus) {
      line.end.disconnect();
      line.end.connect(this.bus(bus));
      line.bus = bus;
    }
    const now = context.currentTime;
    line.loud.gain.setTargetAtTime(level, now, SMOOTH);
    line.sides.forEach((node, side) => node.gain.setTargetAtTime(sides[side], now, SMOOTH));
  }

  /** Lets go of a player that is closed. */
  drop(el: HTMLMediaElement): void {
    const line = this.lines.get(el);
    line?.source.disconnect();
    line?.end.disconnect();
    this.lines.delete(el);
  }

  peaks(bus?: string): Sides | null {
    if (!this.context) return null;
    return (bus === undefined ? this.whole : this.buses.get(bus))?.meter.read() ?? null;
  }

  close(): void {
    if (open === this) open = null;
    void this.context?.close();
    this.context = null;
    this.lines.clear();
    this.buses.clear();
  }
}
