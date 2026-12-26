import { useEffect, useMemo, useRef, useState } from 'react';
import { createPipelineQueue, drawRenderOutput } from '../engine/renderClient';
import { SharpRenderer, sharpSide } from '../engine/sharp';
import { PREVIEW_MAX_SIDE, readPixels } from '../engine/source';
import type { Img } from '../effects/types';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import type { Settings } from '../store/settings';
import { useUi, type SourceImage } from '../store/ui';
import { useLoadFile } from './useLoadFile';
import { useZoom } from './useZoom';
import { Button } from './Button';
import { Range } from './Range';
import { SplitDivider } from './SplitDivider';
import { Toggle } from './Toggle';

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 16;
/** The sharp pass waits until the settings stop changing. */
const SHARP_DELAY_MS = 300;

export function Preview() {
  const t = useT();
  const source = useUi((s) => s.source);
  const view = useUi((s) => s.view);
  const compare = useUi((s) => s.compare);
  const split = useUi((s) => s.split);
  const holdOriginal = useUi((s) => s.holdOriginal);
  const setUi = useUi((s) => s.set);
  const settings = useEditor((s) => s.settings);
  const loadFile = useLoadFile();

  const beforeRef = useRef<HTMLCanvasElement>(null);
  const afterRef = useRef<HTMLCanvasElement>(null);
  const queueRef = useRef<ReturnType<typeof createPipelineQueue> | null>(null);
  const sharpRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SharpRenderer | null>(null);
  const pixelsRef = useRef<{ image: HTMLImageElement; side: number; img: Img } | null>(null);
  const [sharpKey, setSharpKey] = useState<{ source: SourceImage | null; settings: Settings; side: number | null } | null>(null);

  // Downscaled working copy of the original; recomputed only when a new image is loaded.
  const preview = useMemo(() => (source ? readPixels(source.image, PREVIEW_MAX_SIDE, source.colorSpace) : null), [source]);

  useEffect(() => {
    const c = beforeRef.current;
    if (!c || !preview) return;
    c.width = preview.width;
    c.height = preview.height;
    c.getContext('2d', { colorSpace: preview.colorSpace })!.putImageData(preview, 0, 0);
  }, [preview]);

  // Re-render from the untouched preview copy on every settings change. Rendering
  // runs in the worker (the latest-wins queue drops waiting frames) with a
  // synchronous fallback when workers are unavailable.
  const previewRef = useRef(preview);
  useEffect(() => {
    previewRef.current = preview;
    if (!preview) return;
    if (!queueRef.current) queueRef.current = createPipelineQueue();
    void queueRef.current
      .submit({ src: preview, settings })
      .then((out) => {
        if (!out) return;
        const canvas = afterRef.current;
        // While a slider moves, slightly older settings are shown rather than nothing.
        if (!canvas || previewRef.current !== preview) {
          out.bitmap?.close?.();
          return;
        }
        drawRenderOutput(canvas, out);
        canvas.dataset.renders = String(Number(canvas.dataset.renders ?? 0) + 1);
        canvas.dataset.renderer = out.renderer;
      })
      .catch(() => {
        // The client itself falls back to synchronous rendering; a rejection
        // here would mean the fallback also failed, so leave the last frame.
      });
  }, [preview, settings]);

  const [zoomRef, zoom] = useZoom({
    size: preview,
    picture: source,
    maxFit: 4,
    min: () => ZOOM_MIN,
    max: () => ZOOM_MAX,
    state: [view, (next) => setUi({ view: next })],
  });
  const { scale } = zoom;
  const percent = source && preview ? Math.round(((scale * preview.width) / source.width) * 100) : 100;

  // Second pass at the size the screen really shows, once things settle.
  const dpr = window.devicePixelRatio || 1;
  const longSide = preview ? Math.max(preview.width, preview.height) : 0;
  const side = source && preview ? sharpSide(longSide * scale * dpr, longSide, source.width, source.height) : null;
  const wanted = useMemo(() => ({ source, settings, side }), [source, settings, side]);
  useEffect(() => {
    const { source: src, settings: now, side: size } = wanted;
    if (!src || !size) {
      pixelsRef.current = null;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (pixelsRef.current?.image !== src.image || pixelsRef.current.side !== size) {
        pixelsRef.current = { image: src.image, side: size, img: readPixels(src.image, size, src.colorSpace) };
      }
      rendererRef.current ??= new SharpRenderer();
      const out = await rendererRef.current.render(pixelsRef.current.img, now);
      const canvas = sharpRef.current;
      if (cancelled || !out || !canvas) {
        out?.bitmap?.close();
        return;
      }
      drawRenderOutput(canvas, out);
      canvas.dataset.renders = String(Number(canvas.dataset.renders ?? 0) + 1);
      setSharpKey(wanted);
    }, SHARP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      rendererRef.current?.cancel();
    };
  }, [wanted]);
  useEffect(() => () => rendererRef.current?.close(), []);
  const sharp = side !== null && sharpKey === wanted;
  // While zooming, the last sharp picture stays until the next one is ready.
  const sharpShown = side !== null && sharpKey?.source === source && sharpKey.settings === settings;
  // Twice the real pixels or more: hard squares, as before. Below that, smooth.
  const magnified = !!source && !!preview && (scale * preview.width * dpr) / source.width >= 2;

  const showOriginal = holdOriginal;
  const clip = compare && !showOriginal ? `inset(0 0 0 ${split}%)` : undefined;

  return (
    <main className="center">
      <div className="toolbar">
        <div className="toolbar-group">
          <Button small onClick={() => zoom.zoomTo(scale / 1.25)} disabled={!source} aria-label={t('Zoom out')}>
            −
          </Button>
          <span className="zoom-value" data-testid="zoom-value">
            {percent}%
          </span>
          <Button small onClick={() => zoom.zoomTo(scale * 1.25)} disabled={!source} aria-label={t('Zoom in')}>
            +
          </Button>
          <Button small active={!!source && zoom.isFit} onClick={zoom.reset} disabled={!source}>
            {t('Fit')}
          </Button>
        </div>
        <div className="toolbar-group">
          <Toggle checked={compare} disabled={!source} onChange={(e) => setUi({ compare: e.target.checked })}>
            {t('Before / After')}
          </Toggle>
          {compare && (
            <Range
              className="split"
              min={0}
              max={100}
              value={split}
              aria-label={t('Split position')}
              onChange={(v) => setUi({ split: v })}
            />
          )}
          <Button
            small
            active={holdOriginal}
            disabled={!source}
            onPointerDown={() => setUi({ holdOriginal: true })}
            onPointerUp={() => setUi({ holdOriginal: false })}
            onPointerLeave={() => setUi({ holdOriginal: false })}
            onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && setUi({ holdOriginal: true })}
            onKeyUp={() => setUi({ holdOriginal: false })}
            onBlur={() => holdOriginal && setUi({ holdOriginal: false })}
            title={t('Hold to see the original')}
          >
            {t('Hold: original')}
          </Button>
        </div>
      </div>
      <div
        ref={zoomRef}
        className={`viewport ${zoom.className}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void loadFile(e.dataTransfer.files);
        }}
      >
        {preview ? (
          <div className={`stage zoom-frame${magnified ? ' is-magnified' : ''}`} style={zoom.frame}>
            <canvas ref={beforeRef} className="layer" data-testid="before-canvas" />
            <img src={source!.image.src} alt="" className="layer" data-testid="before-image" draggable={false} />
            <canvas
              key={`fast-${preview.colorSpace}`}
              ref={afterRef}
              className="layer"
              data-testid="after-canvas"
              style={{ clipPath: clip, visibility: showOriginal || (sharpShown && source!.alpha) ? 'hidden' : 'visible' }}
            />
            <canvas
              key={`sharp-${preview.colorSpace}`}
              ref={sharpRef}
              className="layer"
              data-testid="sharp-canvas"
              data-ready={sharp}
              style={{ clipPath: clip, visibility: sharpShown && !showOriginal ? 'visible' : 'hidden' }}
            />
            {compare && !showOriginal && (
              <>
                <SplitDivider split={split} onSplit={(v) => setUi({ split: v })} />
                <span className="tag tag-left">{t('Before')}</span>
                <span className="tag tag-right">{t('After')}</span>
              </>
            )}
            {showOriginal && <span className="tag tag-left">{t('Original')}</span>}
          </div>
        ) : (
          <div className="empty">
            <p className="empty-title">{t('No image yet')}</p>
            <p>{t('Drop a picture here, or use “Drop image here” on the left.')}</p>
          </div>
        )}
      </div>
    </main>
  );
}
