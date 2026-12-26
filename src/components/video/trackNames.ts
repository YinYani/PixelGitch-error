import type { Composition } from '../../video/model';

/** V1 is the lowest picture track; sound is counted from the top down. */
export function trackNames(comp: Composition): Map<string, string> {
  const pictures = comp.tracks.filter((x) => x.kind === 'picture').reverse();
  const sounds = comp.tracks.filter((x) => x.kind === 'sound');
  return new Map([...pictures.map((x, i) => [x.id, `V${i + 1}`] as const), ...sounds.map((x, i) => [x.id, `A${i + 1}`] as const)]);
}
