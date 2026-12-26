import { hash, TAU } from '../../fractals/core';
import { valueAt, type Composition, type Layer } from '../model';
import { ownFrame } from './ask';
import type { ParticleLayer, ParticleLook } from './kinds';
import { GEN_DEFAULTS, type GenValue } from './values';

/**
 * Particles without memory: where each one is follows from its number and the
 * moment alone. So any frame can be drawn first, and the file shows the same as
 * the preview. What changes on the way (amount, gravity) is summed up in tables.
 */

/** Steps of the tables for a second. */
const STEPS = 60;
/** Sizes of drawn stamps; nothing bigger than a stamp of the screen is needed. */
const STAMP = 128;
const STAMPS = 600;
/** The field that pushes particles around: size of its waves in px and their speed. */
const FIELD = { size: 260, speed: 0.9 };

/** A shape particles are born on: places in the composition at a frame of it. */
export type Birthplace = (pick: number, u: number, v: number, frame: number) => [x: number, y: number] | null;

interface Table {
  begin: number;
  /** Born until the step. */
  born: number[];
  /** Speed and way that gravity alone gives until the step. */
  speed: number[];
  way: number[];
  /** The longest life so far. */
  life: number;
}

export class Particles {
  private tables = new WeakMap<Layer, { fps: number; table: Table }>();
  private stamps = new Map<string, HTMLCanvasElement>();

  /** Draws the layer into `ctx`, whose units are already those of the composition. */
  draw(ctx: CanvasRenderingContext2D, comp: Composition, layer: Layer, seconds: number, scale: number, birthplace?: Birthplace): void {
    const gen = layer.gen as ParticleLayer;
    const { fps } = comp;
    const frame = (t: number) => ownFrame(layer, t, fps);
    const v = (key: GenValue, t: number) => (layer.keys?.[key] ? valueAt(layer, key, frame(t)) : (layer.values[key] ?? GEN_DEFAULTS[key]));
    const table = this.tableOf(layer, gen, v, fps, seconds);
    const now = read(table.born, table.begin, seconds);
    const speedNow = read(table.speed, table.begin, seconds);
    const wayNow = read(table.way, table.begin, seconds);
    const first = Math.max(0, Math.ceil(read(table.born, table.begin, seconds - table.life) - 1e-9));
    const base = ctx.getTransform();
    ctx.globalCompositeOperation = gen.shine ? 'lighter' : 'source-over';
    for (let i = first; i < now; i++) {
      const born = gen.burst ? table.begin : when(table.born, table.begin, i);
      const age = seconds - born;
      if (age < 0) continue;
      const r = (k: number) => hash(i, k, gen.seed);
      const vary = v('partVary', born) / 100;
      const life = v('partLife', born) * (1 - vary * 0.7 * r(1));
      const q = age / life;
      if (q >= 1) continue;

      let place: [number, number] | null;
      if (birthplace) {
        place = birthplace(r(2), r(3), r(4), layer.start + frame(born));
        if (!place) return;
      } else {
        place = [
          ((v('partX', born) + (r(2) - 0.5) * v('partWidth', born)) / 100) * comp.width,
          ((v('partY', born) + (r(3) - 0.5) * v('partHeight', born)) / 100) * comp.height,
        ];
      }
      const angle = ((v('partWay', born) + (r(5) - 0.5) * v('partSpread', born) - 90) / 360) * TAU;
      const speed = v('partSpeed', born) * (1 - vary * r(6));
      const [vx, vy] = [Math.cos(angle) * speed, Math.sin(angle) * speed];
      const fallen = speedNow - read(table.speed, table.begin, born);
      let x = place[0] + vx * age;
      let y = place[1] + vy * age + (wayNow - read(table.way, table.begin, born) - read(table.speed, table.begin, born) * age);
      const push = v('partTurbulence', seconds);
      if (push) {
        // Neighbours are pushed alike, which makes streams; the longer they fly, the further.
        const k = push * Math.min(1, age / 1.5);
        const [a, b, c] = [x / FIELD.size, y / FIELD.size, seconds * FIELD.speed];
        const own = r(7) * 1.6;
        x += k * (0.6 * Math.sin(b * 2.1 + c + own) + 0.4 * Math.sin(a * 1.3 - b * 3.7 - c * 1.7 + own * 2));
        y += k * (0.6 * Math.sin(a * 1.9 - c * 0.8 + own + 2) + 0.4 * Math.sin(b * 1.1 + a * 3.1 + c * 1.4 + own * 2));
      }
      const size = v('partSize', born) * (1 - vary * 0.75 * r(8)) * (1 + (v('partSizeEnd', born) / 100 - 1) * q);
      const fade = v('partFade', born) / 100;
      const alpha = fade ? Math.min(1, q / (fade * 0.3), (1 - q) / fade) : 1;
      if (size <= 0 || alpha <= 0) continue;
      const reach = size * 3;
      if (x < -reach || y < -reach || x > comp.width + reach || y > comp.height + reach) continue;

      const mixed = (from: GenValue, to: GenValue) => {
        const a = v(from, born);
        return Math.round((a + (v(to, born) - a) * q) / 5) * 5;
      };
      const stamp = this.stamp(gen.look, mixed('partR', 'partR2'), mixed('partG', 'partG2'), mixed('partB', 'partB2'));
      ctx.setTransform(base);
      ctx.translate(x, y);
      ctx.globalAlpha = alpha;
      let long = 1;
      if (gen.look === 'streak') {
        const fall = vy + fallen;
        ctx.rotate(Math.atan2(fall, vx));
        long = 1 + Math.min(14, (Math.hypot(vx, fall) * 0.045) / size);
      } else if (gen.look !== 'dot' && gen.look !== 'glow') {
        ctx.rotate(((r(9) * 360 + v('partSpin', born) * age * (r(10) < 0.5 ? -1 : 1)) / 360) * TAU);
      }
      // Smaller than a pixel would flicker: it stays a pixel and gets paler.
      const least = Math.max(size, 1 / scale);
      if (least > size) ctx.globalAlpha = alpha * (size / least) ** 2;
      ctx.drawImage(stamp, (-least * long) / 2, -least / 2, least * long, least);
    }
    ctx.setTransform(base);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private tableOf(layer: Layer, gen: ParticleLayer, v: (key: GenValue, t: number) => number, fps: number, until: number): Table {
    let entry = this.tables.get(layer);
    if (!entry || entry.fps !== fps) {
      const begin = Math.min(0, layer.offset);
      // The life at the beginning is how long the air has been filling up.
      const before = gen.ready && !gen.burst ? v('partLife', begin) : 0;
      entry = { fps, table: { begin: begin - before, born: [0], speed: [0], way: [0], life: 0 } };
      this.tables.set(layer, entry);
    }
    const { table } = entry;
    const { begin, born, speed, way } = table;
    const last = Math.ceil((until - begin) * STEPS) + 1;
    for (let i = born.length - 1; i < last; i++) {
      const t = begin + i / STEPS;
      const g = v('partGravity', t) / STEPS;
      born.push(gen.burst ? Math.round(v('partRate', begin)) : born[i] + v('partRate', t) / STEPS);
      speed.push(speed[i] + g);
      way.push(way[i] + (speed[i] + g / 2) / STEPS);
      table.life = Math.max(table.life, v('partLife', t));
    }
    return table;
  }

  private stamp(look: ParticleLook, r: number, g: number, b: number): HTMLCanvasElement {
    const key = `${look}${r},${g},${b}`;
    let c = this.stamps.get(key);
    if (c) return c;
    if (this.stamps.size >= STAMPS) this.stamps.delete(this.stamps.keys().next().value!);
    c = document.createElement('canvas');
    c.width = c.height = STAMP;
    const ctx = c.getContext('2d')!;
    const half = STAMP / 2;
    const colour = (alpha: number) => `rgba(${r},${g},${b},${alpha})`;
    ctx.fillStyle = colour(1);
    ctx.translate(half, half);
    ctx.beginPath();
    if (look === 'glow') {
      const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, half);
      // A light core, then a slope like that of a real glow.
      soft.addColorStop(0, `rgba(${(r + 255) >> 1},${(g + 255) >> 1},${(b + 255) >> 1},1)`);
      for (const [at, alpha] of [[0.16, 0.95], [0.32, 0.5], [0.55, 0.18], [0.8, 0.04], [1, 0]]) soft.addColorStop(at, colour(alpha));
      ctx.fillStyle = soft;
      ctx.arc(0, 0, half, 0, TAU);
    } else if (look === 'square') ctx.rect(-half * 0.8, -half * 0.8, half * 1.6, half * 1.6);
    else if (look === 'star') {
      for (let i = 0; i < 10; i++) {
        const [a, d] = [(i / 10) * TAU - TAU / 4, (i % 2 ? 0.42 : 0.98) * half];
        ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
    } else ctx.arc(0, 0, half * 0.97, 0, TAU);
    ctx.fill();
    this.stamps.set(key, c);
    return c;
  }
}

/** A table between two of its steps. */
function read(list: readonly number[], begin: number, t: number): number {
  const at = (t - begin) * STEPS;
  if (at <= 0) return list[0];
  const i = Math.min(list.length - 2, Math.floor(at));
  return list[i] + (list[i + 1] - list[i]) * Math.min(1, at - i);
}

/** The moment when the table reaches `value`. */
function when(list: readonly number[], begin: number, value: number): number {
  let [low, high] = [0, list.length - 1];
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (list[mid] <= value) low = mid;
    else high = mid;
  }
  const step = list[high] - list[low];
  return begin + (low + (step > 0 ? (value - list[low]) / step : 0)) / STEPS;
}

