import type { TextKey } from '../i18n';
import type { CategoryId, EffectDef } from './types';
import { dither, pixelate, pixelGrid } from './pixel';
import { pixelSort, rgbSplit, scanlines } from './glitch';
import { liquid, melt, trails } from './organic';
import { halftone, noise } from './texture';
import { colorMap, posterize, quantize } from './color';
import { apocalypse, entropy, cataclysm, voidEffect } from './apocalypse';
import { bitCorrupt, mcuGlitch } from './signal';
import { jpegCorrupt } from './jpeg';
import { perlinDrift } from './flownoise';
import { dctBlocks } from './frequency';
import { paletteLock } from './palette';
import { proceduralField } from './procedural';
import { HYBRID_DEFAULTS, hybridTransform } from '../engine/hybrid';

export const CATEGORIES: { id: CategoryId; label: TextKey }[] = [
  { id: 'pixel', label: 'Pixel' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'organic', label: 'Organic' },
  { id: 'texture', label: 'Texture' },
  { id: 'color', label: 'Color' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'apocalypse', label: 'Apocalyptic Entropy' },
];

/**
 * Every effect, in the order shown in the UI.
 * Size-like params are in "pixels at a 1000 px long side" and scale with resolution.
 */
export const EFFECTS: EffectDef[] = [
  {
    id: 'pixelate',
    label: 'Pixelation',
    category: 'pixel',
    fn: pixelate,
    params: [{ key: 'size', label: 'Pixel size', min: 2, max: 48, value: 10 }],
  },
  {
    id: 'dither',
    label: 'Dithering',
    category: 'pixel',
    fn: dither,
    params: [
      { key: 'levels', label: 'Levels', min: 2, max: 8, value: 4 },
      { key: 'cell', label: 'Dot size', min: 1, max: 8, value: 2 },
      { key: 'strength', label: 'Strength', min: 0, max: 100, value: 80 },
    ],
  },
  {
    id: 'pixelGrid',
    label: 'Pixel Grid',
    category: 'pixel',
    fn: pixelGrid,
    offAt: 'opacity',
    params: [
      { key: 'size', label: 'Cell size', min: 4, max: 64, value: 22 },
      { key: 'opacity', label: 'Opacity', min: 0, max: 100, value: 65 },
    ],
  },
  {
    id: 'rgbSplit',
    label: 'RGB Split',
    category: 'glitch',
    fn: rgbSplit,
    params: [
      { key: 'offset', label: 'Channel offset', min: 0, max: 40, value: 11 },
      { key: 'bands', label: 'Torn bands', min: 0, max: 24, value: 9 },
      { key: 'bandShift', label: 'Band shift', min: 0, max: 100, value: 50, needs: 'bands' },
    ],
  },
  {
    id: 'scanlines',
    label: 'Scanlines',
    category: 'glitch',
    fn: scanlines,
    offAt: 'opacity',
    params: [
      { key: 'spacing', label: 'Spacing', min: 2, max: 16, value: 5 },
      { key: 'opacity', label: 'Opacity', min: 0, max: 100, value: 60 },
    ],
  },
  {
    id: 'pixelSort',
    label: 'Pixel Sorting',
    category: 'glitch',
    fn: pixelSort,
    offAt: 'amount',
    params: [
      { key: 'threshold', label: 'Brightness threshold', min: 0, max: 255, value: 110 },
      { key: 'amount', label: 'Rows sorted %', min: 0, max: 100, value: 45 },
    ],
  },
  {
    id: 'mcuGlitch',
    label: 'MCU Glitch',
    category: 'glitch',
    fn: mcuGlitch,
    offAt: 'amount',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, value: 45 },
      { key: 'drift', label: 'Color drift', min: 0, max: 100, value: 50 },
      { key: 'mode', label: 'Variant', min: 0, max: 3, value: 0 },
      { key: 'quality', label: 'Quality', min: 1, max: 100, value: 72 },
    ],
  },
  {
    id: 'jpegCorrupt',
    label: 'JPEG Entropy Glitch',
    category: 'glitch',
    fn: jpegCorrupt,
    params: [
      { key: 'corruption', label: 'Damage', min: 0, max: 100, value: 38 },
      { key: 'quality', label: 'JPEG quality', min: 1, max: 100, value: 78 },
      { key: 'balance', label: 'Keep readable', min: 0, max: 100, value: 50, advanced: true },
      { key: 'dqt', label: 'Block smear', min: 0, max: 100, value: 0, advanced: true },
    ],
  },
  {
    id: 'bitCorrupt',
    label: 'Bit Corrupt',
    category: 'glitch',
    fn: bitCorrupt,
    offAt: 'amount',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, value: 40 },
      { key: 'balance', label: 'Keep readable', min: 0, max: 100, value: 50 },
      { key: 'cell', label: 'Piece size', min: 1, max: 12, value: 2 },
      {
        key: 'variant',
        label: 'Look',
        min: 0,
        max: 6,
        value: 0,
        options: ['Random', 'Classic', 'Broken blocks', 'Missing pieces', 'Missing lines', 'Missing colour', 'Falling pieces'],
      },
    ],
  },
  {
    id: 'melt',
    label: 'Pixel Melting',
    category: 'organic',
    fn: melt,
    offAt: 'amount',
    params: [
      { key: 'amount', label: 'Melt', min: 0, max: 100, value: 45 },
      { key: 'drips', label: 'Drips', min: 4, max: 120, value: 40 },
    ],
  },
  {
    id: 'liquid',
    label: 'Liquid Distortion',
    category: 'organic',
    fn: liquid,
    offAt: 'amplitude',
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 100, value: 30 },
      { key: 'frequency', label: 'Waves', min: 1, max: 20, value: 4 },
    ],
  },
  {
    id: 'perlinDrift',
    label: 'Perlin Drift',
    category: 'organic',
    fn: perlinDrift,
    offAt: 'amplitude',
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 100, value: 50 },
      { key: 'frequency', label: 'Frequency', min: 1, max: 20, value: 4 },
      { key: 'mode', label: 'Variant', min: 0, max: 2, value: 2 },
    ],
  },
  {
    id: 'trails',
    label: 'Pixel Trails',
    category: 'organic',
    fn: trails,
    offAt: 'length',
    params: [
      { key: 'length', label: 'Trail length', min: 0, max: 200, value: 60 },
      { key: 'threshold', label: 'Brightness threshold', min: 0, max: 255, value: 150 },
      {
        key: 'variant',
        label: 'Look',
        min: 0,
        max: 5,
        value: 0,
        options: ['Random', 'Classic', 'Dashes', 'Missing lines', 'Crumbs', 'Falling down'],
      },
    ],
  },
  {
    id: 'noise',
    label: 'Digital Noise',
    category: 'texture',
    fn: noise,
    offAt: 'amount',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, value: 45 },
      { key: 'grain', label: 'Grain size', min: 1, max: 12, value: 2 },
      { key: 'chroma', label: 'Colour noise', min: 0, max: 100, value: 40 },
    ],
  },
  {
    id: 'halftone',
    label: 'Halftone',
    category: 'texture',
    fn: halftone,
    offAt: 'mix',
    params: [
      { key: 'size', label: 'Dot cell', min: 4, max: 48, value: 12 },
      { key: 'mix', label: 'Mix', min: 0, max: 100, value: 80 },
    ],
  },
  {
    id: 'dctBlocks',
    label: 'DCT Blocks',
    category: 'texture',
    fn: dctBlocks,
    offAt: 'mix',
    params: [
      { key: 'quality', label: 'Quality', min: 1, max: 100, value: 20 },
      { key: 'block', label: 'Block size', min: 8, max: 64, value: 16 },
      { key: 'mix', label: 'Mix', min: 0, max: 100, value: 100 },
    ],
  },
  {
    id: 'quantize',
    label: 'Color Quantization',
    category: 'color',
    fn: quantize,
    params: [{ key: 'colors', label: 'Colours', min: 2, max: 32, value: 10 }],
  },
  {
    id: 'posterize',
    label: 'Posterization',
    category: 'color',
    fn: posterize,
    params: [{ key: 'levels', label: 'Levels', min: 2, max: 12, value: 4 }],
  },
  {
    id: 'colorMap',
    label: 'Pink/Purple/Lavender Mapping',
    category: 'color',
    fn: colorMap,
    offAt: 'mix',
    params: [
      { key: 'mix', label: 'Mix', min: 0, max: 100, value: 75 },
      { key: 'shift', label: 'Palette shift', min: 0, max: 100, value: 0 },
    ],
  },
  {
    id: 'paletteLock',
    label: 'Palette Lock',
    category: 'color',
    fn: paletteLock,
    offAt: 'lock',
    params: [
      { key: 'lock', label: 'Strength', min: 0, max: 100, value: 85 },
      { key: 'colors', label: 'Colours', min: 2, max: 8, value: 5 },
      { key: 'mode', label: 'Variant', min: 0, max: 1, value: 0 },
    ],
  },
  {
    id: 'proceduralField',
    label: 'Procedural Field',
    category: 'hybrid',
    fn: proceduralField,
    offAt: 'mix',
    params: [
      { key: 'pattern', label: 'Pattern', min: 0, max: 3, value: 1 },
      { key: 'mix', label: 'Mix', min: 0, max: 100, value: 60 },
      { key: 'shift', label: 'Palette shift', min: 0, max: 100, value: 0 },
    ],
  },
  {
    id: 'hybridEngine',
    label: 'Pixel Hybrid Engine',
    category: 'hybrid',
    fn: hybridTransform,
    params: [
      { key: 'structure', label: 'Structure', min: 0, max: 100, value: HYBRID_DEFAULTS.structure },
      { key: 'displacement', label: 'Displacement', min: 0, max: 100, value: HYBRID_DEFAULTS.displacement },
      { key: 'color', label: 'Color break', min: 0, max: 100, value: HYBRID_DEFAULTS.color },
      { key: 'organic', label: 'Organic flow', min: 0, max: 100, value: HYBRID_DEFAULTS.organic },
      { key: 'detail', label: 'Detail keep', min: 0, max: 100, value: HYBRID_DEFAULTS.detail, advanced: true },
      { key: 'digital', label: 'Digital artifacts', min: 0, max: 100, value: HYBRID_DEFAULTS.digital, advanced: true },
      { key: 'asymmetry', label: 'Asymmetry', min: 0, max: 100, value: HYBRID_DEFAULTS.asymmetry, advanced: true },
    ],
  },
  {
    id: 'apocalypse',
    label: 'Apocalypse',
    category: 'apocalypse',
    fn: apocalypse,
    params: [
      { key: 'depth', label: 'Fire branches', min: 2, max: 24, value: 8 },
      { key: 'decay', label: 'Charring', min: 0, max: 100, value: 40 },
      { key: 'spread', label: 'Distance', min: 1, max: 200, value: 60 },
    ],
  },
  {
    id: 'entropy',
    label: 'Entropy',
    category: 'apocalypse',
    fn: entropy,
    params: [
      { key: 'heat', label: 'Heat', min: 0, max: 100, value: 50 },
      { key: 'spread', label: 'Particle size', min: 1, max: 60, value: 20 },
      { key: 'decay', label: 'Cooling', min: 0, max: 100, value: 30 },
    ],
  },
  {
    id: 'cataclysm',
    label: 'Cataclysm',
    category: 'apocalypse',
    fn: cataclysm,
    params: [
      { key: 'waves', label: 'Shock waves', min: 1, max: 12, value: 5 },
      { key: 'energy', label: 'Impact force', min: 0, max: 100, value: 60 },
      { key: 'chaos', label: 'Disorder', min: 0, max: 100, value: 40 },
    ],
  },
  {
    id: 'void',
    label: 'Void',
    category: 'apocalypse',
    fn: voidEffect,
    params: [
      { key: 'mass', label: 'Light bending', min: 1, max: 100, value: 40 },
      { key: 'horizon', label: 'Hole size', min: 1, max: 200, value: 40 },
    ],
  },
];

/** The order effects are applied in: shape -> pixels -> glitch -> colour -> texture -> hybrid -> overlays. */
const PIPELINE_ORDER = [
  'liquid',
  'melt',
  'perlinDrift',
  'pixelate',
  'dctBlocks',
  'pixelSort',
  'rgbSplit',
  'mcuGlitch',
  'bitCorrupt',
  'jpegCorrupt',
  'trails',
  'quantize',
  'posterize',
  'colorMap',
  'paletteLock',
  'dither',
  'halftone',
  'noise',
  'proceduralField',
  'hybridEngine',
  'pixelGrid',
  'scanlines',
  'apocalypse',
  'entropy',
  'cataclysm',
  'void',
];

export const PIPELINE: EffectDef[] = PIPELINE_ORDER.map((id) => EFFECTS.find((e) => e.id === id)).filter((e): e is EffectDef => !!e);
