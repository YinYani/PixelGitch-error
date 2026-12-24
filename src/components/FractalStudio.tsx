import { useEffect, useRef, useState } from 'react';
import { downloadBlob, FORMAT_EXT } from '../engine/export';
import { toImageData } from '../engine/source';
import { openImage, sendTo } from '../media/image';
import { FRACTALS, fractalDef, type FractalId } from '../fractals/catalog';
import { startFractal, type FractalJob, type FractalPicture } from '../fractals/client';
import type { FractalChoice } from '../fractals/scene';
import { useT, type TextKey } from '../i18n';
import { BACKGROUND_RESOLUTIONS } from '../store/backgrounds';
import { FRACTAL_SEED_MAX, useFractal } from '../store/fractal';
import { useUi, type AppMode, type ExportFormat } from '../store/ui';
import { BackgroundTabs } from './BackgroundTabs';
import { drawOverlay, OverlayControl, OverlayLayer } from './PictureOverlay';
import { useZoom } from './useZoom';

const PREVIEW_MAX_SIDE = 1000;
const TYPING_PAUSE_MS = 250;
/** The full-size pass of a zoomed preview waits until things settle. */
const SHARP_DELAY_MS = 300;

function drawPicture(canvas: HTMLCanvasElement, p: FractalPicture): void {
  canvas.width = p.width;
  canvas.height = p.height;
  canvas.getContext('2d')!.putImageData(toImageData(p), 0, 0);
}

function thumbnail(source: HTMLCanvasElement): string {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 54;
  const ctx = c.getContext('2d')!;
  const k = Math.max(c.width / source.width, c.height / source.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (c.width - source.width * k) / 2, (c.height - source.height * k) / 2, source.width * k, source.height * k);
  return c.toDataURL('image/jpeg', 0.7);
}

/** Names of ideas rather than of pictures. */
const OWN_VERSION: FractalId[] = ['hausdorff', 'riemann'];

type Task = { kind: 'idle' } | { kind: 'preview' | 'full'; progress: number } | { kind: 'cancelled' } | { kind: 'error'; message: TextKey };

/** Last full-size picture: exporting and then opening it elsewhere draws it once. */
let full: { key: string; picture: FractalPicture } | null = null;

export function FractalStudio() {
  const t = useT();
  const { seed, fractal, width, height, format, quality, shown, history, generate, set, clearHistory } = useFractal();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const jobRef = useRef<FractalJob | null>(null);
  const [task, setTask] = useState<Task>({ kind: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const key = `${fractal}|${seed}|${width}x${height}`;
  const fresh = shown?.key === key;
  const busy = task.kind === 'preview' || task.kind === 'full';
  const label = (id: FractalChoice): TextKey => (id === 'hybrid' ? 'Something new every time' : fractalDef(id).label);

  // Show the kept picture when the tab is opened again.
  useEffect(() => {
    const last = useFractal.getState().shown;
    const canvas = canvasRef.current;
    if (last && canvas) {
      drawPicture(canvas, last.picture);
      canvas.dataset.key = last.key;
    }
    return () => jobRef.current?.cancel();
  }, []);

  useEffect(() => {
    if (useFractal.getState().shown?.key === key) return;
    // Typing a seed should not start a job for every digit.
    const timer = setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const k = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
      const w = Math.max(1, Math.round(width * k)),
        h = Math.max(1, Math.round(height * k));
      setTask({ kind: 'preview', progress: 0 });
      const ctx = canvas.getContext('2d')!;
      const job = startFractal(
        { seed, fractal, width: w, height: h, aspect: width / height },
        {
          progress: (progress) => setTask({ kind: 'preview', progress }),
          rows: (y0, rows) => {
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            ctx.putImageData(new ImageData(rows, w, rows.length / 4 / w), 0, y0);
          },
        },
      );
      jobRef.current = job;
      job.done.then(
        (picture) => {
          if (!picture || jobRef.current !== job) return;
          canvas.dataset.key = key;
          canvas.dataset.renders = String(Number(canvas.dataset.renders ?? 0) + 1);
          canvas.dataset.renderer = picture.renderer;
          canvas.dataset.ms = picture.ms.toFixed(0);
          useFractal.getState().set({ shown: { key, picture } });
          useFractal.getState().remember({ seed, fractal, width, height, thumb: thumbnail(canvas) });
          setTask({ kind: 'idle' });
        },
        () => setTask({ kind: 'error', message: 'Could not draw the picture. Try again.' }),
      );
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      jobRef.current?.cancel();
      jobRef.current = null;
      setTask({ kind: 'idle' });
    };
  }, [key, seed, fractal, width, height, attempt]);

  const shrink = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
  const [zoomRef, zoom] = useZoom({
    size: { width: Math.max(1, Math.round(width * shrink)), height: Math.max(1, Math.round(height * shrink)) },
    picture: key,
    maxFit: 1,
  });
  const dpr = window.devicePixelRatio || 1;
  // Zoomed in past the preview's own pixels: draw the picture at its real size.
  const sharp = fresh && !busy && !zoom.isFit && shrink < 1 && zoom.scale * dpr > 1.02;
  useEffect(() => {
    if (!sharp) return;
    let job: FractalJob | null = null;
    const show = (picture: FractalPicture) => canvasRef.current && drawPicture(canvasRef.current, picture);
    const timer = setTimeout(() => {
      if (full?.key === key) {
        show(full.picture);
        return;
      }
      job = startFractal({ seed, fractal, width, height, aspect: width / height });
      job.done.then(
        (picture) => {
          if (!picture) return;
          full = { key, picture };
          show(picture);
        },
        () => {
          // The preview stays.
        },
      );
    }, SHARP_DELAY_MS);
    return () => {
      clearTimeout(timer);
      job?.cancel();
    };
  }, [sharp, key, seed, fractal, width, height]);

  const cancel = () => {
    jobRef.current?.cancel();
    setTask({ kind: 'cancelled' });
  };

  /** The picture at its full size, or null when cancelled. */
  const renderFull = async (): Promise<HTMLCanvasElement | null> => {
    if (full?.key !== key) {
      setTask({ kind: 'full', progress: 0 });
      const job = startFractal(
        { seed, fractal, width, height, aspect: width / height },
        { progress: (progress) => setTask({ kind: 'full', progress }) },
      );
      jobRef.current = job;
      const picture = await job.done;
      if (!picture) return null;
      full = { key, picture };
    }
    const canvas = document.createElement('canvas');
    drawPicture(canvas, full.picture);
    drawOverlay(canvas);
    return canvas;
  };

  const toBlob = (canvas: HTMLCanvasElement, type: ExportFormat) =>
    new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Export failed'))),
        `image/${type}`,
        type === 'png' ? undefined : quality / 100,
      ),
    );

  const deliver = async (hand: (canvas: HTMLCanvasElement) => Promise<void>) => {
    try {
      const canvas = await renderFull();
      if (!canvas) return;
      await hand(canvas);
      setTask({ kind: 'idle' });
    } catch {
      setTask({ kind: 'error', message: 'Could not prepare the picture. Try again.' });
    }
  };

  const name = `fractal-${fractal}-${seed}`;
  const onExport = () =>
    deliver(async (canvas) => downloadBlob(await toBlob(canvas, format), `pixelgitch-${name}-${width}x${height}.${FORMAT_EXT[format]}`));
  const openIn = (mode: AppMode) =>
    deliver(async (canvas) => {
      sendTo(await openImage(await toBlob(canvas, 'png'), `${name}.png`), mode);
      // The picture is part of the background now; it must not be laid on top twice.
      useUi.getState().set({ overlay: false });
    });

  const info = fresh && shown ? shown.picture : null;

  return (
    <main className="background-studio" data-testid="fractal-studio">
      <aside className="panel bg-panel">
        <BackgroundTabs />
        <section className="panel-section">
          <button
            type="button"
            className="btn btn-accent fractal-generate"
            data-testid="fractal-generate"
            disabled={task.kind === 'full'}
            onClick={generate}
          >
            {t('Create background')}
          </button>
          <p className="hint">{t('Every press makes a new picture.')}</p>
          {busy ? (
            <div className="fractal-progress">
              <progress max={1} value={task.progress} aria-label={t('Drawing…')} />
              <button type="button" className="btn btn-small fractal-cancel" onClick={cancel}>
                {t('Cancel')}
              </button>
            </div>
          ) : null}
          <p className={`bg-status fractal-status${busy ? ' is-busy' : ''}`} aria-live="polite">
            {busy
              ? `${t(task.kind === 'full' ? 'Preparing the file…' : 'Drawing…')} ${Math.round(task.progress * 100)}%`
              : task.kind === 'error'
                ? t(task.message)
                : task.kind === 'cancelled'
                  ? t('Stopped')
                  : ''}
          </p>
          {!busy && !fresh && (
            <button type="button" className="btn btn-small fractal-again" onClick={() => setAttempt((n) => n + 1)}>
              {t('Draw again')}
            </button>
          )}
          <button type="button" className="btn fractal-export" disabled={busy || !fresh} onClick={() => void onExport()}>
            {t('Download')}
          </button>
          <div className="fractal-next">
            <button
              type="button"
              className="btn btn-small fractal-to-editor"
              disabled={busy || !fresh}
              onClick={() => void openIn('editor')}
            >
              {t('Add effects')}
            </button>
            <button type="button" className="btn btn-small fractal-to-gif" disabled={busy || !fresh} onClick={() => void openIn('gif')}>
              {t('Make a GIF')}
            </button>
          </div>
          <details className="advanced fractal-advanced">
            <summary>{t('Advanced')}</summary>
            <label className="bg-field">
              <span>{t('Picture size')}</span>
              <select
                className="fractal-resolution"
                aria-label={t('Picture size')}
                value={`${width}x${height}`}
                disabled={task.kind === 'full'}
                onChange={(e) => {
                  const [w, h] = e.target.value.split('x').map(Number);
                  set({ width: w, height: h });
                }}
              >
                {BACKGROUND_RESOLUTIONS.map((r) => (
                  <option key={r.label} value={`${r.width}x${r.height}`}>
                    {t(r.label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="bg-field">
              <span>{t('File type')}</span>
              <select
                aria-label={t('File type')}
                className="fractal-format"
                value={format}
                onChange={(e) => set({ format: e.target.value as ExportFormat })}
              >
                <option value="png">PNG</option>
                <option value="jpeg">JPG</option>
                <option value="webp">WebP</option>
              </select>
            </label>
            {format !== 'png' && (
              <label className="bg-field">
                <span>
                  {t('Quality')} {quality}
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={quality}
                  aria-label={t('Quality')}
                  onChange={(e) => set({ quality: Number(e.target.value) })}
                />
              </label>
            )}
            <label className="bg-field">
              <span>{t('What to draw')}</span>
              <select
                className="fractal-kind"
                aria-label={t('What to draw')}
                disabled={task.kind === 'full'}
                value={fractal}
                onChange={(e) => set({ fractal: e.target.value as FractalChoice })}
              >
                <option value="hybrid">{t('Something new every time')}</option>
                {FRACTALS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {t(f.label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="seed bg-seed">
              <span>{t('Picture number')}</span>
              <input
                type="number"
                className="bg-seed-input fractal-seed"
                min={0}
                max={FRACTAL_SEED_MAX}
                step={1}
                value={seed}
                disabled={task.kind === 'full'}
                aria-label={t('Picture number')}
                onChange={(e) => set({ seed: Number(e.target.value) })}
              />
            </label>
            <p className="hint">{t('The same number always gives the same picture.')}</p>
            {info && info.kind !== 'single' && (
              <div className="fractal-recipe" data-testid="fractal-recipe">
                <h3>{t('Mixed from')}</h3>
                <ul>
                  {info.recipe.map((id) => (
                    <li key={id}>{t(fractalDef(id).label)}</li>
                  ))}
                </ul>
              </div>
            )}
            {info && OWN_VERSION.includes(info.recipe[0]) && info.kind === 'single' && (
              <p className="hint fractal-about">{t('This name has no well-known picture, so here is our own version.')}</p>
            )}
          </details>
        </section>

        <OverlayControl />

        {history.length > 0 && (
          <section className="panel-section" aria-label={t('Past pictures')}>
            <div className="section-head">
              <h2>{t('Past pictures')}</h2>
              <button
                type="button"
                className="btn btn-small fractal-history-clear"
                aria-label={`${t('Clear')}: ${t('Past pictures')}`}
                onClick={clearHistory}
              >
                {t('Clear')}
              </button>
            </div>
            <div className="fractal-history">
              {history.map((e) => {
                const title = `${t('Show again')}: ${t(label(e.fractal))}, ${e.width}×${e.height}`;
                return (
                  <button
                    key={`${e.fractal}-${e.seed}-${e.width}x${e.height}`}
                    type="button"
                    className="fractal-history-item"
                    data-seed={e.seed}
                    title={title}
                    aria-label={title}
                    disabled={task.kind === 'full'}
                    onClick={() => set({ seed: e.seed, fractal: e.fractal, width: e.width, height: e.height })}
                  >
                    {e.thumb ? <img src={e.thumb} alt="" /> : e.seed}
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </aside>
      <div ref={zoomRef} className={`bg-stage fractal-stage ${zoom.className}`}>
        <div className={`zoom-frame${zoom.scale * shrink * dpr >= 2 ? ' is-magnified' : ''}`} style={zoom.frame}>
          <canvas
            ref={canvasRef}
            className={`bg-canvas${fresh ? '' : ' is-stale'}`}
            data-testid="fractal-canvas"
            aria-label={t('Your background')}
          />
          <OverlayLayer width={width} height={height} />
        </div>
      </div>
    </main>
  );
}
