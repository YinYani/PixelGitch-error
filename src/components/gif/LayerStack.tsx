import type { LayerCheck } from '../../gif/render';
import { useT } from '../../i18n';
import { useGif } from '../../store/gif';
import { layerLabel, troubleText } from './texts';

export function LayerStack({ checks }: { checks: LayerCheck[] }) {
  const t = useT();
  const layers = useGif((s) => s.layers);
  const selected = useGif((s) => s.selected);
  const { select, update, move, remove } = useGif.getState();
  if (!layers.length) return null;
  return (
    <section className="panel-section">
      <h2>{t('Your effects')}</h2>
      {layers.length > 1 && (
        <p className="hint gif-order">
          {t('All effects are seen at once. The lower in the list, the stronger. A background can stay behind the picture.')}
        </p>
      )}
      <ol className="gif-layers">
        {layers.map((l, i) => {
          const name = t(layerLabel(l));
          const check = l.enabled && checks.find((c) => c.uid === l.uid);
          return (
            <li key={l.uid} className={`gif-layer${selected === l.uid ? ' is-selected' : ''}`} data-ref={`${l.kind}:${l.ref}`}>
              <input
                type="checkbox"
                checked={l.enabled}
                aria-label={`${t('Layer on')}: ${name}`}
                onChange={(e) => update(l.uid, { enabled: e.target.checked })}
              />
              <button type="button" className="gif-layer-name" onClick={() => select(l.uid)}>
                {name}
                {check && (
                  <span className="gif-still" data-trouble={check.trouble}>
                    ⚠ {troubleText(t, check)}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="btn btn-small gif-up"
                disabled={i === 0}
                aria-label={`${t('Move earlier')}: ${name}`}
                onClick={() => move(l.uid, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-small gif-down"
                disabled={i === layers.length - 1}
                aria-label={`${t('Move later')}: ${name}`}
                onClick={() => move(l.uid, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn btn-small gif-remove"
                aria-label={`${t('Delete')}: ${name}`}
                onClick={() => remove(l.uid)}
              >
                ×
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
