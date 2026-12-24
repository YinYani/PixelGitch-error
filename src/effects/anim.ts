/**
 * Time input of an animated effect. Every effect reads it through `motion()` and
 * moves its own quantities; without it (the editor) all offsets are zero, so the
 * static output is unchanged.
 */
export interface Anim {
  /** Loops completed so far (speed × layer time). Whole numbers close the loop. */
  turns: number;
  /** Motion amount 0..1. 0 freezes the effect completely. */
  amount: number;
  /** Whole-number rate of the secondary oscillations. */
  freq: number;
  /** Size multiplier for the structures the effect draws. */
  scale: number;
}

export interface Motion {
  /** True when something actually moves. */
  on: boolean;
  amount: number;
  scale: number;
  /** Oscillation in [-2a, 2a], exactly 0 at the start of the loop. */
  wave: (phase?: number) => number;
  /** Same, running `freq` times faster. */
  fast: (phase?: number) => number;
  /** Swell in [0, a], 0 at the start of the loop. */
  pulse: () => number;
  /**
   * Offset in [0, period). The distance covered per loop is exactly
   * amount × maxLaps periods: whole laps plus a back-and-forth for the rest,
   * so speed grows steadily with the amount and the loop still closes.
   */
  travel: (period: number, maxLaps?: number) => number;
  /**
   * Which of its `4 × freq` states a grain or block shows now. State 0 is the
   * static one. `pick` (0..1) decides whether it takes part at this amount,
   * `phase` (0..1) staggers the moments of change.
   */
  state: (pick: number, phase: number) => number;
}

const TAU = Math.PI * 2;
const frac = (v: number) => v - Math.floor(v);

/** Distance per lap of `u + k/2π · sin(2πu)`, k ≥ 1: how much the back-and-forth adds. */
const pathOf = (k: number) => 1 + (2 / Math.PI) * (Math.sqrt(k * k - 1) - Math.acos(1 / k));

/** Position (in periods) after `turns` loops when one loop covers `length` periods. */
function cycleOffset(turns: number, length: number): number {
  const laps = Math.floor(length);
  const theta = TAU * frac(turns);
  if (laps === 0) return (length / 4) * Math.sin(theta);
  const target = length / laps;
  let lo = 1;
  let hi = 8;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (pathOf(mid) < target) lo = mid;
    else hi = mid;
  }
  return laps * frac(turns) + ((laps * lo) / TAU) * Math.sin(theta);
}

export function motion(anim: Anim | undefined): Motion {
  const a = anim ? Math.min(1, Math.max(0, anim.amount)) : 0;
  const turns = anim ? anim.turns : 0;
  const freq = anim ? Math.max(1, Math.round(anim.freq)) : 1;
  // Reducing to one lap first makes turns = 0 and turns = 1 bit-identical.
  const theta = TAU * frac(turns);
  const fastTheta = TAU * frac(turns * freq);
  const on = a > 0 && (frac(turns) !== 0 || frac(turns * freq) !== 0);
  return {
    on,
    amount: a,
    scale: anim && anim.scale > 0 ? anim.scale : 1,
    wave: (phase = 0) => (a > 0 ? a * (Math.sin(theta + phase) - Math.sin(phase)) : 0),
    fast: (phase = 0) => (a > 0 ? a * (Math.sin(fastTheta + phase) - Math.sin(phase)) : 0),
    pulse: () => (a * (1 - Math.cos(theta))) / 2,
    travel: (period, maxLaps = 2) => (a > 0 ? frac(cycleOffset(turns, a * maxLaps)) * period : 0),
    state: (pick, phase) => {
      if (pick >= a) return 0;
      const states = 4 * freq;
      return Math.floor(frac(turns) * states + phase) % states;
    },
  };
}
