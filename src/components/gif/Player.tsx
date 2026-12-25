import { useEffect, useRef, useState } from 'react';
import type { PreviewState } from '../../gif/preview';
import type { GifSource } from '../../gif/source';
import { useT } from '../../i18n';
import { GIF_LIMITS, trimRange, useGif } from '../../store/gif';
import { useUi } from '../../store/ui';
import { NumberInput } from '../NumberInput';
import { useLoadFile } from '../useLoadFile';
import { useZoom } from '../useZoom';
import { errorText, stillReason } from './texts';
import { Timeline } from './Timeline';
import type { FrameOf } from './useGifPreview';
import type { Reading } from './useGifSource';

export function Player({
  source,
  reading,
  preview,
  frameOf,
  count,
  at,
}: {
  source: GifSource | null;
  reading: Reading;
  preview: PreviewState;
  frameOf: FrameOf;
  count: number;
  at: { current: number | null };
}) {
  const t = useT();
  const settings = useGif((s) => s.settings);
  const { fps } = settings;
  const set = useGif((s) => s.set);
  const layers = useGif((s) => s.layers);
  // It never starts by itself: only a press on Play sets it going.
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [first, end] = trimRange(settings);
  const index = Math.min(end - 1, Math.max(first, position));
  const loadFile = useLoadFile();
  const picture = useUi((s) => s.source);
  const [played, setPlayed] = useState(picture);
  if (played !== picture) {
    setPlayed(picture);
    setPlaying(false);
    setPosition(0);
  }
  const reason = reading === 'reading' ? null : stillReason(preview, layers);
  if (playing && (reason || preview.error !== null)) setPlaying(false);
  const running = playing && preview.cutMoves === true;

  useEffect(() => {
    at.current = playing ? null : index;
  }, [at, playing, index]);

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let part = 0;
    let id = requestAnimationFrame(function tick(now) {
      part += (Math.max(0, now - last) * fps) / 1000;
      last = now;
      const steps = Math.floor(part);
      part -= steps;
      if (steps) setPosition((p) => first + ((Math.min(end - 1, Math.max(first, p)) - first + steps) % (end - first)));
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [running, fps, first, end]);

  const { version } = preview;
  const drawn = useRef<ImageData | null>(null);
  useEffect(() => {
    const c = canvasRef.current;
    const frame = frameOf(index, !playing);
    if (!c || !frame) return;
    c.dataset.frame = String(index);
    if (drawn.current === frame) return;
    drawn.current = frame;
    if (c.width !== frame.width || c.height !== frame.height) {
      c.width = frame.width;
      c.height = frame.height;
    }
    c.getContext('2d')!.putImageData(frame, 0, 0);
  }, [frameOf, index, playing, version]);

  const seek = (i: number) => {
    setPlaying(false);
    setPosition(i);
  };
  const step = (by: number) => seek(first + ((index - first + by + end - first) % (end - first)));
  const hasFrames = !!source;
  // Tiny pictures are pixel art: they keep hard edges when enlarged.
  const pixelArt = !!picture && Math.max(picture.width, picture.height) <= 256;
  const [zoomRef, zoom] = useZoom({ size: source, picture });
  const magnified = !zoom.isFit && zoom.scale * (window.devicePixelRatio || 1) >= 2;

  return (
    <div className="gif-stage">
      <div
        ref={zoomRef}
        className={`gif-view ${zoom.className}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void loadFile(e.dataTransfer.files);
        }}
      >
        {hasFrames ? (
          <div className={`zoom-frame${pixelArt || magnified ? ' is-magnified' : ''}`} style={zoom.frame}>
            <canvas ref={canvasRef} className="gif-canvas" data-testid="gif-canvas" aria-label={t('GIF preview')} />
          </div>
        ) : (
          <div className="empty">
            <p className="empty-title">{t('No image yet')}</p>
            <p>{t('Load a PNG and pick effects to see the animation.')}</p>
          </div>
        )}
      </div>
      <div className="gif-controls">
        <button type="button" className="btn btn-small gif-play" disabled={!hasFrames || !!reason} onClick={() => setPlaying(!playing)}>
          {t(playing ? 'Pause' : 'Play')}
        </button>
        <button
          type="button"
          className="btn btn-small gif-restart"
          disabled={!hasFrames || !!reason}
          onClick={() => {
            setPosition(first);
            setPlaying(true);
          }}
        >
          {t('Restart')}
        </button>
        <button
          type="button"
          className="btn btn-small gif-prev"
          disabled={!hasFrames || preview.moves !== true}
          aria-label={t('Previous frame')}
          onClick={() => step(-1)}
        >
          ‹
        </button>
        <button
          type="button"
          className="btn btn-small gif-next"
          disabled={!hasFrames || preview.moves !== true}
          aria-label={t('Next frame')}
          onClick={() => step(1)}
        >
          ›
        </button>
        <Timeline index={index} count={count} disabled={!hasFrames || preview.moves !== true} onSeek={seek} />
        <span className="gif-counter" data-testid="gif-counter">
          {index - first + 1} / {end - first}
          <br />
          {((end - first) / fps).toFixed(2)} {t('s')}
        </span>
        <label className="gif-fps">
          FPS
          <NumberInput {...GIF_LIMITS.fps} value={fps} aria-label={t('Preview FPS')} onChange={(v) => set({ fps: v })} />
        </label>
      </div>
      <p
        className={`bg-status gif-status${preview.ready < preview.total ? ' is-busy' : ''}`}
        data-ready={preview.ready}
        data-done={preview.done}
        data-moves={String(preview.moves)}
        aria-live="polite"
      >
        {!source
          ? ''
          : preview.error !== null
            ? errorText(t, preview.error)
            : reading === 'reading'
              ? t('Reading the animation…')
              : (reason && t(reason)) ||
                (preview.moves === null
                  ? t('Preparing the movement…')
                  : preview.ready < preview.total
                    ? `${t('Improving the preview')} ${Math.floor((preview.ready / preview.total) * 100)}%`
                    : '')}
      </p>
      {reading === 'lost' && (
        <p className="error gif-lost">{t('Only the first frame was loaded, the source animation is not carried over.')}</p>
      )}
    </div>
  );
}
