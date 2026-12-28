/** Finds the beats of a music, so that cuts can land on them. */

/** Loudness is measured this often, seconds. */
const HOP = 0.01;
/** Borders between the bands, Hz: drums, voices and cymbals are heard apart. */
const BANDS = [150, 600, 2400];
/** Time between two beats, seconds. */
const PERIOD = { min: 0.3, max: 1, usual: 0.5 };
/** How much alike the sound has to be from beat to beat, 0..1. Noise and speech stay below. */
const SURE = 0.2;
/** Quieter than this is silence. */
const SILENCE = 1e-4;
/** A sound that changes less than this from step to step is steady: a hum or a tone. */
const STEADY = 0.02;
/** How strictly the beats keep their distance. */
const TIGHT = 100;

/** Seconds between two cuts when there is no music, or none with a beat. */
export const REGULAR = 0.5;

/** How suddenly the sound becomes louder at every step; 0 on average, 1 = usual. null = nothing is heard. */
function onsets(sound: Float32Array, rate: number): Float32Array | null {
  const step = Math.round(rate * HOP);
  const count = Math.floor(sound.length / step);
  const pulls = BANDS.map((hz) => 1 - Math.exp((-2 * Math.PI * hz) / rate));
  const low = BANDS.map(() => 0);
  let before: number[] | null = null;
  let loudest = 0;
  const rise = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const sums = new Array<number>(BANDS.length + 1).fill(0);
    for (let k = i * step; k < (i + 1) * step; k++) {
      let under = 0;
      for (let b = 0; b < BANDS.length; b++) {
        low[b] += pulls[b] * (sound[k] - low[b]);
        sums[b] += (low[b] - under) ** 2;
        under = low[b];
      }
      sums[BANDS.length] += (sound[k] - under) ** 2;
    }
    const levels = sums.map((sum) => Math.sqrt(sum / step));
    loudest = Math.max(loudest, ...levels);
    const heard = levels.map((level) => Math.log(1 + 100 * level));
    // The sound may simply begin in the middle: that is no beat.
    if (before) for (let b = 0; b < heard.length; b++) rise[i] += Math.max(0, heard[b] - before[b]);
    before = heard;
  }
  if (loudest < SILENCE) return null;
  const smooth = rise.map((v, i) => v / 2 + ((rise[i - 1] ?? 0) + (rise[i + 1] ?? 0)) / 4);
  const mean = smooth.reduce((a, b) => a + b, 0) / count;
  const spread = Math.sqrt(smooth.reduce((a, b) => a + (b - mean) ** 2, 0) / count);
  return spread > STEADY ? smooth.map((v) => (v - mean) / spread) : null;
}

/** Steps between two beats; null = the sound has no beat. */
function periodOf(rise: Float32Array): number | null {
  let best = { score: 0, alike: 0, lag: 0 };
  for (let lag = Math.round(PERIOD.min / HOP); lag <= Math.min(PERIOD.max / HOP, rise.length / 2); lag++) {
    let sum = 0;
    for (let i = lag; i < rise.length; i++) sum += rise[i] * rise[i - lag];
    const alike = sum / (rise.length - lag);
    // Twice or half as fast fits almost as well; the usual speed is preferred.
    const score = alike * Math.exp(-0.5 * (Math.log2((lag * HOP) / PERIOD.usual) / 0.9) ** 2);
    if (score > best.score) best = { score, alike, lag };
  }
  return best.alike >= SURE ? best.lag : null;
}

/** Moments of the beats, seconds; empty when there are none. */
export function findBeats(sound: Float32Array, rate: number): number[] {
  const rise = onsets(sound, rate);
  const period = rise && periodOf(rise);
  if (!rise || !period) return [];
  // The best chain of beats that ends at every step: loud onsets at even distances.
  const score = new Float32Array(rise.length);
  const last = new Int32Array(rise.length).fill(-1);
  for (let i = 0; i < rise.length; i++) {
    let best = 0;
    for (let k = Math.max(0, i - 2 * period); k <= i - Math.ceil(period / 2); k++) {
      const chain = score[k] - TIGHT * Math.log((i - k) / period) ** 2;
      if (chain > best) [best, last[i]] = [chain, k];
    }
    score[i] = rise[i] + best;
  }
  let at = rise.length - 1;
  for (let i = Math.max(0, rise.length - period); i < rise.length; i++) if (score[i] > score[at]) at = i;
  const beats: number[] = [];
  for (; at >= 0; at = last[at]) beats.unshift(at * HOP);
  return beats;
}

/** Beats of a sound of `lap` seconds that is played again and again for `seconds`. */
export const repeatBeats = (beats: readonly number[], lap: number, seconds: number): number[] =>
  Array.from({ length: Math.ceil(seconds / lap) }, (_, i) => beats.filter((b) => b < lap).map((b) => b + i * lap)).flat();

/** All places for cuts inside `seconds`. Where the music is silent the rhythm goes on evenly. */
export function rhythm(beats: readonly number[], seconds: number): number[] {
  const inside = beats.filter((b) => b > 0 && b < seconds);
  const gaps = inside.slice(1).map((b, i) => b - inside[i]);
  const period = gaps.sort((a, b) => a - b)[gaps.length >> 1] ?? REGULAR;
  const all: number[] = [];
  // Before the first beat it is counted back from it.
  for (let b = (inside[0] ?? period) - period; b > period / 2; b -= period) all.unshift(b);
  for (const [i, b] of (inside.length ? inside : [period]).entries()) {
    all.push(b);
    const next = inside[i + 1] ?? seconds;
    for (let more = b + period; more < next - period / 2; more += period) all.push(more);
  }
  return all.filter((b) => b < seconds);
}
