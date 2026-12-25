import { FRACTAL_EFFECTS } from '../../effects/fractal';
import { CATEGORIES, EFFECTS } from '../../effects/registry';
import { BACKGROUND_STYLES } from '../../engine/background';
import { ON_TOP, type Layer } from '../../gif/layers';
import { useT } from '../../i18n';
import { useEditor } from '../../store/editor';
import { useGif } from '../../store/gif';
import { useUi } from '../../store/ui';
import { UploadZone } from '../UploadZone';
import { layerLabel } from './texts';

export function EffectList() {
  const t = useT();
  const layers = useGif((s) => s.layers);
  const { toggle, importEditor, clear } = useGif.getState();
  const editorHasEffects = useEditor((s) => Object.values(s.settings.effects).some((e) => e.enabled));
  // Behind a picture without empty places a background could not be seen.
  const solid = useUi((s) => !!s.source && !s.source.alpha);
  const start = (kind: Layer['kind']) => (kind === 'background' && solid ? ON_TOP : undefined);
  const has = (kind: Layer['kind'], ref: string) => layers.some((l) => l.kind === kind && l.ref === ref);
  const item = (kind: Layer['kind'], ref: string) => (
    <label key={ref} className="check gif-pick" data-ref={`${kind}:${ref}`}>
      <input type="checkbox" checked={has(kind, ref)} onChange={() => toggle(kind, ref, start(kind))} />
      {t(layerLabel({ kind, ref }))}
    </label>
  );
  return (
    <aside className="panel gif-list">
      <UploadZone save="gif" />
      <section className="panel-section">
        <h2>{t('GIF Effects')}</h2>
        <p className="hint">{t('Tick an effect, then press Play.')}</p>
        <div className="gif-list-actions">
          <button
            type="button"
            className="btn btn-small gif-import"
            disabled={!editorHasEffects}
            onClick={() => importEditor(useEditor.getState().settings)}
          >
            {t('Take from editor')}
          </button>
          <button type="button" className="btn btn-small gif-clear" disabled={!layers.length} onClick={clear}>
            {t('Clear')}
          </button>
        </div>
        <fieldset className="gif-group gif-fractals">
          <legend>{t('Moving patterns')}</legend>
          {FRACTAL_EFFECTS.map((e) => item('effect', e.id))}
        </fieldset>
        {CATEGORIES.map((c) => (
          <fieldset key={c.id} className="gif-group">
            <legend>{t(c.label)}</legend>
            {EFFECTS.filter((e) => e.category === c.id).map((e) => item('effect', e.id))}
          </fieldset>
        ))}
        <fieldset className="gif-group">
          <legend>{t('Backgrounds')}</legend>
          {BACKGROUND_STYLES.map((s) => item('background', s))}
        </fieldset>
      </section>
    </aside>
  );
}
