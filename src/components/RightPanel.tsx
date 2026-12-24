import { useState } from 'react';
import { CATEGORIES, EFFECTS } from '../effects/registry';
import { CURVE_KEYS, CURVE_MAX_POINTS, defaultCurve, evaluateCurve, type CurveKey, type CurvePoint } from '../engine/curves';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { CurveGraph } from './CurveEditor';
import { ParamControl } from './ParamControl';
import { Slider } from './Slider';

interface RightPanelProps {
  className?: string;
}

export function RightPanel({ className = '' }: RightPanelProps) {
  const t = useT();
  const category = useUi((s) => s.category);
  const settings = useEditor((s) => s.settings);
  const { setGlobal, setHybrid, toggleEffect, toggleEffectLock, setParam, resetParam, resetTransformation, reseed } = useEditor.getState();
  const { setCurve, resetCurve, resetCurves } = useEditor.getState();
  const [curveKey, setCurveKey] = useState<CurveKey>('envelope');
  const label = CATEGORIES.find((c) => c.id === category)!.label;
  const curvePoints = settings.curves[curveKey] ?? defaultCurve();

  const addCurvePoint = () => {
    if (curvePoints.length >= CURVE_MAX_POINTS) return;
    // Insert into the widest x gap at the current curve height.
    let bestX = 0.5;
    let bestGap = 0;
    for (let i = 0; i < curvePoints.length - 1; i++) {
      const gap = curvePoints[i + 1].x - curvePoints[i].x;
      if (gap > bestGap) {
        bestGap = gap;
        bestX = (curvePoints[i].x + curvePoints[i + 1].x) / 2;
      }
    }
    const next: CurvePoint[] = [...curvePoints.map((p) => ({ ...p })), { x: bestX, y: evaluateCurve(curvePoints, bestX) }].sort(
      (a, b) => a.x - b.x,
    );
    setCurve(curveKey, next);
  };

  return (
    <aside className={`panel panel-right ${className}`}>
      <section className="panel-section global">
        <h2>{t('Global distortion')}</h2>
        <Slider label={t('Distortion')} value={settings.global} min={0} max={100} onChange={setGlobal} />
        <p className="hint">{t('50 = effects as set · 0 = calm · 100 = double fragmentation, melt, glitch and colour shift.')}</p>
        <button className="btn btn-small" onClick={reseed} title={t('Pick a new random pattern for glitch, melt and noise')}>
          {t('New random seed')}
        </button>
      </section>
      <section className="panel-section hybrid-control">
        <div className="section-head">
          <h2>{t('Hybrid Distortion')}</h2>
          <button
            type="button"
            className="btn btn-small"
            onClick={resetTransformation}
            title={t('Turn every effect off and restore default settings')}
            aria-label={t('Turn every effect off and restore default settings')}
          >
            ↺
          </button>
        </div>
        <Slider
          label={t('Hybrid Distortion')}
          value={settings.hybrid}
          min={0}
          max={100}
          onChange={setHybrid}
          defaultValue={50}
          onReset={() => setHybrid(50)}
          resetLabel={t('Reset parameter')}
        />
        <p className="hint">
          {t(
            'Main control of the hybrid engine: changes the pixel structure scale, distortion geometry, mask coverage, blending with the original and how color follows geometry. 0 is off, 100 is a full hybrid transformation.',
          )}
        </p>
        <details className="advanced curve-editor">
          <summary>{t('Custom curves')}</summary>
          <div className="curve-editor-body">
            <select
              className="curve-select"
              aria-label={t('Coefficient')}
              value={curveKey}
              onChange={(e) => setCurveKey(e.target.value as CurveKey)}
            >
              {CURVE_KEYS.map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
            <CurveGraph points={curvePoints} onChange={(pts) => setCurve(curveKey, pts)} />
            <div className="curve-actions">
              <button
                type="button"
                className="btn btn-small curve-add"
                disabled={curvePoints.length >= CURVE_MAX_POINTS}
                onClick={addCurvePoint}
              >
                {t('Add point')}
              </button>
              <button type="button" className="btn btn-small curve-reset" onClick={() => resetCurve(curveKey)}>
                {t('Restore curve')}
              </button>
              <button type="button" className="btn btn-small curves-reset" onClick={resetCurves}>
                {t('Restore all curves')}
              </button>
            </div>
            <p className="hint">
              {t(
                'The curve sets a coefficient multiplier (0.2–2.2) depending on Hybrid Distortion. Double-click the graph to add a point, drag a point to move it.',
              )}
            </p>
          </div>
        </details>
      </section>
      <section className="panel-section">
        <h2>{t('{name} effects').replace('{name}', t(label))}</h2>
        {EFFECTS.filter((e) => e.category === category).map((def) => {
          const st = settings.effects[def.id];
          const basic = def.params.filter((p) => !p.advanced);
          const advanced = def.params.filter((p) => p.advanced);
          const renderParam = (p: (typeof def.params)[number]) => (
            <ParamControl
              key={p.key}
              options={p.options}
              label={t(p.label)}
              value={st.params[p.key]}
              min={p.min}
              max={p.max}
              step={p.step}
              disabled={!st.enabled}
              defaultValue={p.value}
              resetLabel={t('Reset parameter')}
              onReset={() => resetParam(def.id, p.key)}
              onChange={(v) => setParam(def.id, p.key, v)}
            />
          );
          return (
            <div key={def.id} className={`effect${st.enabled ? ' is-on' : ''}`}>
              <div className="effect-header">
                <label className="effect-toggle">
                  <input type="checkbox" checked={st.enabled} onChange={() => toggleEffect(def.id)} />
                  <span className="switch" />
                  <span>{t(def.label)}</span>
                </label>
                <button
                  type="button"
                  className={`btn btn-small effect-lock${st.locked ? ' is-locked' : ''}`}
                  onClick={() => toggleEffectLock(def.id)}
                  title={st.locked ? t('Unlock effect') : t('Lock effect')}
                  aria-label={st.locked ? t('Unlock effect') : t('Lock effect')}
                >
                  {st.locked ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                    </svg>
                  )}
                </button>
              </div>
              <div className="effect-params">{basic.map(renderParam)}</div>
              {advanced.length > 0 && (
                <details className="advanced">
                  <summary>{t('Advanced')}</summary>
                  <div className="effect-params">{advanced.map(renderParam)}</div>
                </details>
              )}
            </div>
          );
        })}
      </section>
    </aside>
  );
}
