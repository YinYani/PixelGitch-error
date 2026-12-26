/** How the colours of a layer meet the ones below, and what a canvas calls it. */
export const BLENDS = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  softLight: 'soft-light',
  hardLight: 'hard-light',
  difference: 'difference',
  add: 'lighter',
  darken: 'darken',
  lighten: 'lighten',
} as const satisfies Record<string, GlobalCompositeOperation>;
export type BlendMode = keyof typeof BLENDS;
