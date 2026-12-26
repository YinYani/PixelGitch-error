import { useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { CATEGORIES, EFFECTS } from '../../effects/registry';
import { blockerOf, type ParamDef } from '../../effects/types';
import { effectDef, type BlendMode } from '../../gif/layers';
import { useT, type TextKey } from '../../i18n';
import { useVideo } from '../../store/video';
import {
  addEffect,
  copyEffects,
  effectKey,
  effectValues,
  isCommon,
  moveEffect,
  newSeed,
  pasteEffects,
  patchEffect,
  removeEffect,
  resetEffect,
  type CopiedEffects,
  type LayerEffect,
} from '../../video/effects';
import { useBroken } from '../../video/fx';
import { isLocked, isSound, valueAt, type Layer, type ValueKey } from '../../video/model';
import { Button } from '../Button';
import { Section } from '../Panel';
import { ParamControl } from '../ParamControl';
import { Toggle } from '../Toggle';

/** Effects taken from a layer; they wait here also when another layer is selected. */
const useCopied = create<{ copied: CopiedEffects; from: string }>(() => ({ copied: [], from: '' }));

const BLENDS: [BlendMode, TextKey][] = [
  ['normal', 'Normal'],
  ['screen', 'Screen'],
  ['multiply', 'Multiply'],
  ['overlay', 'Overlay'],
  ['add', 'Add'],
  ['difference', 'Difference'],
];

interface Props {
  layer: Layer;
  /** Frame of the layer under the playhead. */
  local: number;
  /** Selected layers. */
  count: number;
  /** Puts the mark of keys before a field. */
  keyed: (keys: readonly ValueKey[], label: TextKey, field: ReactNode) => ReactNode;
}

/** Effects of the selected layer in the order they work. */
export function EffectsSection({ layer, local, count, keyed }: Props) {
  const t = useT();
  const { copied, from } = useCopied();
  const [open, setOpen] = useState<string | null>(null);
  const { editLayer, editComp } = useVideo.getState();
  const effects = layer.effects ?? [];
  const change = (make: (l: Layer) => Layer, key?: string) =>
    editLayer(layer.id, (_, c, l) => ({ ...c, layers: c.layers.map((x) => (x === l ? make(l) : x)) }), key);
  const copy = (id?: string) => useCopied.setState({ copied: copyEffects(layer, id), from: layer.id });
  /** Into every selected layer. */
  const paste = () => {
    const ids = new Set(useVideo.getState().selected);
    editComp((c) => ({ ...c, layers: c.layers.map((l) => (ids.has(l.id) && !isSound(l) && !isLocked(c, l) ? pasteEffects(l, copied) : l)) }));
  };

  return (
    <Section title={t('Effects')} data-testid="video-effects">
      <select
        aria-label={t('Add an effect…')}
        value=""
        onChange={(e) => {
          const ref = e.target.value;
          let made: string | undefined;
          change((l) => {
            const next = addEffect(l, ref);
            made = next.effects!.at(-1)!.id;
            return next;
          });
          if (made) setOpen(made);
        }}
      >
        <option value="">{t('Add an effect…')}</option>
        {CATEGORIES.map((c) => (
          <optgroup key={c.id} label={t(c.label)}>
            {EFFECTS.filter((e) => e.category === c.id).map((e) => (
              <option key={e.id} value={e.id}>
                {t(e.label)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {(effects.length > 0 || copied.length > 0) && (
        <div className="tabs-chips fx-tools">
          {effects.length > 0 && (
            <Button small icon="copy" onClick={() => copy()}>
              {t('Copy all')}
            </Button>
          )}
          {copied.length > 0 && (
            <Button small icon="paste" onClick={paste} title={copied.map(({ effect }) => t(effectDef(effect.ref)!.label)).join(', ')}>
              {`${t('Paste')} (${copied.length})`}
            </Button>
          )}
        </div>
      )}
      {from === layer.id && count === 1 && <p className="hint">{t('Effects are copied. Select another layer and press “Paste”.')}</p>}
      {effects.length > 1 && <p className="hint">{t('Effects work from top to bottom.')}</p>}
      {effects.map((effect, i) => (
        <EffectItem
          key={effect.id}
          layer={layer}
          effect={effect}
          local={local}
          first={i === 0}
          last={i === effects.length - 1}
          open={open === effect.id}
          onOpen={(on) => setOpen(on ? effect.id : null)}
          onCopy={() => copy(effect.id)}
          change={change}
          keyed={keyed}
        />
      ))}
    </Section>
  );
}

interface ItemProps extends Pick<Props, 'layer' | 'local' | 'keyed'> {
  effect: LayerEffect;
  first: boolean;
  last: boolean;
  open: boolean;
  onOpen: (on: boolean) => void;
  onCopy: () => void;
  change: (make: (l: Layer) => Layer, key?: string) => void;
}

function EffectItem({ layer, effect, local, first, last, open, onOpen, onCopy, change, keyed }: ItemProps) {
  const t = useT();
  const broken = useBroken((s) => s.broken[effect.id]);
  const { setValues } = useVideo.getState();
  const { id, ref, enabled, blend } = effect;
  const def = effectDef(ref)!;
  const all = effectValues(ref);
  const values = Object.fromEntries(all.map((d) => [d.key, valueAt(layer, effectKey(id, d.key), local)]));
  const name = t(def.label);

  const control = (d: ParamDef) => {
    const key = effectKey(id, d.key);
    return (
      <div key={d.key} data-param={d.key}>
        {keyed(
          [key],
          d.label,
          <ParamControl
            options={d.options}
            label={t(d.label)}
            value={d.options ? Math.round(values[d.key]) : values[d.key]}
            min={d.min}
            max={d.max}
            step={d.step}
            blocker={blockerOf({ params: [...all], offAt: isCommon(d.key) ? undefined : def.offAt }, d, values)?.label}
            defaultValue={d.value}
            resetLabel={t('Reset parameter')}
            onReset={() => setValues({ [key]: d.value })}
            onChange={(v) => setValues({ [key]: v })}
          />,
        )}
      </div>
    );
  };
  const own = all.filter((d) => !isCommon(d.key));
  const tool = (icon: 'up' | 'down' | 'copy' | 'trash', label: TextKey, action: () => void, disabled = false) => (
    <Button small icon={icon} disabled={disabled} title={t(label)} aria-label={`${t(label)}: ${name}`} onClick={action} />
  );

  return (
    <article className={`effect fx-item${enabled ? ' is-on' : ''}`} data-effect={ref}>
      <Toggle className="effect-toggle" checked={enabled} onChange={(e) => change((l) => patchEffect(l, id, { enabled: e.target.checked }))}>
        {name}
      </Toggle>
      <div className="fx-tools">
        {tool('up', 'Apply earlier', () => change((l) => moveEffect(l, id, -1)), first)}
        {tool('down', 'Apply later', () => change((l) => moveEffect(l, id, 1)), last)}
        {tool('copy', 'Copy', onCopy)}
        {tool('trash', 'Delete', () => change((l) => removeEffect(l, id)))}
      </div>
      {broken !== undefined && enabled && <p className="error">{`${t('It could not be drawn and is left out')} (${broken})`}</p>}
      <details className="advanced" open={open} onToggle={(e) => e.currentTarget.open !== open && onOpen(e.currentTarget.open)}>
        <summary>{t('Settings')}</summary>
        {open && (
          <>
            {own.filter((d) => !d.advanced).map(control)}
            {all.filter((d) => isCommon(d.key)).map(control)}
            {own.filter((d) => d.advanced).map(control)}
            <label className="param-list">
              <span>{t('Mixing')}</span>
              <select value={blend} aria-label={t('Mixing')} onChange={(e) => change((l) => patchEffect(l, id, { blend: e.target.value as BlendMode }))}>
                {BLENDS.map(([mode, label]) => (
                  <option key={mode} value={mode}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <div className="tabs-chips">
              <Button small onClick={() => change((l) => patchEffect(l, id, { seed: newSeed() }))}>
                {t('New random seed')}
              </Button>
              <Button small onClick={() => change((l) => resetEffect(l, id))}>
                {t('Reset this effect')}
              </Button>
            </div>
          </>
        )}
      </details>
    </article>
  );
}
