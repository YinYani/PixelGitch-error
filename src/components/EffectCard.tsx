import { blockerOf, type EffectDef, type ParamDef } from '../effects/types';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { ParamControl } from './ParamControl';

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d={locked ? 'M7 11V7a5 5 0 0 1 10 0v4' : 'M7 11V7a5 5 0 0 1 9.9-1'} />
    </svg>
  );
}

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

  return (
    <div className={`effect${state.enabled ? ' is-on' : ''}`}>
      <div className="effect-header">
        <label className="effect-toggle">
          <input type="checkbox" checked={state.enabled} onChange={() => toggleEffect(def.id)} />
          <span className="switch" />
          <span>{t(def.label)}</span>
        </label>
        <button
          type="button"
          className={`btn btn-small effect-lock${state.locked ? ' is-locked' : ''}`}
          onClick={() => toggleEffectLock(def.id)}
          title={lockLabel}
          aria-label={lockLabel}
        >
          <LockIcon locked={state.locked} />
        </button>
      </div>
      <div className="effect-params">{basic.map(control)}</div>
      {advanced.length > 0 && (
        <details className="advanced">
          <summary>{t('Advanced')}</summary>
          <div className="effect-params">{advanced.map(control)}</div>
        </details>
      )}
    </div>
  );
}
