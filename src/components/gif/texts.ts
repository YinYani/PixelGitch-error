import type { BackgroundStyle } from '../../engine/background';
import { effectDef, type Layer } from '../../gif/layers';
import type { PreviewState } from '../../gif/preview';
import type { LayerCheck, LayerTrouble } from '../../gif/render';
import type { useT, TextKey } from '../../i18n';
import { BACKGROUND_STYLE_KEYS } from '../../store/backgrounds';

export const layerLabel = (l: Pick<Layer, 'kind' | 'ref'>): TextKey =>
  l.kind === 'effect' ? effectDef(l.ref)!.label : BACKGROUND_STYLE_KEYS[l.ref as BackgroundStyle];

export const TROUBLES: Record<LayerTrouble, TextKey> = {
  invisible: 'Opacity is 0, so it cannot be seen',
  behind: 'Hidden behind the picture: it has no empty places. Turn off “Behind the picture”.',
  covered: 'Hidden: an effect after it replaces everything below',
  motion0: 'Motion is 0, so it stands still',
  still: 'It has nothing to move on this picture',
  broken: 'It could not be drawn and is left out',
};

export type T = ReturnType<typeof useT>;
export const troubleText = (t: T, { trouble, reason }: LayerCheck) => t(TROUBLES[trouble]) + (reason ? ` (${reason})` : '');

/** What went wrong, with the words of the program when it is not a known case. */
export const errorText = (t: T, message: string) =>
  /memory|alloc|array length/i.test(message)
    ? t('Not enough memory: reduce the size or the number of frames')
    : `${t('GIF rendering failed')}: ${message || t('unknown reason')}`;

/** Why nothing moves, or null when something does or it is not known yet. */
export function stillReason({ moves, cutMoves }: PreviewState, layers: Layer[]): TextKey | null {
  if (moves === false) {
    if (!layers.length) return 'A photo does not move by itself. Tick an effect.';
    return layers.some((l) => l.enabled)
      ? 'Nothing moves with these settings. Raise Strength or Motion Amount.'
      : 'All effects are switched off.';
  }
  return cutMoves === false ? 'Nothing moves in the part you kept.' : null;
}
