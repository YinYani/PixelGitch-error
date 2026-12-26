import type { ReactNode } from 'react';
import { BACKGROUND_STYLES, type BackgroundStyle } from '../../engine/background';
import { fractalDef } from '../../fractals/catalog';
import { bends, FILM_CHOICES } from '../../fractals/film';
import type { FractalChoice } from '../../fractals/scene';
import { useT, type TextKey } from '../../i18n';
import { BACKGROUND_STYLE_KEYS, useBackground } from '../../store/backgrounds';
import { useFractal } from '../../store/fractal';
import { useVideo } from '../../store/video';
import { putValues, localFrame } from '../../video/keys';
import {
  hexOf,
  genLimits,
  MASK_USES,
  newSeed,
  PARTICLE_LOOKS,
  PARTICLE_PRESETS,
  presetValues,
  rgbOf,
  SEED_MAX,
  type BackgroundForm,
  type BackgroundLayer,
  type FlowKey,
  type FractalLayer,
  type Gen,
  type ParticleLayer,
  type ParticleLook,
  type ParticleMask,
} from '../../video/generate/kinds';
import { canBear, canMask } from '../../video/generate/mask';
import type { GenValue, GenValues } from '../../video/generate/values';
import type { Composition, Layer, LayerValues, OwnKey, ValueKey } from '../../video/model';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Slider } from '../Slider';
import { Toggle } from '../Toggle';

/** Fields with a mark for keys, as the layer panel makes them. */
interface Fields {
  v: LayerValues;
  slider: (key: OwnKey, range: { min: number; max: number; step?: number }) => ReactNode;
  keyed: (keys: readonly ValueKey[], label: TextKey, field: ReactNode) => ReactNode;
}
interface Props extends Fields {
  comp: Composition;
  layer: Layer;
}

const LOOKS: Record<ParticleLook, TextKey> = { dot: 'Dots', glow: 'Glow', square: 'Squares', star: 'Stars', streak: 'Streaks' };
const USES: Record<ParticleMask['use'], TextKey> = { born: 'Born on its shape', inside: 'Seen only inside', outside: 'Seen only outside' };

/** What a fractal, a background or particles are made of, and how they move. */
export function GenPanel(props: Props) {
  const { layer } = props;
  const change = (patch: Partial<Gen>, values?: Partial<GenValues>) =>
    useVideo.getState().editLayer(
      layer.id,
      (_, c, l) => {
        const next = { ...l, gen: { ...l.gen, ...patch } as Gen };
        const done = values ? putValues(next, values, localFrame(l, useVideo.getState().frame)) : next;
        return { ...c, layers: c.layers.map((x) => (x === l ? done : x)) };
      },
      `gen:${layer.id}:${Object.keys(patch).join()}`,
    );
  if (layer.gen?.kind === 'fractal') return <FractalFields {...props} gen={layer.gen} change={change} />;
  if (layer.gen?.kind === 'background') return <BackgroundFields {...props} gen={layer.gen} change={change} />;
  if (layer.gen?.kind === 'particles') return <ParticleFields {...props} gen={layer.gen} change={change} />;
  return null;
}
type Change = (patch: Partial<Gen>, values?: Partial<GenValues>) => void;

function Pick<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <label className="bg-field">
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The seed as a number, and a button for another one. */
function Seed({ value, onChange }: { value: number; onChange: (seed: number) => void }) {
  const t = useT();
  return (
    <div className="gen-seed">
      <NumberField label={t('Seed')} value={value} min={0} max={SEED_MAX} onChange={onChange} />
      <Button small onClick={() => onChange(newSeed())}>
        {t('Another one')}
      </Button>
    </div>
  );
}

const VIEW: readonly GenValue[] = ['genTurn', 'genX', 'genY'];
const rangeOf = (key: GenValue) => (key === 'genTurn' ? { min: -360, max: 360 } : { min: -100, max: 100 });

const useFractalNames = () => {
  const t = useT();
  return FILM_CHOICES.map((id) => ({ id, label: t(id === 'hybrid' ? 'Hybrid' : fractalDef(id).label) }));
};

function FractalFields({ layer, gen, change, slider }: Props & { gen: FractalLayer; change: Change }) {
  const t = useT();
  const names = useFractalNames();
  const studio = useFractal();
  const bend = bends(gen.fractal) || (!!gen.to && bends(gen.to.fractal));
  const flow = (key: FlowKey, label: TextKey, reach: number, step: number) => (
    <Slider
      label={t(label)}
      value={gen.flow[key] ?? 0}
      min={-reach}
      max={reach}
      step={step}
      defaultValue={0}
      resetLabel={t('Reset parameter')}
      onReset={() => change({ flow: { ...gen.flow, [key]: 0 } })}
      onChange={(n) => change({ flow: { ...gen.flow, [key]: n } })}
    />
  );
  return (
    <>
      <Section title={t('Fractal')}>
        <Pick label={t('Fractal')} value={gen.fractal} items={names} onChange={(fractal: FractalChoice) => change({ fractal })} />
        <Seed value={gen.seed} onChange={(seed) => change({ seed })} />
        <Button small onClick={() => change({ fractal: studio.fractal, seed: studio.seed })}>
          {t('As in the Fractals tab')}
        </Button>
        <Pick
          label={t('Turns into')}
          value={gen.to?.fractal ?? ''}
          items={[{ id: '', label: t('Nothing chosen') }, ...names]}
          onChange={(id: FractalChoice | '') => change({ to: id ? { fractal: id, seed: gen.to?.seed ?? newSeed() } : undefined })}
        />
        {gen.to && (
          <>
            <Seed value={gen.to.seed} onChange={(seed) => change({ to: { ...gen.to!, seed } })} />
            {slider('genMorph', { min: 0, max: 100 })}
          </>
        )}
        <p className="hint">{t('Heavy to draw: while playing you see a rougher picture. The file gets every frame in full.')}</p>
      </Section>
      <Section title={t('View')}>
        {slider('genZoom', { ...genLimits(layer, 'genZoom'), step: 0.01 })}
        {VIEW.map((key) => (
          <div key={key}>{slider(key, rangeOf(key))}</div>
        ))}
        {bend && slider('fracShape', { min: 0, max: 100 })}
      </Section>
      <Section title={t('Colour scheme')}>
        {slider('fracColour', { min: 0, max: 100 })}
        {slider('genHue', { min: -180, max: 180 })}
        {slider('fracBands', { min: 10, max: 400 })}
        {slider('fracGlow', { min: 0, max: 300 })}
        {slider('genHybrid', { min: 0, max: 100 })}
      </Section>
      <Section title={t('Moves by itself')}>
        <p className="hint">{t('Every second, without keys.')}</p>
        {flow('genZoom', 'Zoom in a second', 1, 0.01)}
        {flow('genTurn', 'Turn in a second, °', 90, 1)}
        {flow('fracColour', 'Colour flow in a second, %', 50, 1)}
        {bend && flow('fracShape', 'Shape in a second, %', 25, 0.5)}
      </Section>
    </>
  );
}

function BackgroundFields({ gen, change, slider }: Props & { gen: BackgroundLayer; change: Change }) {
  const t = useT();
  const studio = useBackground((s) => s.params);
  const styles = BACKGROUND_STYLES.map((id) => ({ id, label: t(BACKGROUND_STYLE_KEYS[id]) }));
  const density = (form: BackgroundForm, onChange: (density: number) => void) => (
    <Slider label={t('Density')} value={form.density} min={0} max={100} onChange={onChange} />
  );
  return (
    <>
      <Section title={t('Background')}>
        <Pick label={t('Style')} value={gen.style} items={styles} onChange={(style: BackgroundStyle) => change({ style })} />
        <Seed value={gen.seed} onChange={(seed) => change({ seed })} />
        <Button
          small
          onClick={() => {
            const { style, seed, seamless, hue, grain } = studio;
            change({ style, seed, density: studio.density, seamless }, { bgTone: hue, bgGrain: grain });
          }}
        >
          {t('As in the Backgrounds tab')}
        </Button>
        {density(gen, (n) => change({ density: n }))}
        <Toggle checked={gen.seamless} onChange={(e) => change({ seamless: e.target.checked })}>
          {t('Seamless tiles')}
        </Toggle>
        <Pick
          label={t('Turns into')}
          value={gen.to?.style ?? ''}
          items={[{ id: '', label: t('Nothing chosen') }, ...styles]}
          onChange={(id: BackgroundStyle | '') =>
            change({ to: id ? { style: id, seed: gen.to?.seed ?? newSeed(), density: gen.to?.density ?? gen.density } : undefined })
          }
        />
        {gen.to && (
          <>
            <Seed value={gen.to.seed} onChange={(seed) => change({ to: { ...gen.to!, seed } })} />
            {density(gen.to, (n) => change({ to: { ...gen.to!, density: n } }))}
            {slider('genMorph', { min: 0, max: 100 })}
          </>
        )}
      </Section>
      <Section title={t('Moves by itself')}>
        <Slider label={t('Movement, %')} value={gen.motion} min={0} max={100} onChange={(motion) => change({ motion })} />
        {gen.motion > 0 && <NumberField label={t('Repeats after, s')} value={gen.period} min={0.5} max={600} step={0.5} onChange={(period) => change({ period })} />}
      </Section>
      <Section title={t('View')}>
        {slider('genZoom', { min: 0, max: 5, step: 0.01 })}
        {VIEW.map((key) => (
          <div key={key}>{slider(key, rangeOf(key))}</div>
        ))}
      </Section>
      <Section title={t('Colour scheme')}>
        {slider('bgTone', { min: 0, max: 100 })}
        {slider('genHue', { min: -180, max: 180 })}
        {slider('bgGrain', { min: 0, max: 100 })}
        {slider('genHybrid', { min: 0, max: 100 })}
      </Section>
    </>
  );
}

function ParticleFields({ comp, layer, gen, change, slider, keyed, v }: Props & { gen: ParticleLayer; change: Change }) {
  const t = useT();
  const { setValues } = useVideo.getState();
  const colour = (label: TextKey, keys: readonly [GenValue, GenValue, GenValue]) =>
    keyed(
      keys,
      label,
      <label className="bg-field">
        <span>{t(label)}</span>
        <input
          type="color"
          aria-label={t(label)}
          value={hexOf(...keys.map((k) => v[k]))}
          onChange={(e) => {
            const rgb = rgbOf(e.target.value);
            setValues(Object.fromEntries(keys.map((k, i) => [k, rgb[i]])));
          }}
        />
      </label>,
    );
  const { mask } = gen;
  const masks = comp.layers.filter((l) => l.id !== layer.id && canMask(l));
  const target = masks.find((l) => l.id === mask?.layerId);
  const setMask = (patch: Partial<ParticleMask>) => change({ mask: { ...mask!, ...patch } });
  return (
    <>
      <Section title={t('Particles')}>
        <div className="bg-field">
          <span>{t('Samples')}</span>
          <div className="tabs-chips">
            {PARTICLE_PRESETS.map((x) => (
              <Button key={x.name} small onClick={() => change(x.gen, presetValues(x))}>
                {t(x.name)}
              </Button>
            ))}
          </div>
        </div>
        <Pick label={t('Particle look')} value={gen.look} items={PARTICLE_LOOKS.map((id) => ({ id, label: t(LOOKS[id]) }))} onChange={(look: ParticleLook) => change({ look })} />
        {colour('Colour', ['partR', 'partG', 'partB'])}
        {colour('Colour at the end', ['partR2', 'partG2', 'partB2'])}
        <Toggle checked={gen.shine} onChange={(e) => change({ shine: e.target.checked })}>
          {t('Brighter where they overlap')}
        </Toggle>
        <Seed value={gen.seed} onChange={(seed) => change({ seed })} />
      </Section>
      <Section title={t('Birth and life')}>
        {slider('partRate', { min: 0, max: 500 })}
        <Toggle checked={gen.burst} onChange={(e) => change({ burst: e.target.checked })}>
          {t('All at once')}
        </Toggle>
        {!gen.burst && (
          <Toggle checked={gen.ready} onChange={(e) => change({ ready: e.target.checked })}>
            {t('Already in the air')}
          </Toggle>
        )}
        {slider('partLife', { min: 0.1, max: 20, step: 0.1 })}
        {slider('partFade', { min: 0, max: 100 })}
        {slider('partSize', { min: 1, max: 300 })}
        {slider('partSizeEnd', { min: 0, max: 400 })}
        {slider('partVary', { min: 0, max: 100 })}
      </Section>
      <Section title={t('Movement')}>
        {slider('partWay', { min: -180, max: 180 })}
        {slider('partSpread', { min: 0, max: 360 })}
        {slider('partSpeed', { min: 0, max: 2000 })}
        {slider('partGravity', { min: -2000, max: 2000 })}
        {slider('partTurbulence', { min: 0, max: 500 })}
        {(gen.look === 'square' || gen.look === 'star') && slider('partSpin', { min: 0, max: 720 })}
      </Section>
      {!(target && mask?.use === 'born') && (
        <Section title={t('Source')}>
          {slider('partX', { min: -20, max: 120 })}
          {slider('partY', { min: -20, max: 120 })}
          {slider('partWidth', { min: 0, max: 150 })}
          {slider('partHeight', { min: 0, max: 150 })}
        </Section>
      )}
      <Section title={t('Mask')}>
        <Pick
          label={t('Mask layer')}
          value={target?.id ?? ''}
          items={[{ id: '', label: t('Nothing chosen') }, ...masks.map((l) => ({ id: l.id, label: l.name }))]}
          onChange={(layerId) => {
            const next = masks.find((l) => l.id === layerId);
            const use = mask && !(mask.use === 'born' && next && !canBear(next)) ? mask.use : 'inside';
            change({ mask: next && { by: 'alpha', ...mask, layerId, use } });
          }}
        />
        {target && mask && (
          <>
            <Pick
              label={t('Particles')}
              value={mask.use}
              items={MASK_USES.filter((id) => id !== 'born' || canBear(target)).map((id) => ({ id, label: t(USES[id]) }))}
              onChange={(use: ParticleMask['use']) => setMask({ use })}
            />
            <Pick
              label={t('Shape')}
              value={mask.by}
              items={[
                { id: 'alpha', label: t('By transparency') },
                { id: 'light', label: t('By light') },
              ]}
              onChange={(by: ParticleMask['by']) => setMask({ by })}
            />
            <p className="hint">{t('The mask layer may be hidden on the timeline.')}</p>
          </>
        )}
      </Section>
    </>
  );
}
