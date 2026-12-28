import type { BlendMode } from '../blend';

/** What an automatic montage may do, and how often. */

export const STYLES = ['calm', 'glitch', 'chaos'] as const;
export type StyleId = (typeof STYLES)[number];

type Range = readonly [min: number, max: number];

export interface Style {
  /** Length of a piece, seconds. */
  piece: Range;
  /** One of them is taken for every video; more often repeated = more likely. */
  speeds: readonly number[];
  /* Chances, 0..1. */
  reverse: number;
  /** The end of a piece stands still. */
  freeze: number;
  /** A piece grows out of the one before instead of a hard cut. */
  dissolve: number;
  /** A white flash on the cut. */
  flash: number;
  /** Another piece shines through for a moment. */
  ghost: number;
  /** The picture jumps closer on the cut. */
  punch: number;
  /** A piece has effects. */
  affected: number;
  /** An effect lasts only for a moment after the cut. */
  burst: number;
  /** Effects of one piece, at most. */
  most: number;
  /** Strength of the effects, %. */
  strength: Range;
  effects: readonly string[];
  /** How ghosts are mixed with the picture. */
  blends: readonly BlendMode[];
  /** Opacity of the ghosts, %. */
  shine: Range;
}

const DAMAGE = ['rgbSplit', 'mcuGlitch', 'jpegCorrupt', 'bitCorrupt', 'scanlines', 'pixelSort', 'dctBlocks', 'noise'];

export const STYLE: Record<StyleId, Style> = {
  calm: {
    piece: [2, 4],
    speeds: [1, 1, 1, 0.75, 0.5],
    reverse: 0,
    freeze: 0.1,
    dissolve: 0.6,
    flash: 0,
    ghost: 0.1,
    punch: 0,
    affected: 0.25,
    burst: 0,
    most: 1,
    strength: [15, 40],
    effects: ['noise', 'scanlines', 'colorMap', 'perlinDrift'],
    blends: ['screen', 'softLight'],
    shine: [20, 35],
  },
  glitch: {
    piece: [0.8, 2.2],
    speeds: [1, 1, 1, 0.5, 1.5, 2],
    reverse: 0.1,
    freeze: 0.25,
    dissolve: 0.1,
    flash: 0.12,
    ghost: 0.3,
    punch: 0.3,
    affected: 0.7,
    burst: 0.6,
    most: 2,
    strength: [50, 110],
    effects: DAMAGE,
    blends: ['screen', 'difference', 'lighten', 'hardLight'],
    shine: [35, 65],
  },
  chaos: {
    piece: [0.3, 1.1],
    speeds: [1, 0.5, 1.5, 2, 3, 4],
    reverse: 0.25,
    freeze: 0.35,
    dissolve: 0,
    flash: 0.25,
    ghost: 0.5,
    punch: 0.6,
    affected: 0.95,
    burst: 0.35,
    most: 3,
    strength: [90, 180],
    effects: [...DAMAGE, 'melt', 'liquid', 'pixelate', 'trails', 'halftone', 'posterize', 'colorMap', 'hybridEngine', 'apocalypse'],
    blends: ['difference', 'add', 'hardLight', 'overlay', 'multiply'],
    shine: [50, 90],
  },
};
