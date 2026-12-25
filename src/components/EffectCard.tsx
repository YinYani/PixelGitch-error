import { blockerOf, type EffectDef, type ParamDef } from '../effects/types';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { Button } from './Button';
import { HYBRID_EFFECT } from './HybridControl';
import { ParamControl } from './ParamControl';
import { Toggle } from './Toggle';
import { Tooltip } from './Tooltip';

/** One effect of the editor: its switch, its lock and its parameters. */
export function EffectCard({ def }: { def: EffectDef }) {
  const t = useT();
  const state = useEditor((s) => s.settings.effects[def.id]);
  const { toggleEffect, toggleEffectLock, setParam, resetParam } = useEditor.getState();
  const basic = def.params.filter((p) => !p.advanced);
  const advanced = def.params.filter((p) => p.advanced);
  const lockLabel = t(state.locked ? 'Unlock effect' : 'Lock effect');

  const control = (p: ParamDef) => (
    <ParamControl
      key={p.key}
      options={p.options}
      label={t(p.label)}
      value={state.params[p.key]}
      min={p.min}
      max={p.max}
      step={p.step}
      disabled={!state.enabled}
      blocker={blockerOf(def, p, state.params)?.label}
      defaultValue={p.value}
      resetLabel={t('Reset parameter')}
      onReset={() => resetParam(def.id, p.key)}
      onChange={(v) => setParam(def.id, p.key, v)}
    />
  );

  const names = ['effect', state.enabled && 'is-on', state.locked && 'is-locked', def.id === HYBRID_EFFECT && 'is-holo'];

  return (
    <article className={names.filter(Boolean).join(' ')}>
      <div className="effect-header">
        <Toggle className="effect-toggle" checked={state.enabled} onChange={() => toggleEffect(def.id)}>
          {t(def.label)}
        </Toggle>
        <Tooltip text={lockLabel} side="left">
          <Button
            small
            icon={state.locked ? 'locked' : 'unlocked'}
            className={`effect-lock${state.locked ? ' is-locked' : ''}`}
            aria-label={lockLabel}
            onClick={() => toggleEffectLock(def.id)}
          />
        </Tooltip>
      </div>
      <div className="effect-params">{basic.map(control)}</div>
      {advanced.length > 0 && (
        <details className="advanced">
          <summary>{t('Advanced')}</summary>
          <div className="effect-params">{advanced.map(control)}</div>
        </details>
      )}
    </article>
  );
}
