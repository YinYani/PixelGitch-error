import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useT } from '../../i18n';
import { currentComp, useVideo } from '../../store/video';
import { layerBox, layerMatrix, seenLayers } from '../../video/compose';
import { localFrame, putValues } from '../../video/keys';
import { isLocked, timecode, valueAt, type Composition, type Layer } from '../../video/model';
import { Preview } from '../../video/player';
import { Button } from '../Button';
import { useZoom } from '../useZoom';
import { dragAsset } from './dragAsset';
import { MaskHandles } from './MaskHandles';
import { PathTool, PenBar } from './drawn/PathTool';
import type { AddFiles } from './VideoStudio';

/** A dragged layer sticks to the middle within this distance, px on the screen. */
const STICK_PX = 7;
/** A shorter way of the pointer is a press, not a drag. */
const PRESS_PX = 4;

let gesture = 0;

export function Viewer({ addFiles }: { addFiles: AddFiles }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const comp = useVideo(currentComp);
  const detail = useVideo((s) => s.detail);
  const empty = useVideo((s) => !currentComp(s).layers.length);
  const set = useVideo((s) => s.set);
  const [box, zoom] = useZoom({ size: comp, picture: comp.id });

  useEffect(() => {
    const preview = new Preview(canvas.current!);
    return () => preview.close();
  }, []);

  return (
    <div className="video-viewer">
      <div
        ref={box}
        className={`gif-view video-view ${zoom.className}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const s = useVideo.getState();
          const what = dragAsset.read(e);
          if (what) s.place(what);
          else addFiles(e.dataTransfer.files, { frame: s.frame });
        }}
      >
        <div className="zoom-frame" style={zoom.frame}>
          <canvas ref={canvas} className="gif-canvas" data-testid="video-canvas" aria-label={t('Preview')} />
          <Handles comp={comp} scale={zoom.scale} />
          <MaskHandles comp={comp} scale={zoom.scale} />
          <PathTool comp={comp} scale={zoom.scale} />
        </div>
        <PenBar comp={comp} />
        {empty && (
          <div className="empty video-empty">
            <p className="empty-title">{t('Empty composition')}</p>
            <p>{t('Drop a video, a picture or a sound here.')}</p>
          </div>
        )}
      </div>
      <div className="gif-controls video-controls">
        <Controls />
        <span className="video-spacer" />
        <label className="gif-fps">
          {t('Preview')}
          <select aria-label={t('Preview quality')} value={detail} onChange={(e) => set({ detail: Number(e.target.value) })}>
            <option value={1}>{t('Full')}</option>
            <option value={0.5}>1/2</option>
            <option value={0.25}>1/4</option>
          </select>
        </label>
        <Button small aria-label={t('Zoom out')} onClick={() => zoom.zoomTo(zoom.scale / 1.25)}>
          −
        </Button>
        <Button small active={zoom.isFit} className="zoom-value" title={t('Fit')} aria-label={t('Fit')} onClick={zoom.reset}>
          {Math.round(zoom.scale * 100)}%
        </Button>
        <Button small aria-label={t('Zoom in')} onClick={() => zoom.zoomTo(zoom.scale * 1.25)}>
          +
        </Button>
      </div>
    </div>
  );
}

function Controls() {
  const t = useT();
  const playing = useVideo((s) => s.playing);
  const loop = useVideo((s) => s.loop);
  const frame = useVideo((s) => s.frame);
  const { length, fps } = useVideo(currentComp);
  const { set, seek } = useVideo.getState();
  const go = (to: number) => {
    set({ playing: false });
    seek(to);
  };
  return (
    <>
      <Button small icon="toStart" title={t('To the start')} aria-label={t('To the start')} onClick={() => go(0)} />
      <Button small icon="back" title={t('Previous frame')} aria-label={t('Previous frame')} onClick={() => go(frame - 1)} />
      <Button
        small
        look="accent"
        className="video-play"
        icon={playing ? 'pause' : 'play'}
        title={t(playing ? 'Pause' : 'Play')}
        aria-label={t(playing ? 'Pause' : 'Play')}
        onClick={() => set({ playing: !playing })}
      />
      <Button small icon="forward" title={t('Next frame')} aria-label={t('Next frame')} onClick={() => go(frame + 1)} />
      <Button small icon="toEnd" title={t('To the end')} aria-label={t('To the end')} onClick={() => go(length)} />
      <Button small icon="loop" active={loop} aria-pressed={loop} title={t('Loop')} aria-label={t('Loop')} onClick={() => set({ loop: !loop })} />
      <span className="video-time" data-testid="video-time" data-frame={frame}>
        {timecode(frame, fps)} / {timecode(length, fps)}
      </span>
    </>
  );
}

const corners = (b: { x: number; y: number; width: number; height: number }) => [
  { x: b.x, y: b.y },
  { x: b.x + b.width, y: b.y },
  { x: b.x + b.width, y: b.y + b.height },
  { x: b.x, y: b.y + b.height },
];

/** Outlines of the selected layers: they are dragged by themselves and resized by the corners. */
function Handles({ comp, scale }: { comp: Composition; scale: number }) {
  const project = useVideo((s) => s.project);
  const selected = useVideo((s) => s.selected);
  const frame = useVideo((s) => s.frame);
  const playing = useVideo((s) => s.playing);
  const svg = useRef<SVGSVGElement>(null);
  const shown = playing ? [] : seenLayers(comp, frame).filter((l) => selected.includes(l.id));

  const point = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * comp.width, y: ((e.clientY - r.top) / r.height) * comp.height };
  };
  const hit = (e: { clientX: number; clientY: number }): Layer | undefined => {
    const at = point(e);
    return seenLayers(comp, frame)
      .reverse()
      .find((l) => {
        const p = new DOMPoint(at.x, at.y).matrixTransform(layerMatrix(project, comp, l, frame).inverse());
        const b = layerBox(project, comp, l, frame);
        return p.x >= b.x && p.y >= b.y && p.x <= b.x + b.width && p.y <= b.y + b.height;
      });
  };

  const drag = (down: ReactPointerEvent<SVGElement>, layer: Layer, corner: boolean) => {
    if (down.button !== 0 || isLocked(comp, layer)) return;
    const el = down.currentTarget;
    el.setPointerCapture(down.pointerId);
    const from = point(down);
    const key = `drag-view-${++gesture}`;
    const local = localFrame(layer, frame);
    const [x, y, scaleX, scaleY] = (['x', 'y', 'scaleX', 'scaleY'] as const).map((k) => valueAt(layer, k, local));
    const far = Math.hypot(from.x - x, from.y - y) || 1;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < PRESS_PX) return;
      moved = true;
      const to = point(e);
      if (corner) {
        const k = Math.max(0.01, Math.hypot(to.x - x, to.y - y) / far);
        useVideo.getState().setValues({ scaleX: scaleX * k, scaleY: scaleY * k }, key);
        return;
      }
      let [dx, dy] = [to.x - from.x, to.y - from.y];
      if (e.shiftKey) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
      const reach = STICK_PX / scale;
      if (Math.abs(x + dx - comp.width / 2) < reach) dx = comp.width / 2 - x;
      if (Math.abs(y + dy - comp.height / 2) < reach) dy = comp.height / 2 - y;
      const [mx, my] = [Math.round(dx), Math.round(dy)];
      // All selected layers go the same way.
      const { selected: ids, editComp } = useVideo.getState();
      const start = new Map(
        comp.layers.map((l) => [l.id, { x: valueAt(l, 'x', localFrame(l, frame)), y: valueAt(l, 'y', localFrame(l, frame)) }]),
      );
      const shift = (l: Layer): Layer => {
        const v = start.get(l.id);
        return v && ids.includes(l.id) && !isLocked(comp, l) ? putValues(l, { x: v.x + mx, y: v.y + my }, localFrame(l, frame)) : l;
      };
      editComp((c) => ({ ...c, layers: c.layers.map(shift) }), key);
    };
    const end = (e: PointerEvent) => {
      el.removeEventListener('pointermove', move as EventListener);
      el.removeEventListener('pointerup', end as EventListener);
      el.removeEventListener('pointercancel', end as EventListener);
      if (!moved && !corner && e.type === 'pointerup') useVideo.getState().select(hit(e)?.id ?? null, e.shiftKey);
    };
    el.addEventListener('pointermove', move as EventListener);
    el.addEventListener('pointerup', end as EventListener);
    el.addEventListener('pointercancel', end as EventListener);
  };

  const pressed = useRef<{ x: number; y: number } | null>(null);
  return (
    <svg
      ref={svg}
      className="video-handles"
      viewBox={`0 0 ${comp.width} ${comp.height}`}
      onPointerDown={(e) => (pressed.current = { x: e.clientX, y: e.clientY })}
      onClick={(e) => {
        const from = pressed.current;
        if ((e.target as Element).closest('[data-drag]') || !from) return;
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < PRESS_PX) useVideo.getState().select(hit(e)?.id ?? null, e.shiftKey);
      }}
    >
      {shown.map((l) => {
        const m = layerMatrix(project, comp, l, frame);
        const points = corners(layerBox(project, comp, l, frame)).map((c) => new DOMPoint(c.x, c.y).matrixTransform(m));
        const size = 9 / scale;
        return (
          <g key={l.id}>
            <polygon data-drag="move" points={points.map((c) => `${c.x},${c.y}`).join(' ')} onPointerDown={(e) => drag(e, l, false)} />
            {selected.length === 1 &&
              !isLocked(comp, l) &&
              points.map((c, i) => (
                <rect
                  key={i}
                  data-drag="size"
                  x={c.x - size / 2}
                  y={c.y - size / 2}
                  width={size}
                  height={size}
                  onPointerDown={(e) => drag(e, l, true)}
                />
              ))}
          </g>
        );
      })}
    </svg>
  );
}
