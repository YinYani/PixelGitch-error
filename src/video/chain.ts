import type { Img, Steady } from '../effects/types';
import type { Layer } from '../gif/layers';
import { renderFrame } from '../gif/render';

/** Effects of a video layer at one moment, drawn by the same code as in the GIF tab. This part runs in a worker. */

export interface Step {
  /** `uid` is the id of the effect in the project. */
  layer: Layer;
  /** Place in the movement of the effect, 0..1. */
  t: number;
  seed: number;
}

export interface Chain {
  base: Img;
  steps: Step[];
  /** The whole clip, when one of the steps chooses something from it; without it the frame stands for the clip. */
  clip?: Steady & { id: string };
}

/** Effects that choose their colours from the picture. */
const PICKS_COLOURS = ['quantize', 'dither', 'paletteLock'];
/** Effects that choose places on it. */
const PICKS_PLACES = ['entropy', 'cataclysm', 'void'];
export const needsClip = (steps: readonly Step[]) => steps.some(({ layer: { ref } }) => PICKS_COLOURS.includes(ref) || PICKS_PLACES.includes(ref));

/** Colours of the last clips after the effects that come before the choice. */
const colours = new Map<string, Img>();
const MOST_COLOURS = 24;

function coloursBefore(clip: Steady & { id: string }, before: readonly Step[]): Img {
  if (!before.length) return clip.colours;
  // Without movement, so that the colours stay the same all the time.
  const still = before.map((s) => ({ ...s, t: 0, layer: { ...s.layer, motion: 0 } }));
  const key = `${clip.id}|${JSON.stringify(still)}`;
  let img = colours.get(key);
  if (!img) {
    img = runChain({ base: clip.colours, steps: still }).img;
    colours.set(key, img);
    if (colours.size > MOST_COLOURS) colours.delete(colours.keys().next().value!);
  }
  return img;
}

export function runChain({ base, steps, clip }: Chain): { img: Img; broken: [string, string][] } {
  const broken: [string, string][] = [];
  let img = base;
  steps.forEach(({ layer, t, seed }, i) => {
    const steady: Steady = {
      places: clip?.places ?? img,
      colours: clip ? (PICKS_COLOURS.includes(layer.ref) ? coloursBefore(clip, steps.slice(0, i)) : clip.colours) : img,
    };
    img = renderFrame(img, [layer], t, seed, { steady, onBroken: (l, reason) => broken.push([l.uid, reason]) });
  });
  return { img: { width: img.width, height: img.height, data: img.data }, broken };
}
