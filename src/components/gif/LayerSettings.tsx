import { blockerOf, type ParamDef } from '../../effects/types';
import {
  BLEND_MODES,
  canBlend,
  canClip,
  controlDefault,
  controlRange,
  createLayer,
  effectDef,
  LAYER_CONTROLS,
  NEEDS_MOTION,
  ON_TOP,
  paramDefs,
  TIME_CURVES,
  type ControlKey,
  type Layer,
} from '../../gif/layers';
import type { LayerCheck } from '../../gif/render';
import { useT, type TextKey } from '../../i18n';
import { useGif } from '../../store/gif';
import { useUi } from '../../store/ui';
import { ParamControl } from '../ParamControl';
import { layerLabel, troubleText } from './texts';

const CONTROL_LABELS: Record<ControlKey, TextKey> = {
  speed: 'Speed',
  intensity: 'Strength',
  opacity: 'Opacity',
  scale: 'Scale',
  motion: 'Motion Amount',
  smoothness: 'Smoothness',
  frequency: 'Frequency',
  brightness: 'Brightness',
  contrast: 'Contrast',
  saturation: 'Saturation',
  start: 'Start, %',
  duration: 'Duration, %',
};
/** Shown at once; the other controls are folded under "Advanced". */
const MAIN_CONTROLS: ControlKey[] = ['intensity', 'speed', 'opacity'];
const MORE_CONTROLS = (Object.keys(LAYER_CONTROLS) as ControlKey[]).filter((key) => !MAIN_CONTROLS.includes(key));

const BLEND_LABELS: Record<Layer['blend'], TextKey> = {
  normal: 'Together with the others',
  replace: 'Replace everything below',
  screen: 'Screen',
  multiply: 'Multiply',
  overlay: 'Overlay',
  add: 'Add',
  difference: 'Difference',
};
const CURVE_LABELS: Record<Layer['curve'], TextKey> = {
  linear: 'Linear',
  easeInOut: 'Ease in and out',
  easeIn: 'Ease in',
  easeOut: 'Ease out',
};

interface ChoiceProps<V extends string> {
  label: string;
  value: V;
  names: Record<V, TextKey>;
  options: readonly V[];
  disabled?: boolean;
  onChange: (value: V) => void;
}

function Choice<V extends string>({ label, value, names, options, disabled, onChange }: ChoiceProps<V>) {
  const t = useT();
  return (
    <label className="bg-field">
      <span>{label}</span>
      <select value={value} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.value as V)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {t(names[option])}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LayerSettings({ checks, layers, count }: { checks: LayerCheck[]; layers: Layer[]; count: number }) {
  const t = useT();
  const layer = useGif((s) => s.layers.find((l) => l.uid === s.selected));
  const transparent = useUi((s) => !!s.source?.alpha);
  const { update, setParam } = useGif.getState();
  if (!layer) return null;
  const change = (patch: Partial<Layer>) => update(layer.uid, patch);
  const check = layer.enabled && checks.find((c) => c.uid === layer.uid);
  const speed = layers.find((l) => l.uid === layer.uid)?.speed ?? layer.speed;
  const still = layer.motion === 0;

  const reset = () => {
    const onTop = layer.kind === 'background' && !layer.under;
    const { uid: _, ...fresh } = createLayer(layer.kind, layer.ref, { ...(onTop ? ON_TOP : {}), enabled: layer.enabled });
    change(fresh);
  };
  const setUnder = (under: boolean) => {
    const wouldHide = !under && layer.opacity === 100 && layer.blend === 'normal';
    change({ under, ...(wouldHide ? ON_TOP : {}) });
  };

  const control = (key: ControlKey) => (
    <div key={key} data-control={key}>
      <ParamControl
        label={t(CONTROL_LABELS[key])}
        value={Math.min(layer[key], controlRange(layer, key).max)}
        {...controlRange(layer, key)}
        blocker={still && NEEDS_MOTION.includes(key) ? CONTROL_LABELS.motion : undefined}
        defaultValue={controlDefault(layer.ref, key)}
        resetLabel={t('Reset parameter')}
        onReset={() => change({ [key]: controlDefault(layer.ref, key) })}
        onChange={(v) => change({ [key]: v })}
      />
    </div>
  );
  const def = layer.kind === 'effect' ? effectDef(layer.ref) : undefined;
  const param = (p: ParamDef) => (
    <div key={p.key} data-param={p.key}>
      <ParamControl
        options={p.options}
        label={t(p.label)}
        value={layer.params[p.key]}
        min={p.min}
        max={p.max}
        step={p.step}
        blocker={def && blockerOf(def, p, layer.params)?.label}
        defaultValue={p.value}
        resetLabel={t('Reset parameter')}
        onReset={() => setParam(layer.uid, p.key, p.value)}
        onChange={(v) => setParam(layer.uid, p.key, v)}
      />
    </div>
  );

  return (
    <section className="panel-section gif-settings" data-testid="gif-layer-settings">
      <h2>{t(layerLabel(layer))}</h2>
      {check && <p className="error">{troubleText(t, check)}</p>}
      {speed < layer.speed && (
        <p className="hint gif-slowed">
          {t('Too few frames for this speed. Speed used now:')} {speed} ({count})
        </p>
      )}
      <button type="button" className="btn btn-small gif-defaults" onClick={reset}>
        {t('Reset this effect')}
      </button>
      {MAIN_CONTROLS.map(control)}
      {layer.kind === 'background' && (transparent || layer.under) && (
        <label className="check gif-under">
          <input type="checkbox" checked={layer.under} onChange={(e) => setUnder(e.target.checked)} />
          {t('Behind the picture')}
        </label>
      )}
      <details className="advanced">
        <summary>{t('Advanced')}</summary>
        {MORE_CONTROLS.map(control)}
        <Choice
          label={t('Pace of movement')}
          value={layer.curve}
          names={CURVE_LABELS}
          options={TIME_CURVES}
          disabled={still}
          onChange={(curve) => change({ curve })}
        />
        {canBlend(layer, layers) && (
          <Choice
            label={t('How it mixes with the picture')}
            value={layer.blend}
            names={BLEND_LABELS}
            options={BLEND_MODES}
            onChange={(blend) => change({ blend })}
          />
        )}
        {transparent && canClip(layer) && (
          <label className="check gif-clip">
            <input type="checkbox" checked={layer.clip} onChange={(e) => change({ clip: e.target.checked })} />
            {t('Only on the picture itself')}
          </label>
        )}
        <h3>{t('Effect parameters')}</h3>
        {paramDefs(layer).map(param)}
      </details>
    </section>
  );
}
