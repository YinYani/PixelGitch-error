import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { loudnessAt } from '../../video/loudness';
import { exactFps, type Composition, type Layer } from '../../video/model';
import { momentAt } from '../../video/time';
import { onWave, PEAKS, waveChanges, waveOf } from '../../video/wave';

interface Props {
  comp: Composition;
  layer: Layer;
  /** Length of the file. */
  seconds: number;
  /** For a frame. */
  px: number;
  /** The part of the timeline in sight, px. */
  from: number;
  to: number;
}

/** The sound of a clip as it is heard: with its speed, loudness and fades. Only the part in sight is drawn. */
export function ClipWave({ comp, layer, seconds, px, from, to }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const changes = useSyncExternalStore(onWave, waveChanges);
  const begin = Math.max(0, Math.floor(from - layer.start * px));
  const width = Math.ceil(Math.min(layer.length * px, to - layer.start * px)) - begin;
  const there = width > 0 && layer.freeze === undefined;
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    const height = el.clientHeight;
    el.width = Math.round(width * sharp);
    el.height = Math.round(height * sharp);
    const ctx = el.getContext('2d')!;
    ctx.scale(sharp, sharp);
    ctx.fillStyle = getComputedStyle(el).color;
    const { peaks } = waveOf(layer.assetId!, seconds);
    const fps = exactFps(comp.fps);
    const wide = 1 / px;
    for (let x = 0; x < width; x++) {
      const frame = Math.min(layer.length - 1e-6, (begin + x) * wide);
      const { time, rate } = momentAt(layer, layer.start + frame, fps);
      const other = time + (rate * wide) / fps;
      const last = Math.max(Math.floor(Math.min(time, other) * PEAKS) + 1, Math.ceil(Math.max(time, other) * PEAKS));
      let most = 0;
      for (let i = Math.max(0, Math.floor(Math.min(time, other) * PEAKS)); i < last; i++) most = Math.max(most, peaks[i] ?? 0);
      const tall = Math.min(1, (most / 255) * loudnessAt(layer, frame, fps)) * height;
      ctx.fillRect(x, (height - tall) / 2, 1, Math.max(tall, 0.5));
    }
    const slope = (at: number, by: number) => {
      ctx.beginPath();
      ctx.moveTo(at - begin, height);
      ctx.lineTo(at + by - begin, 0);
      ctx.stroke();
    };
    ctx.strokeStyle = ctx.fillStyle;
    if (layer.fadeIn) slope(0, layer.fadeIn * fps * px);
    if (layer.fadeOut) slope(layer.length * px, -layer.fadeOut * fps * px);
  }, [comp.fps, layer, seconds, px, begin, width, there, changes]);
  if (!there) return null;
  return <canvas ref={canvas} className={`vt-wave${layer.muted ? ' is-off' : ''}`} style={{ left: begin, width }} />;
}
