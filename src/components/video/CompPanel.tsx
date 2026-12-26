import { useT } from '../../i18n';
import { currentComp, useVideo } from '../../store/video';
import { layerEnd } from '../../video/edit';
import { exactFps, FPS_LIST, LIMITS, SIZE_PRESETS } from '../../video/model';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Toggle } from '../Toggle';
import { LateNumber } from './LateNumber';

const divisor = (a: number, b: number): number => (b ? divisor(b, a % b) : a);

/** 16:9 and the like; odd sizes are given as a number. */
function ratio(w: number, h: number): string {
  const d = divisor(w, h);
  return w / d <= 32 ? `${w / d}:${h / d}` : `${(w / h).toFixed(2)}:1`;
}

export function CompPanel() {
  const t = useT();
  const comp = useVideo(currentComp);
  const { setComp } = useVideo.getState();
  const size = `${comp.width}x${comp.height}`;
  const known = SIZE_PRESETS.some(([w, h]) => size === `${w}x${h}`);
  const fps = exactFps(comp.fps);
  const last = Math.max(0, ...comp.layers.map(layerEnd));
  return (
    <Section title={t('Composition')} data-testid="comp-panel">
      <label className="bg-field">
        <span>{t('Name')}</span>
        <input type="text" className="preset-name" value={comp.name} onChange={(e) => setComp({ name: e.target.value })} />
      </label>
      <label className="bg-field">
        <span>{t('Resolution')}</span>
        <select
          aria-label={t('Resolution')}
          value={known ? size : ''}
          onChange={(e) => {
            const [width, height] = e.target.value.split('x').map(Number);
            if (width) setComp({ width, height });
          }}
        >
          {!known && <option value="">{t('Own size')}</option>}
          {SIZE_PRESETS.map(([w, h]) => (
            <option key={`${w}x${h}`} value={`${w}x${h}`}>
              {w} × {h}
            </option>
          ))}
        </select>
      </label>
      <div className="media-pair">
        <NumberField label={t('Width, px')} value={comp.width} {...LIMITS.side} onChange={(width) => setComp({ width })} />
        <NumberField label={t('Height, px')} value={comp.height} {...LIMITS.side} onChange={(height) => setComp({ height })} />
      </div>
      <p className="hint">
        {t('Proportions')} {ratio(comp.width, comp.height)}
      </p>
      <div className="media-pair">
        <label className="bg-field gif-number">
          <span>{t('Frames per second')}</span>
          <select aria-label={t('Frames per second')} value={comp.fps} onChange={(e) => setComp({ fps: Number(e.target.value) })}>
            {FPS_LIST.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label className="bg-field gif-number">
          <span>{t('Duration, s')}</span>
          <LateNumber
            key={comp.id}
            label={t('Duration, s')}
            value={comp.length / fps}
            {...LIMITS.duration}
            step={0.1}
            onCommit={(s) => setComp({ length: Math.round(s * fps) })}
          />
        </label>
      </div>
      {last > 0 && last !== comp.length && (
        <Button small className="video-trim-comp" onClick={() => setComp({ length: last })}>
          {t('End with the last layer')}
        </Button>
      )}
      <Toggle checked={comp.background === null} onChange={(e) => setComp({ background: e.target.checked ? null : '#000000' })}>
        {t('Transparent background')}
      </Toggle>
      {comp.background !== null && (
        <label className="bg-field">
          <span>{t('Background colour')}</span>
          <input type="color" value={comp.background} onChange={(e) => setComp({ background: e.target.value })} />
        </label>
      )}
    </Section>
  );
}
