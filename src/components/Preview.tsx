import { useEffect, useMemo, useRef, useState } from 'react';
import { createPipelineQueue, drawRenderOutput } from '../engine/renderClient';
import { SharpRenderer, sharpSide } from '../engine/sharp';
import { PREVIEW_MAX_SIDE, readPixels } from '../engine/source';
import type { Img } from '../effects/types';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { useLoadFile } from './useLoadFile';

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 16;
/** The sharp pass waits until the settings stop changing. */
const SHARP_DELAY_MS = 300;

export function Preview() {
  const t = useT();
  const source = useUi((s) => s.source);
  const zoom = useUi((s) => s.zoom);
  const compare = useUi((s) => s.compare);
  const split = useUi((s) => s.split);
  const holdOriginal = useUi((s) => s.holdOriginal);
  const setUi = useUi((s) => s.set);
  const settings = useEditor((s) => s.settings);
  const loadFile = useLoadFile();

  const viewportRef = useRef<HTMLDivElement>(null);
  const beforeRef = useRef<HTMLCanvasElement>(null);
  const afterRef = useRef<HTMLCanvasElement>(null);
  const queueRef = useRef<ReturnType<typeof createPipelineQueue> | null>(null);
  const sharpRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SharpRenderer | null>(null);
  const pixelsRef = useRef<{ image: HTMLImageElement; side: number; img: Img } | null>(null);
  const [sharpKey, setSharpKey] = useState<object | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });

  // Downscaled working copy of the original; recomputed only when a new image is loaded.
  const preview = useMemo(() => (source ? readPixels(source.image, PREVIEW_MAX_SIDE, source.colorSpace) : null), [source]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = beforeRef.current;
    if (!c || !preview) return;
    c.width = preview.width;
    c.height = preview.height;
    c.getContext('2d', { colorSpace: preview.colorSpace })!.putImageData(preview, 0, 0);
  }, [preview]);

  // Re-render from the untouched preview copy on every settings change, at most
  // once per frame. Rendering runs in the worker (latest-wins queue drops stale
  // frames) with a synchronous fallback when workers are unavailable.
  useEffect(() => {
    const c = afterRef.current;
    if (!c || !preview) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (!queueRef.current) queueRef.current = createPipelineQueue();
      void queueRef.current
        .submit({ src: preview, settings })
        .then((out) => {
          if (cancelled || !out) return;
          const canvas = afterRef.current;
          if (!canvas) {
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
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [preview, settings]);

  const pad = 48;
  const fit = preview ? Math.min((view.w - pad) / preview.width, (view.h - pad) / preview.height, 4) : 1;
  const scale = Math.max(ZOOM_MIN, zoom ?? fit);
  const percent = source && preview ? Math.round(((scale * preview.width) / source.width) * 100) : 100;
  const zoomBy = (k: number) => setUi({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale * k)) });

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
  // Twice the real pixels or more: hard squares, as before. Below that, smooth.
  const magnified = !!source && !!preview && (scale * preview.width * dpr) / source.width >= 2;

  const showOriginal = holdOriginal;
  const clip = compare && !showOriginal ? `inset(0 0 0 ${split}%)` : undefined;

  return (
    <main className="center">
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn btn-small" onClick={() => zoomBy(1 / 1.25)} disabled={!source} aria-label={t('Zoom out')}>
            −
          </button>
          <span className="zoom-value" data-testid="zoom-value">
            {percent}%
          </span>
          <button className="btn btn-small" onClick={() => zoomBy(1.25)} disabled={!source} aria-label={t('Zoom in')}>
            +
          </button>
          <button className={`btn btn-small${zoom === null ? ' is-active' : ''}`} onClick={() => setUi({ zoom: null })} disabled={!source}>
            {t('Fit')}
          </button>
        </div>
        <div className="toolbar-group">
          <label className="check">
            <input type="checkbox" checked={compare} disabled={!source} onChange={(e) => setUi({ compare: e.target.checked })} />
            {t('Before / After')}
          </label>
          {compare && (
            <input
              type="range"
              className="split"
              min={0}
              max={100}
              value={split}
              aria-label={t('Split position')}
              onChange={(e) => setUi({ split: Number(e.target.value) })}
            />
          )}
          <button
            className={`btn btn-small${holdOriginal ? ' is-active' : ''}`}
            disabled={!source}
            onPointerDown={() => setUi({ holdOriginal: true })}
            onPointerUp={() => setUi({ holdOriginal: false })}
            onPointerLeave={() => setUi({ holdOriginal: false })}
            title={t('Hold to see the original')}
          >
            {t('Hold: original')}
          </button>
        </div>
      </div>
      <div
        ref={viewportRef}
        className="viewport"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          loadFile(e.dataTransfer.files[0]);
        }}
      >
        {preview ? (
          <div
            className={`stage${magnified ? ' is-magnified' : ''}`}
            style={{ width: preview.width * scale, height: preview.height * scale }}
          >
            <canvas ref={beforeRef} className="layer" data-testid="before-canvas" />
            <img src={source!.image.src} alt="" className="layer" data-testid="before-image" draggable={false} />
            <canvas
              key={`fast-${preview.colorSpace}`}
              ref={afterRef}
              className="layer"
              data-testid="after-canvas"
              style={{ clipPath: clip, visibility: showOriginal || (sharp && source!.alpha) ? 'hidden' : 'visible' }}
            />
            <canvas
              key={`sharp-${preview.colorSpace}`}
              ref={sharpRef}
              className="layer"
              data-testid="sharp-canvas"
              data-ready={sharp}
              style={{ clipPath: clip, visibility: sharp && !showOriginal ? 'visible' : 'hidden' }}
            />
            {compare && !showOriginal && (
              <>
                <div className="divider" style={{ left: `${split}%` }} />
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
