import type { LayerCheck } from '../../gif/render';
import { useT } from '../../i18n';
import { useGif } from '../../store/gif';
import { layerLabel, troubleText } from './texts';
import { Button } from '../Button';
import { Section } from '../Panel';

export function LayerStack({ checks }: { checks: LayerCheck[] }) {
  const t = useT();
  const layers = useGif((s) => s.layers);
  const selected = useGif((s) => s.selected);
  const { select, update, move, remove } = useGif.getState();
  if (!layers.length) return null;
  return (
    <Section title={t('Your effects')}>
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
                className="switch"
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
              <Button
                small
                className="gif-up"
                disabled={i === 0}
                aria-label={`${t('Move earlier')}: ${name}`}
                onClick={() => move(l.uid, -1)}
              >
                ↑
              </Button>
              <Button
                small
                className="gif-down"
                disabled={i === layers.length - 1}
                aria-label={`${t('Move later')}: ${name}`}
                onClick={() => move(l.uid, 1)}
              >
                ↓
              </Button>
              <Button small className="gif-remove" aria-label={`${t('Delete')}: ${name}`} onClick={() => remove(l.uid)}>
                ×
              </Button>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
