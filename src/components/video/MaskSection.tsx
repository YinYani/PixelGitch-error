import type { ReactNode } from 'react';
import { useT, type TextKey } from '../../i18n';
import { useMaskTool } from '../../store/maskTool';
import { usePen } from '../../store/pen';
import { currentComp, useVideo } from '../../store/video';
import { MASK_LIMITS, MASK_MODES, maskKey, toggleSmooth, type MaskMode, type MaskValue } from '../../video/mask';
import { addShape, changePaths, putPath, removeMask, setMask } from '../../video/maskEdit';
import { localFrame } from '../../video/keys';
import { pathAt } from '../../video/maskPath';
import { activeTracks, valueAt, type Layer, type ValueKey } from '../../video/model';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Slider } from '../Slider';
import { Toggle } from '../Toggle';
import { MASK_VALUE_NAMES, maskName } from './valueNames';

const MODE_NAMES: Record<MaskMode, TextKey> = { add: 'Add area', subtract: 'Subtract', intersect: 'Intersect' };
/** A path with fewer points has nothing inside. */
export const FEWEST_POINTS = 3;

interface Props {
  layer: Layer;
  /** Frame of the layer under the playhead. */
  frame: number;
  keyed: (keys: readonly ValueKey[], label: TextKey, field: ReactNode) => ReactNode;
}

/** Masks of one layer: a list, and the settings of the open one. */
export function MaskSection({ layer, frame, keyed }: Props) {
  const t = useT();
  const { maskId, drawing, point, open, draw, pick } = useMaskTool();
  const { editLayer, setValues, set, seek } = useVideo.getState();
  const hidden = useVideo((s) => !activeTracks(currentComp(s)).has(layer.trackId));
  const masks = layer.masks ?? [];
  const mask = masks.find((m) => m.id === maskId);

  const change = (next: (l: Layer) => Layer, key?: string) =>
    editLayer(layer.id, (_, c, l) => ({ ...c, layers: c.layers.map((x) => (x === l ? next(l) : x)) }), key);
  const add = (shape: 'rect' | 'ellipse') => {
    const made = addShape(layer, shape);
    change(() => made.layer);
    open(made.id);
  };
  const start = (tool: 'pen' | 'line') => {
    // It is drawn over the layer, so the layer has to be in sight.
    set({ playing: false });
    usePen.getState().set({ points: null });
    seek(layer.start + localFrame(layer, useVideo.getState().frame));
    draw(drawing === tool ? null : tool);
  };

  const read = (value: MaskValue) => (mask ? valueAt(layer, maskKey(mask.id, value), frame) : 0);
  const put = (value: MaskValue) => (n: number) => setValues({ [maskKey(mask!.id, value)]: n });
  const slider = (value: MaskValue, min: number, max: number, usual: number) =>
    keyed(
      [maskKey(mask!.id, value)],
      MASK_VALUE_NAMES[value],
      <Slider
        label={t(MASK_VALUE_NAMES[value])}
        value={read(value)}
        min={min}
        max={max}
        defaultValue={usual}
        resetLabel={t('Reset parameter')}
        onReset={() => put(value)(usual)}
        onChange={put(value)}
      />,
    );
  const number = (value: MaskValue) =>
    keyed(
      [maskKey(mask!.id, value)],
      MASK_VALUE_NAMES[value],
      <NumberField label={t(MASK_VALUE_NAMES[value])} value={read(value)} {...MASK_LIMITS[value]} step={0.1} onChange={put(value)} />,
    );
  const path = mask?.shape === 'path' ? pathAt(layer, mask, frame) : null;

  return (
    <Section title={t('Masks')} data-testid="masks">
      <div className="tabs-chips">
        <Button small onClick={() => add('rect')}>
          {t('Rectangle')}
        </Button>
        <Button small onClick={() => add('ellipse')}>
          {t('Ellipse')}
        </Button>
        <Button small active={drawing === 'pen'} aria-pressed={drawing === 'pen'} disabled={hidden} onClick={() => start('pen')}>
          {t('Pen')}
        </Button>
        <Button small active={drawing === 'line'} aria-pressed={drawing === 'line'} disabled={hidden} onClick={() => start('line')}>
          {t('By hand')}
        </Button>
      </div>
      {drawing && (
        <p className="hint">
          {t(drawing === 'pen' ? 'Press in the picture to put points, drag for a curve. Press the first point to finish.' : 'Draw around the part you want to keep.')}
        </p>
      )}
      {masks.map((m, i) => (
        <div key={m.id} className="mask-row" data-mask={m.shape}>
          <Button small active={m === mask} aria-pressed={m === mask} onClick={() => open(m === mask ? null : m.id)}>
            {maskName(t, m)}
          </Button>
          <select
            aria-label={`${t('How it joins the others')}: ${maskName(t, m)}`}
            title={t('How it joins the others')}
            value={m.mode}
            onChange={(e) => change((l) => setMask(l, m.id, { mode: e.target.value as MaskMode }))}
          >
            {MASK_MODES.filter((mode) => i > 0 || mode !== 'intersect' || m.mode === mode).map((mode) => (
              <option key={mode} value={mode}>
                {t(MODE_NAMES[mode])}
              </option>
            ))}
          </select>
          <Button
            small
            icon="trash"
            title={t('Delete the mask')}
            aria-label={`${t('Delete the mask')}: ${maskName(t, m)}`}
            onClick={() => {
              change((l) => removeMask(l, m.id));
              if (m === mask) open(null);
            }}
          />
        </div>
      ))}
      {mask && (
        <div key={mask.id} data-testid="mask-settings">
          {slider('feather', 0, 300, 0)}
          {slider('expansion', -200, 200, 0)}
          {slider('opacity', 0, 100, 100)}
          <Toggle checked={!!mask.invert} onChange={(e) => change((l) => setMask(l, mask.id, { invert: e.target.checked }))}>
            {t('Invert')}
          </Toggle>
          {path && (
            <>
              {keyed([maskKey(mask.id, 'path')], 'Shape', <span className="mask-form">{t('Shape')}</span>)}
              <p className="hint">{t('Drag the points. Press the line twice to add one.')}</p>
              {point !== null && path[point] && (
                <div className="tabs-chips">
                  <Button small onClick={() => change((l) => putPath(l, mask.id, toggleSmooth(path, point), frame))}>
                    {t('Corner or curve')}
                  </Button>
                  <Button
                    small
                    disabled={path.length <= FEWEST_POINTS}
                    onClick={() => {
                      change((l) => changePaths(l, mask.id, (old) => old.filter((_, k) => k !== point)));
                      pick(null);
                    }}
                  >
                    {t('Delete the point')}
                  </Button>
                </div>
              )}
            </>
          )}
          <details className="advanced">
            <summary>{t('Position and size')}</summary>
            <div className="media-pair">
              {number('x')}
              {number('y')}
              {number('width')}
              {number('height')}
            </div>
            {slider('rotation', -360, 360, 0)}
          </details>
        </div>
      )}
    </Section>
  );
}
