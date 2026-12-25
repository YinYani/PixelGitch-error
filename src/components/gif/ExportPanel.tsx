import { useEffect, useRef, useState } from 'react';
import { downloadBlob, resultFilename } from '../../engine/export';
import { hexToRgb } from '../../engine/colorText';
import { exportGif, type GifReport } from '../../gif/export';
import { fillsEmptyPlaces, type Layer } from '../../gif/layers';
import { Pool, Stopped } from '../../gif/pool';
import type { PreviewState } from '../../gif/preview';
import type { GifSource } from '../../gif/source';
import { useT, type TextKey } from '../../i18n';
import { clamp, frameCount, GIF_LIMITS, lengthLimits, trimRange, useGif } from '../../store/gif';
import { useUi } from '../../store/ui';
import { NumberInput } from '../NumberInput';
import { Slider } from '../Slider';
import { errorText, layerLabel, stillReason, TROUBLES } from './texts';
import type { Reading } from './useGifSource';

type ExportState =
  | { status: 'idle' }
  | { status: 'busy'; progress: number }
  | { status: 'done'; report: GifReport; size: number }
  | { status: 'error'; message: string }
  | { status: 'cancelled' };

export function ExportPanel({
  source,
  reading,
  preview,
  layers,
}: {
  source: GifSource | null;
  reading: Reading;
  preview: PreviewState;
  layers: Layer[];
}) {
  const t = useT();
  const settings = useGif((s) => s.settings);
  const picture = useUi((s) => s.source);
  const { set, setFrames } = useGif.getState();
  const [state, setState] = useState<ExportState>({ status: 'idle' });
  const poolRef = useRef<Pool | null>(null);
  const count = frameCount(settings);
  const canFill = !!picture?.alpha && !fillsEmptyPlaces(layers);
  const limits = lengthLimits(settings.fps);
  // A picture is never enlarged, so a side longer than its own would change nothing.
  const { min: shortest, max: longest } = GIF_LIMITS.longSide;
  const longSide = {
    min: shortest,
    max: picture ? Math.max(shortest, Math.min(longest, Math.max(picture.width, picture.height))) : longest,
  };

  useEffect(() => () => poolRef.current?.close(), []);

  const run = async () => {
    if (!source || !picture) return;
    const pool = new Pool();
    poolRef.current = pool;
    setState({ status: 'busy', progress: 0 });
    useGif.setState({ saving: true });
    try {
      const { blob, report } = await exportGif(
        pool,
        { source, layers, seed: settings.seed, count },
        trimRange(settings),
        {
          fps: settings.fps,
          quality: settings.quality,
          loop: settings.loop,
          loopCount: settings.loopCount,
          matte: settings.matte ? hexToRgb(settings.matte) : null,
        },
        (progress) => setState({ status: 'busy', progress }),
      );
      downloadBlob(blob, resultFilename(picture.name, 'gif'));
      setState({ status: 'done', report, size: blob.size });
    } catch (err) {
      if (err instanceof Stopped) setState({ status: 'cancelled' });
      else setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      useGif.setState({ saving: false });
      pool.close();
    }
  };

  const number = (label: TextKey, value: number, range: { min: number; max: number }, apply: (v: number) => void, step = 1) => (
    <label className="bg-field gif-number">
      <span>{t(label)}</span>
      <NumberInput {...range} step={step} value={value} aria-label={t(label)} onChange={apply} />
    </label>
  );

  const reason = source && reading !== 'reading' ? stillReason(preview, layers) : null;
  return (
    <section className="panel-section gif-export">
      {reason && (
        <p className="media-warning gif-warning">
          {t('This GIF will stand still.')} {t(reason)}
        </p>
      )}
      <div className="gif-export-actions">
        <button
          type="button"
          className="btn btn-accent gif-render"
          disabled={!source || reading === 'reading' || state.status === 'busy'}
          onClick={() => void run()}
        >
          {t('Download GIF')}
        </button>
        {state.status === 'busy' && (
          <button type="button" className="btn gif-cancel" onClick={() => poolRef.current?.close()}>
            {t('Cancel')}
          </button>
        )}
      </div>
      {state.status === 'busy' && <progress className="gif-progress" max={1} value={state.progress} />}
      {state.status === 'cancelled' && <p className="hint gif-result">{t('Stopped')}</p>}
      {state.status === 'error' && <p className="error gif-result">{errorText(t, state.message)}</p>}
      {state.status === 'done' && (
        <p
          className="hint gif-result"
          data-testid="gif-result"
          data-frames={state.report.frames}
          data-distinct={state.report.distinct}
          data-duration={state.report.durationMs}
          data-loop={state.report.loopCount ?? 'once'}
        >
          {t('GIF downloaded')}, {(state.size / 1048576).toFixed(1)} MB. {t('Frames in the file')}: {state.report.frames},{' '}
          {t('different ones')}: {state.report.distinct}.
          {state.report.distinct < 2 && (
            <span className="error">
              {' '}
              {t('The GIF has no movement')}. {reason && t(reason)}
            </span>
          )}
          {[...state.report.broken].map(([uid, why]) => {
            const layer = layers.find((l) => l.uid === uid);
            return (
              <span key={uid} className="error">
                {' '}
                {layer && t(layerLabel(layer))}: {t(TROUBLES.broken)} ({why})
              </span>
            );
          })}
        </p>
      )}
      <Slider
        label={t('Duration, s')}
        value={clamp(settings.duration, limits.duration)}
        {...limits.duration}
        step={0.1}
        onChange={(duration) => set({ duration })}
      />
      <Slider label={t('Frames per second')} value={settings.fps} {...GIF_LIMITS.fps} onChange={(fps) => set({ fps })} />
      <details className="advanced">
        <summary>{t('Advanced')}</summary>
        {number('Frame count', count, limits.frames, setFrames)}
        <Slider
          label={t('GIF size, px')}
          value={clamp(settings.longSide, longSide)}
          {...longSide}
          onChange={(longSide) => set({ longSide })}
        />
        {source && (
          <p className="hint">
            {source.width} × {source.height}px
          </p>
        )}
        <Slider label={t('Quality')} value={settings.quality} min={1} max={100} onChange={(quality) => set({ quality })} />
        <label className="check">
          <input type="checkbox" checked={settings.loop} onChange={(e) => set({ loop: e.target.checked })} />
          {t('Loop')}
        </label>
        {settings.loop && number('Loop count (0 = forever)', settings.loopCount, GIF_LIMITS.loopCount, (loopCount) => set({ loopCount }))}
        {canFill && (
          <label className="check">
            <input
              type="checkbox"
              checked={settings.matte !== null}
              onChange={(e) => set({ matte: e.target.checked ? '#0b0a0f' : null })}
            />
            {t('Fill empty areas with a colour')}
          </label>
        )}
        {canFill && settings.matte !== null && (
          <input type="color" value={settings.matte} aria-label={t('Fill colour')} onChange={(e) => set({ matte: e.target.value })} />
        )}
        {number('Picture number', settings.seed, { min: 0, max: 2147483647 }, (seed) => set({ seed }))}
      </details>
    </section>
  );
}
