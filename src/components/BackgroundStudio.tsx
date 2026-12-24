import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackgroundParams, BackgroundStyle } from '../engine/background';
import { BACKGROUND_STYLES, generateBackground } from '../engine/background';
import { downloadBlob, FORMAT_EXT } from '../engine/export';
import { createBackgroundQueue, drawRenderOutput, renderBackgroundTask } from '../engine/renderClient';
import { useLang, useT, type Lang } from '../i18n';
import { BACKGROUND_PRESETS, BACKGROUND_RESOLUTIONS, BACKGROUND_STYLE_KEYS, useBackground } from '../store/backgrounds';
import type { ExportFormat } from '../store/ui';
import { BackgroundTabs } from './BackgroundTabs';
import { drawOverlay, OverlayControl, OverlayLayer } from './PictureOverlay';
import { Slider } from './Slider';
import { useZoom } from './useZoom';

const PREVIEW_MAX_SIDE = 1000;
const HISTORY_DEBOUNCE_MS = 450;
/** The full-size pass of a zoomed preview waits until things settle. */
const SHARP_DELAY_MS = 300;
const THUMB_W = 80;
const THUMB_H = 48;

function formatHistoryTime(ts: number, lang: Lang): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toLocaleTimeString(lang === 'ru' ? 'ru-RU' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function BackgroundThumbnail({ params }: { params: BackgroundParams }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const img = generateBackground(THUMB_W, THUMB_H, params);
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    canvas.getContext('2d')?.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, THUMB_W, THUMB_H), 0, 0);
  }, [params]);

  return <canvas ref={canvasRef} className="bg-history-thumb" aria-hidden="true" />;
}

export function BackgroundStudio() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const params = useBackground((s) => s.params);
  const width = useBackground((s) => s.width);
  const height = useBackground((s) => s.height);
  const format = useBackground((s) => s.format);
  const quality = useBackground((s) => s.quality);
  const exporting = useBackground((s) => s.exporting);
  const history = useBackground((s) => s.history);
  const {
    setParams,
    setSize,
    setFormat,
    setQuality,
    setExporting,
    applyPreset,
    randomizeBackground,
    restoreHistory,
    deleteHistory,
    clearHistory,
  } = useBackground.getState();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const queueRef = useRef<ReturnType<typeof createBackgroundQueue> | null>(null);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHistoryRef = useRef<{ params: BackgroundParams; width: number; height: number } | null>(null);
  const [rendering, setRendering] = useState(true);
  const [rendererKind, setRendererKind] = useState<string>('');

  const preview = useMemo(() => {
    const k = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
    return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
  }, [width, height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setRendering(true);
    if (!queueRef.current) queueRef.current = createBackgroundQueue();
    void queueRef.current
      .submit({ width: preview.w, height: preview.h, params })
      .then((out) => {
        if (!out) return;
        if (cancelled) {
          out.bitmap?.close?.();
          return;
        }
        const el = canvasRef.current;
        if (!el) {
          out.bitmap?.close?.();
          return;
        }
        drawRenderOutput(el, out);
        el.dataset.renders = String(Number(el.dataset.renders ?? 0) + 1);
        el.dataset.renderer = out.renderer;
        setRendererKind(out.renderer);
        setRendering(false);
      })
      .catch(() => setRendering(false));
    return () => {
      cancelled = true;
    };
  }, [preview.w, preview.h, params]);

  const [zoomRef, zoom] = useZoom({ size: { width: preview.w, height: preview.h }, picture: `${width}x${height}`, maxFit: 1 });
  const dpr = window.devicePixelRatio || 1;
  // Zoomed in past the preview's own pixels: draw the background at its real size.
  const sharp = !rendering && !zoom.isFit && preview.w < width && zoom.scale * dpr > 1.02;
  useEffect(() => {
    if (!sharp) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void queueRef.current?.submit({ width, height, params }).then((out) => {
        if (!out) return;
        if (cancelled || !canvasRef.current) out.bitmap?.close?.();
        else drawRenderOutput(canvasRef.current, out);
      });
    }, SHARP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sharp, width, height, params]);

  // Debounced history capture: slider drags collapse into one entry; presets
  // and randomize are also recorded immediately in the store (deduplicated).
  useEffect(() => {
    pendingHistoryRef.current = { params: { ...params }, width, height };
    if (historyTimerRef.current !== null) clearTimeout(historyTimerRef.current);
    historyTimerRef.current = setTimeout(() => {
      historyTimerRef.current = null;
      const pending = pendingHistoryRef.current;
      pendingHistoryRef.current = null;
      if (pending) useBackground.getState().recordHistory(pending.params, pending.width, pending.height);
    }, HISTORY_DEBOUNCE_MS);
  }, [params, width, height]);

  // Flush the latest pending entry when leaving the studio instead of losing it.
  useEffect(
    () => () => {
      if (historyTimerRef.current !== null) {
        clearTimeout(historyTimerRef.current);
        historyTimerRef.current = null;
        const pending = pendingHistoryRef.current;
        pendingHistoryRef.current = null;
        if (pending) useBackground.getState().recordHistory(pending.params, pending.width, pending.height);
      }
    },
    [],
  );

  const onClearHistory = () => {
    if (historyTimerRef.current !== null) {
      clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    pendingHistoryRef.current = null;
    clearHistory();
  };

  const onExport = async () => {
    if (exporting) return;
    setExporting(true);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const out = await renderBackgroundTask(width, height, params);
      const canvas = document.createElement('canvas');
      drawRenderOutput(canvas, out, { fill: format === 'jpeg' ? '#000' : undefined });
      drawOverlay(canvas);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Export failed'))),
          `image/${format}`,
          format === 'png' ? undefined : quality / 100,
        );
      });
      downloadBlob(blob, `pixelgitch-background-${width}x${height}.${FORMAT_EXT[format]}`);
    } catch {
      alert(t('Background export failed'));
    } finally {
      setExporting(false);
    }
  };

  const resolutionValue = `${width}x${height}`;
  const resolutionKnown = BACKGROUND_RESOLUTIONS.some((r) => r.width === width && r.height === height);

  return (
    <main className="background-studio" data-testid="background-studio">
      <aside className="panel bg-panel">
        <BackgroundTabs />
        <section className="panel-section">
          <h2>{t('Background generator')}</h2>
          <p className="hint">{t('Generate abstract Pixel Hybrid backgrounds without a source image.')}</p>
        </section>
        <OverlayControl />

        <section className="panel-section">
          <h2>{t('Background presets')}</h2>
          <div className="presets hybrid-presets">
            {BACKGROUND_PRESETS.map((p) => (
              <button key={p.name} type="button" className="preset-btn bg-preset" onClick={() => applyPreset(p.name)}>
                {t(p.name)}
              </button>
            ))}
          </div>
        </section>

        <section className="panel-section">
          <h2>{t('Style')}</h2>
          <select
            className="bg-style"
            aria-label={t('Style')}
            value={params.style}
            onChange={(e) => setParams({ style: e.target.value as BackgroundStyle })}
          >
            {BACKGROUND_STYLES.map((style) => (
              <option key={style} value={style}>
                {t(BACKGROUND_STYLE_KEYS[style])}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-accent bg-randomize"
            data-testid="bg-randomize"
            onClick={() => randomizeBackground()}
            aria-label={t('Randomize background')}
            title={t('Pick a new composition, style, seed, density, color shift, grain and tiling')}
          >
            {t(lang === 'ru' ? 'Randomize background' : 'Randomize')}
          </button>
          <Slider
            label={t('Density')}
            value={params.density}
            min={0}
            max={100}
            defaultValue={58}
            onReset={() => setParams({ density: 58 })}
            resetLabel={t('Reset parameter')}
            onChange={(v) => setParams({ density: v })}
          />
          <Slider
            label={t('Color shift')}
            value={params.hue}
            min={0}
            max={100}
            defaultValue={52}
            onReset={() => setParams({ hue: 52 })}
            resetLabel={t('Reset parameter')}
            onChange={(v) => setParams({ hue: v })}
          />
          <Slider
            label={t('Grain')}
            value={params.grain}
            min={0}
            max={100}
            defaultValue={26}
            onReset={() => setParams({ grain: 26 })}
            resetLabel={t('Reset parameter')}
            onChange={(v) => setParams({ grain: v })}
          />
          <label className="check bg-seamless">
            <input type="checkbox" checked={params.seamless} onChange={(e) => setParams({ seamless: e.target.checked })} />
            {t('Seamless tiles')}
          </label>
          <label className="seed bg-seed">
            <span>{t('Background seed')}</span>
            <input
              type="number"
              className="bg-seed-input"
              min={0}
              max={2147483647}
              step={1}
              value={params.seed}
              aria-label={t('Background seed')}
              onChange={(e) => setParams({ seed: Number(e.target.value) })}
            />
          </label>
          <p className="hint">
            {t(
              'Backgrounds are computed from the seed, no source image needed: another seed gives another composition. Seamless tiles use periodic fields, so the edges match.',
            )}
          </p>
        </section>

        <section className="panel-section">
          <h2>{t('Export background')}</h2>
          <div className="bg-export-row">
            <label className="bg-field">
              <span>{t('Resolution')}</span>
              <select
                className="bg-resolution"
                aria-label={t('Resolution')}
                value={resolutionKnown ? resolutionValue : ''}
                onChange={(e) => {
                  const res = BACKGROUND_RESOLUTIONS.find((r) => `${r.width}x${r.height}` === e.target.value);
                  if (res) setSize(res.width, res.height);
                }}
              >
                {!resolutionKnown && <option value="">{`${width}×${height}`}</option>}
                {BACKGROUND_RESOLUTIONS.map((r) => (
                  <option key={r.label} value={`${r.width}x${r.height}`}>
                    {t(r.label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="bg-field">
              <span>{t('Format')}</span>
              <select
                className="bg-format"
                aria-label={t('Export format')}
                value={format}
                onChange={(e) => setFormat(e.target.value as ExportFormat)}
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
                  aria-label={t('Export quality')}
                  onChange={(e) => setQuality(Number(e.target.value))}
                />
              </label>
            )}
            <button type="button" className="btn btn-accent bg-export" onClick={onExport} disabled={exporting}>
              {t(exporting ? 'Exporting…' : 'Export background')}
            </button>
            <span className={`bg-status${rendering ? ' is-busy' : ''}`} aria-live="polite">
              {rendering ? t('Generating…') : rendererKind === 'worker' ? t('Worker + OffscreenCanvas') : t('Sync fallback')}
            </span>
          </div>
        </section>

        <section className="panel-section bg-history" aria-label={t('Background history')}>
          <div className="section-head">
            <h2>{t('Background history')}</h2>
            <button
              type="button"
              className="btn btn-small bg-history-clear"
              onClick={onClearHistory}
              disabled={history.length === 0}
              aria-label={t('Clear background history')}
              title={t('Clear background history')}
            >
              {t('Clear')}
            </button>
          </div>
          {history.length === 0 ? (
            <p className="hint">{t('No background history yet')}</p>
          ) : (
            <ul className="bg-history-list">
              {history.map((entry, index) => {
                const number = history.length - index;
                const styleName = t(BACKGROUND_STYLE_KEYS[entry.params.style]);
                const time = formatHistoryTime(entry.createdAt, lang);
                const restoreLabel = `${t('Restore background')} #${number}: ${styleName}, ${t('Background seed')} ${entry.params.seed}, ${entry.width}×${entry.height}${time ? `, ${time}` : ''}`;
                return (
                  <li
                    key={entry.id}
                    className="bg-history-item"
                    data-history-id={entry.id}
                    data-seed={entry.params.seed}
                    data-style={entry.params.style}
                  >
                    <button
                      type="button"
                      className="bg-history-restore"
                      onClick={() => restoreHistory(entry.id)}
                      aria-label={restoreLabel}
                      title={restoreLabel}
                    >
                      <BackgroundThumbnail params={entry.params} />
                      <span className="bg-history-meta">
                        <span className="bg-history-title">
                          #{number} · {styleName}
                        </span>
                        <span className="bg-history-sub">
                          {t('Seed')} {entry.params.seed} · {entry.width}×{entry.height}
                        </span>
                        {time && <span className="bg-history-sub">{time}</span>}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="bg-history-delete"
                      onClick={() => deleteHistory(entry.id)}
                      aria-label={`${t('Delete background history entry')} #${number}`}
                      title={t('Delete background history entry')}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>

      <div ref={zoomRef} className={`bg-stage ${zoom.className}`}>
        <div className={`zoom-frame${(zoom.scale * dpr * preview.w) / width >= 2 ? ' is-magnified' : ''}`} style={zoom.frame}>
          <canvas ref={canvasRef} className="bg-canvas" data-testid="background-canvas" aria-label={t('Background generator')} />
          <OverlayLayer width={width} height={height} />
        </div>
      </div>
    </main>
  );
}
