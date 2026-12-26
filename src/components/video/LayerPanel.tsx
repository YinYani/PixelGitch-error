import { useState, type ReactNode } from 'react';
import { useT, type TextKey } from '../../i18n';
import { currentComp, useVideo } from '../../store/video';
import { layerEnd, moveLayers, trimLayer } from '../../video/edit';
import { keyAt, limitsOf, localFrame } from '../../video/keys';
import { canSound, defaultValues, exactFps, isLocked, isSound, layerSize, VALUE_KEYS, VALUE_LIMITS, valueAt, type LayerValues, type OwnKey, type ValueKey } from '../../video/model';
import { isDrawn } from '../../video/drawn';
import { runsByItself } from '../../video/generate/ask';
import { isTimed } from '../../video/time';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Slider } from '../Slider';
import { Toggle } from '../Toggle';
import { BlendField } from './BlendField';
import { MaskSection } from './MaskSection';
import { DrawnSection } from './drawn/DrawnSection';
import { SoundSection } from './SoundSection';
import { EffectsSection } from './EffectsSection';
import { GenPanel } from './GenPanel';
import { LateNumber } from './LateNumber';
import { TimeSection } from './TimeSection';
import { VALUE_NAMES } from './valueNames';

/** Settings of the selected layers; the numbers shown are those of the first one. */
export function LayerPanel() {
  const t = useT();
  const comp = useVideo(currentComp);
  const project = useVideo((s) => s.project);
  const selected = useVideo((s) => s.selected);
  const { setLayers, setValues, switchKeys, editComp, openComp } = useVideo.getState();
  const [linked, setLinked] = useState(true);
  const chosen = comp.layers.filter((l) => selected.includes(l.id));
  const layer = chosen.find((l) => !isSound(l)) ?? chosen[0];
  // Without keys nothing here depends on the playhead.
  const frame = useVideo((s) => (layer?.keys ? s.frame : 0));
  if (!layer) {
    return (
      <Section>
        <p className="hint">{t('Select a layer on the timeline or in the picture.')}</p>
      </Section>
    );
  }
  const local = localFrame(layer, frame);
  const v = Object.fromEntries(VALUE_KEYS.map((key) => [key, valueAt(layer, key, local)])) as unknown as LayerValues;
  const fps = exactFps(comp.fps);
  const locked = isLocked(comp, layer);
  const size = layerSize(project, comp, layer, layer.start + local);
  const initial = defaultValues(comp.width / 2, comp.height / 2);

  /** A field with the mark that puts a key under the playhead or takes it away. */
  const keyed = (keys: readonly ValueKey[], label: TextKey, field: ReactNode) => {
    const animated = keys.some((key) => layer.keys?.[key]);
    const here = keys.every((key) => keyAt(layer, key, local));
    const title = t(here ? 'Remove the key here' : 'Put a key here');
    return (
      <div className="vk-field">
        <button
          type="button"
          className={`vk-mark${animated ? ' is-animated' : ''}${here ? ' is-here' : ''}`}
          aria-pressed={here}
          aria-label={`${title}: ${t(label)}`}
          title={title}
          onClick={() => switchKeys(keys, !here)}
        />
        {field}
      </div>
    );
  };
  const slider = (
    key: OwnKey,
    range: { min: number; max: number; step?: number },
    label = VALUE_NAMES[key],
    keys: readonly ValueKey[] = [key],
    patch?: (n: number) => Partial<LayerValues>,
    shown = v[key],
  ) =>
    keyed(
      keys,
      label,
      <Slider
        label={t(label)}
        value={shown}
        {...range}
        defaultValue={initial[key]}
        resetLabel={t('Reset parameter')}
        onReset={() => setValues(patch?.(initial[key]) ?? { [key]: initial[key] })}
        onChange={(n) => setValues(patch?.(n) ?? { [key]: n })}
      />,
    );
  const resized = (n: number) => {
    const k = v.scaleX ? n / Math.abs(v.scaleX) : 0;
    return k ? { scaleX: v.scaleX * k, scaleY: v.scaleY * k } : { scaleX: n, scaleY: n };
  };
  const number = (key: OwnKey) =>
    keyed(
      [key],
      VALUE_NAMES[key],
      <NumberField label={t(VALUE_NAMES[key])} value={v[key]} {...VALUE_LIMITS[key]} onChange={(n) => setValues({ [key]: n })} />,
    );
  /** Whole picture seen, or no empty places left. */
  const fit = (cover: boolean) => {
    const [kx, ky] = [comp.width / size.width, comp.height / size.height];
    const k = (cover ? Math.max(kx, ky) : Math.min(kx, ky)) * 100;
    setValues({ x: comp.width / 2, y: comp.height / 2, anchorX: 50, anchorY: 50, rotation: 0, scaleX: k, scaleY: k });
  };

  return (
    <fieldset className="video-fields" disabled={locked} data-testid="layer-panel">
      <Section title={chosen.length > 1 ? `${t('Layers selected')}: ${chosen.length}` : t('Layer')}>
        {locked && <p className="hint">{t('The track is locked.')}</p>}
        {chosen.length === 1 && (
          <>
            <input
              type="text"
              className="preset-name"
              aria-label={t('Name')}
              value={layer.name}
              onChange={(e) => setLayers({ name: e.target.value })}
            />
            <div className="media-pair">
              <label className="bg-field gif-number">
                <span>{t('Start, s')}</span>
                <LateNumber
                  key={layer.id}
                  label={t('Start, s')}
                  value={layer.start / fps}
                  min={0}
                  max={14400}
                  step={0.01}
                  onCommit={(s) => editComp((c) => moveLayers(c, new Set([layer.id]), { by: Math.round(s * fps) - layer.start }))}
                />
              </label>
              <label className="bg-field gif-number">
                <span>{t('Duration, s')}</span>
                <LateNumber
                  key={layer.id}
                  label={t('Duration, s')}
                  value={layer.length / fps}
                  min={0.01}
                  max={14400}
                  step={0.01}
                  onCommit={(s) => editComp((c, p) => trimLayer(p, c, layer.id, 'end', layer.start + Math.max(1, Math.round(s * fps))))}
                />
              </label>
            </div>
            <p className="hint">
              {t('Ends at')} {(layerEnd(layer) / fps).toFixed(2)} {t('s')}
            </p>
          </>
        )}
        {layer.kind === 'solid' && (
          <label className="bg-field">
            <span>{t('Colour')}</span>
            <input type="color" value={layer.color} onChange={(e) => setLayers({ color: e.target.value })} />
          </label>
        )}
        {layer.kind === 'adjust' && <p className="hint">{t('Its effects change everything below it, inside its frame.')}</p>}
        {layer.compId && chosen.length === 1 && (
          <Button small onClick={() => openComp(layer.compId!)}>
            {t('Open the composition')}
          </Button>
        )}
      </Section>
      {chosen.length === 1 && layer.gen && <GenPanel comp={comp} layer={layer} v={v} slider={slider} keyed={keyed} />}
      {chosen.length === 1 && isTimed(layer) && runsByItself(layer) && (
        <TimeSection
          key={layer.id}
          project={project}
          layer={layer}
          moment={keyed(
            ['time'],
            VALUE_NAMES.time,
            <NumberField
              label={t(VALUE_NAMES.time)}
              value={v.time}
              {...limitsOf(project, layer, 'time')}
              step={0.01}
              onChange={(time) => setValues({ time })}
            />,
          )}
        />
      )}
      {isDrawn(layer) && <DrawnSection layer={layer} single={chosen.length === 1} v={v} local={local} keyed={keyed} slider={slider} />}
      {!isSound(layer) && <EffectsSection layer={layer} local={local} count={chosen.length} keyed={keyed} />}
      {!isSound(layer) && (
        <Section title={t('Position and size')}>
          <div className="media-pair">
            {number('x')}
            {number('y')}
          </div>
          {linked ? (
            // A mirrored picture stays mirrored in any size.
            slider('scaleX', { min: 1, max: 400 }, 'Size, %', ['scaleX', 'scaleY'], resized, Math.abs(v.scaleX))
          ) : (
            <div className="media-pair">
              {number('scaleX')}
              {number('scaleY')}
            </div>
          )}
          <Toggle checked={linked} onChange={(e) => setLinked(e.target.checked)}>
            {t('Keep the proportions')}
          </Toggle>
          {slider('rotation', { min: -360, max: 360 })}
          {slider('opacity', { min: 0, max: 100 })}
          <BlendField value={layer.blend} onChange={(blend) => setLayers({ blend })} />
          <div className="tabs-chips">
            <Button small onClick={() => fit(false)}>
              {t('Whole picture')}
            </Button>
            <Button small onClick={() => fit(true)}>
              {t('Fill the frame')}
            </Button>
            <Button small onClick={() => setValues({ x: comp.width / 2, y: comp.height / 2 })}>
              {t('To the middle')}
            </Button>
            <Button small onClick={() => setValues({ scaleX: -v.scaleX })}>
              {t('Mirror')}
            </Button>
          </div>
          <details className="advanced">
            <summary>{t('Crop and turning point')}</summary>
            {slider('cropLeft', { min: 0, max: 99 })}
            {slider('cropRight', { min: 0, max: 99 })}
            {slider('cropTop', { min: 0, max: 99 })}
            {slider('cropBottom', { min: 0, max: 99 })}
            <div className="media-pair">
              {number('anchorX')}
              {number('anchorY')}
            </div>
          </details>
        </Section>
      )}
      {!isSound(layer) && chosen.length === 1 && <MaskSection layer={layer} frame={local} keyed={keyed} />}
      {chosen.some((l) => canSound(project, l)) && (
        <SoundSection
          layer={layer}
          alone={chosen.length === 1}
          loudness={
            <>
              {slider('volume', VALUE_LIMITS.volume)}
              {slider('pan', VALUE_LIMITS.pan)}
            </>
          }
        />
      )}
    </fieldset>
  );
}
