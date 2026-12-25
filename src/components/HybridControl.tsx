import { useState } from 'react';
import { CURVE_KEYS, CURVE_MAX_POINTS, defaultCurve, evaluateCurve, type CurveKey, type CurvePoint } from '../engine/curves';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { CurveGraph } from './CurveEditor';
import { Slider } from './Slider';

/** The only effect that listens to Hybrid Distortion. */
const HYBRID_EFFECT = 'hybridEngine';
const HYBRID_DEFAULT = 50;

/** Adds a point in the widest gap, at the height the curve has there. */
function withNewPoint(points: CurvePoint[]): CurvePoint[] {
  let x = 0.5;
  let widest = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1].x - points[i].x;
    if (gap <= widest) continue;
    widest = gap;
    x = (points[i].x + points[i + 1].x) / 2;
  }
  return [...points, { x, y: evaluateCurve(points, x) }].sort((a, b) => a.x - b.x);
}

function CurveEditor() {
  const t = useT();
  const curves = useEditor((s) => s.settings.curves);
  const { setCurve, resetCurve, resetCurves } = useEditor.getState();
  const [key, setKey] = useState<CurveKey>('envelope');
  const points = curves[key] ?? defaultCurve();
  const full = points.length >= CURVE_MAX_POINTS;
  return (
    <details className="advanced curve-editor">
      <summary>{t('Custom curves')}</summary>
      <div className="curve-editor-body">
        <select className="curve-select" aria-label={t('Coefficient')} value={key} onChange={(e) => setKey(e.target.value as CurveKey)}>
          {CURVE_KEYS.map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
        <CurveGraph points={points} onChange={(next) => setCurve(key, next)} />
        <div className="curve-actions">
          <button type="button" className="btn btn-small curve-add" disabled={full} onClick={() => setCurve(key, withNewPoint(points))}>
            {t('Add point')}
          </button>
          <button type="button" className="btn btn-small curve-reset" onClick={() => resetCurve(key)}>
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
  );
}

export function HybridControl() {
  const t = useT();
  const hybrid = useEditor((s) => s.settings.hybrid);
  const active = useEditor((s) => s.settings.effects[HYBRID_EFFECT].enabled);
  const { setHybrid, toggleEffect, reset } = useEditor.getState();
  const resetLabel = t('Turn every effect off and restore default settings');
  const turnOn = () => {
    toggleEffect(HYBRID_EFFECT);
    useUi.getState().set({ category: 'hybrid' });
  };
  return (
    <section className="panel-section hybrid-control">
      <div className="section-head">
        <h2>{t('Hybrid Distortion')}</h2>
        <button type="button" className="btn btn-small" onClick={reset} title={resetLabel} aria-label={resetLabel}>
          ↺
        </button>
      </div>
      <Slider
        label={t('Hybrid Distortion')}
        value={hybrid}
        min={0}
        max={100}
        disabled={!active}
        onChange={setHybrid}
        defaultValue={HYBRID_DEFAULT}
        onReset={() => setHybrid(HYBRID_DEFAULT)}
        resetLabel={t('Reset parameter')}
      />
      {active ? (
        <>
          <p className="hint">{t('0 is off, 100 is the full transformation.')}</p>
          <CurveEditor />
        </>
      ) : (
        <>
          <p className="hint">{t('Works only with “Pixel Hybrid Engine”.')}</p>
          <button type="button" className="btn btn-small hybrid-on" onClick={turnOn}>
            {t('Turn it on')}
          </button>
        </>
      )}
    </section>
  );
}
