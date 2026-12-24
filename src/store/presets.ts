import type { TextKey } from '../i18n';
import { settingsFromPatch, type Settings, type SettingsPatch } from './settings';

interface Preset {
  name: TextKey;
  description: TextKey;
  settings: () => Settings;
}

const PATCHES: { name: TextKey; description: TextKey; patch: SettingsPatch }[] = [
  {
    name: 'Velvet Decay',
    description: 'Soft pixels, reduced colours and slow drips under a dusty velvet tint.',
    patch: {
      global: 55,
      effects: {
        melt: { amount: 30, drips: 30 },
        pixelate: { size: 8 },
        quantize: { colors: 10 },
        colorMap: { mix: 70, shift: 0 },
        noise: { amount: 18, grain: 2, chroma: 20 },
        scanlines: { spacing: 5, opacity: 30 },
      },
    },
  },
  {
    name: 'Lavender Signal',
    description: 'A broken broadcast: split channels, torn bands, scanlines, lavender dither.',
    patch: {
      global: 60,
      effects: {
        rgbSplit: { offset: 12, bands: 10, bandShift: 55 },
        colorMap: { mix: 85, shift: 20 },
        dither: { levels: 3, cell: 2, strength: 70 },
        scanlines: { spacing: 4, opacity: 45 },
      },
    },
  },
  {
    name: 'Pink Meltdown',
    description: 'Heavy melting with sorted, smeared highlights in hot pink.',
    patch: {
      global: 75,
      effects: {
        melt: { amount: 70, drips: 60 },
        pixelSort: { threshold: 120, amount: 55 },
        trails: { length: 90, threshold: 140, variant: 1 },
        posterize: { levels: 5 },
        colorMap: { mix: 60, shift: 40 },
      },
    },
  },
  {
    name: 'Liquid Pixels',
    description: 'Big wobbling pixels on a visible grid.',
    patch: {
      global: 60,
      effects: {
        liquid: { amplitude: 45, frequency: 5 },
        pixelate: { size: 14 },
        colorMap: { mix: 40, shift: 0 },
        pixelGrid: { size: 17, opacity: 40 },
      },
    },
  },
  {
    name: 'Broken Reality',
    description: 'Maximum damage: sorting, tearing, warping, halftone dots and colour noise.',
    patch: {
      global: 90,
      effects: {
        liquid: { amplitude: 20, frequency: 9 },
        pixelSort: { threshold: 90, amount: 70 },
        rgbSplit: { offset: 20, bands: 18, bandShift: 80 },
        quantize: { colors: 6 },
        colorMap: { mix: 35, shift: 60 },
        halftone: { size: 18, mix: 45 },
        noise: { amount: 30, grain: 3, chroma: 70 },
      },
    },
  },
  {
    name: 'Ashen Collapse',
    description: 'The picture burns to charcoal, and a branching crack of fire runs through it.',
    patch: {
      global: 90,
      effects: {
        apocalypse: { depth: 16, decay: 80, spread: 120 },
      },
    },
  },
  {
    name: 'Heat Death',
    description: 'Hot places crumble into glowing particles, the rest freezes to blue.',
    patch: {
      global: 85,
      effects: {
        entropy: { heat: 90, spread: 10, decay: 10 },
      },
    },
  },
  {
    name: 'Sulfur Surge',
    description: 'A strong impact: broken plates, lava in the cracks, waves running outwards.',
    patch: {
      global: 95,
      effects: {
        cataclysm: { waves: 11, energy: 100, chaos: 80 },
      },
    },
  },
  {
    name: 'Event Horizon',
    description: 'A huge black hole bends the light of the picture around itself.',
    patch: {
      global: 80,
      effects: {
        void: { mass: 90, horizon: 100 },
      },
    },
  },
];

export const PRESETS: Preset[] = PATCHES.map(({ name, description, patch }) => ({
  name,
  description,
  settings: () => settingsFromPatch(patch),
}));

/**
 * Hybrid presets live in a separate list so the original five built-in presets
 * (`PRESETS`) and their UI stay unchanged. They showcase the Pixel Hybrid engine
 * and its black → violet → pink → lavender identity palette.
 */
const HYBRID_PRESET_PATCHES: {
  name: TextKey;
  description: TextKey;
  patch: SettingsPatch;
}[] = [
  {
    name: 'Black Petal',
    description: 'Deep black-violet geometry with a pink bloom and torn pixel bands.',
    patch: {
      global: 55,
      hybrid: 72,
      effects: {
        hybridEngine: {
          structure: 62,
          displacement: 48,
          color: 58,
          organic: 44,
          detail: 58,
          digital: 32,
          asymmetry: 36,
        },
        proceduralField: { pattern: 1, mix: 14, shift: 8 },
        paletteLock: { lock: 24, colors: 4, mode: 0 },
      },
    },
  },
  {
    name: 'Violet Static',
    description: 'Coarse violet pixels, digital static and cold lavender highlights.',
    patch: {
      global: 62,
      hybrid: 84,
      effects: {
        hybridEngine: {
          structure: 78,
          displacement: 34,
          color: 48,
          organic: 26,
          detail: 42,
          digital: 66,
          asymmetry: 44,
        },
        noise: { amount: 22, grain: 2, chroma: 36 },
        scanlines: { spacing: 4, opacity: 28 },
        mcuGlitch: { amount: 32, drift: 42, mode: 0, quality: 62 },
      },
    },
  },
  {
    name: 'Rose Circuit',
    description: 'Fine geometric pixels, pink colour breaks and precise asymmetric lines.',
    patch: {
      global: 50,
      hybrid: 64,
      effects: {
        hybridEngine: {
          structure: 34,
          displacement: 40,
          color: 78,
          organic: 22,
          detail: 72,
          digital: 40,
          asymmetry: 58,
        },
        dctBlocks: { quality: 26, block: 12, mix: 42 },
        paletteLock: { lock: 36, colors: 5, mode: 1 },
        pixelGrid: { size: 12, opacity: 30 },
      },
    },
  },
  {
    name: 'Night Bloom',
    description: 'Organic dark flow, broken violet blocks and sharp pale-pink accents.',
    patch: {
      global: 68,
      hybrid: 90,
      effects: {
        hybridEngine: {
          structure: 56,
          displacement: 64,
          color: 66,
          organic: 72,
          detail: 52,
          digital: 48,
          asymmetry: 50,
        },
        perlinDrift: { amplitude: 26, frequency: 5, mode: 1 },
        proceduralField: { pattern: 3, mix: 18, shift: 22 },
        bitCorrupt: { amount: 34, balance: 55, cell: 2, variant: 1 },
      },
    },
  },
  {
    name: 'Pink Rupture',
    description: 'Explosive pink colour breaks over coarse hybrid geometry with a shaped colour-coupling curve.',
    patch: {
      global: 58,
      hybrid: 78,
      curves: {
        colorCoupling: [
          { x: 0, y: 0.8 },
          { x: 0.5, y: 1.45 },
          { x: 1, y: 1.9 },
        ],
        warpScale: [
          { x: 0, y: 0.7 },
          { x: 1, y: 1.55 },
        ],
      },
      effects: {
        hybridEngine: {
          structure: 70,
          displacement: 72,
          color: 86,
          organic: 48,
          detail: 46,
          digital: 58,
          asymmetry: 62,
        },
        paletteLock: { lock: 42, colors: 4, mode: 1 },
        rgbSplit: { offset: 10, bands: 8, bandShift: 42 },
        dctBlocks: { quality: 34, block: 10, mix: 30 },
      },
    },
  },
  {
    name: 'Lavender Abyss',
    description: 'Deep organic violet drift, soft long light bands and fine lavender dust.',
    patch: {
      global: 64,
      hybrid: 92,
      curves: {
        envelope: [
          { x: 0, y: 0.75 },
          { x: 0.6, y: 1.05 },
          { x: 1, y: 1.15 },
        ],
        geometryFreq: [
          { x: 0, y: 1.2 },
          { x: 0.5, y: 1 },
          { x: 1, y: 0.82 },
        ],
      },
      effects: {
        hybridEngine: {
          structure: 44,
          displacement: 56,
          color: 62,
          organic: 66,
          detail: 74,
          digital: 40,
          asymmetry: 30,
        },
        perlinDrift: { amplitude: 20, frequency: 4, mode: 0 },
        proceduralField: { pattern: 2, mix: 22, shift: 14 },
        scanlines: { spacing: 6, opacity: 24 },
      },
    },
  },
  {
    name: 'Static Crown',
    description: 'Fine pixel mosaic under crisp geometric static, with a steep sharpness curve at low distortion.',
    patch: {
      global: 54,
      hybrid: 66,
      curves: {
        sharpness: [
          { x: 0, y: 1.45 },
          { x: 0.5, y: 1.05 },
          { x: 1, y: 0.72 },
        ],
      },
      effects: {
        hybridEngine: {
          structure: 86,
          displacement: 36,
          color: 52,
          organic: 28,
          detail: 64,
          digital: 72,
          asymmetry: 54,
        },
        bitCorrupt: { amount: 28, balance: 62, cell: 1, variant: 1 },
        pixelGrid: { size: 11, opacity: 26 },
        mcuGlitch: { amount: 22, drift: 30, mode: 0, quality: 70 },
      },
    },
  },
];

export const HYBRID_PRESETS: Preset[] = HYBRID_PRESET_PATCHES.map(({ name, description, patch }) => ({
  name,
  description,
  settings: () => settingsFromPatch(patch),
}));
