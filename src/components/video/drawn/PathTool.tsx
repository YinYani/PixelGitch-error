import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { RU, useLang, useT } from '../../../i18n';
import { useMaskTool } from '../../../store/maskTool';
import { usePen } from '../../../store/pen';
import { useVideo } from '../../../store/video';
import { layerMatrix, seenLayers } from '../../../video/compose';
import { hasPath, newShape, type PathPoint } from '../../../video/drawn';
import { drawnAt } from '../../../video/maskPath';
import { isLocked, layerSize, type Composition, type Layer } from '../../../video/model';
import { boxed, isSmooth, pathText } from '../../../video/path';
import { Button } from '../../Button';
import { placeDrawn, putShapePath } from './change';

/** Closer to the first point than this a press closes the path, px on the screen. */
const CLOSE_PX = 10;
/** A shorter way of the pointer leaves a corner. */
const BEND_PX = 4;

let gesture = 0;

type XY = { x: number; y: number };

/** Ends the drawing; with less than two points nothing is made. */
function finish(comp: Composition, closed: boolean): void {
  const { points, set } = usePen.getState();
  set({ points: null });
  if (!points || points.length < 2) return;
  const { path, box } = boxed(points, closed);
  const name = useLang.getState().lang === 'ru' ? RU['Bezier path'] : 'Bezier path';
  const made = newShape('path', name, comp);
  // An open path is a line, a closed one a figure.
  const paints = closed ? {} : ({ fill: 'none', stroke: 'color' } as const);
  placeDrawn({
    drawn: {
      ...made,
      shape: { ...made.shape!, ...paints, path, closed },
      values: { ...made.values, x: box.x + box.width / 2, y: box.y + box.height / 2, shapeWidth: box.width, shapeHeight: box.height },
    },
  });
}

/** Says what to do while a path is being drawn. */
export function PenBar({ comp }: { comp: Composition }) {
  const t = useT();
  const count = usePen((s) => s.points?.length ?? -1);
  if (count < 0) return null;
  return (
    <div className="pen-bar" data-testid="pen-bar">
      <span>{t('Press to add points, drag to bend.')}</span>
      <Button small look="accent" disabled={count < 2} onClick={() => finish(comp, false)}>
        {t('Done')}
      </Button>
      <Button small onClick={() => usePen.getState().set({ points: null })}>
        {t('Cancel')}
      </Button>
    </div>
  );
}

/** Draws a new path in the picture, or moves the points of the selected one. */
export function PathTool({ comp, scale }: { comp: Composition; scale: number }) {
  const points = usePen((s) => s.points);
  const svg = useRef<SVGSVGElement>(null);
  const at = (e: { clientX: number; clientY: number }): XY => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * comp.width, y: ((e.clientY - r.top) / r.height) * comp.height };
  };
  // A double press here is two points, not a wish to see the whole picture.
  useEffect(() => {
    const el = svg.current!;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener('dblclick', stop);
    return () => el.removeEventListener('dblclick', stop);
  }, []);
  useEffect(() => () => usePen.getState().set({ points: null, chosen: null }), [comp.id]);
  return (
    <svg ref={svg} className="path-tool" viewBox={`0 0 ${comp.width} ${comp.height}`} data-testid="path-tool">
      {points ? <Drawing comp={comp} scale={scale} points={points} at={at} /> : <Editing comp={comp} scale={scale} at={at} />}
    </svg>
  );
}

/** Follows the pointer until it is let go. */
function follow(down: ReactPointerEvent<SVGElement>, move: (e: PointerEvent) => void): void {
  const el = down.currentTarget;
  el.setPointerCapture(down.pointerId);
  const onMove = (e: Event) => move(e as PointerEvent);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', onMove), { once: true });
}

function Drawing({ comp, scale, points, at }: { comp: Composition; scale: number; points: readonly PathPoint[]; at: (e: PointerEvent | ReactPointerEvent) => XY }) {
  const rubber = useRef<SVGLineElement>(null);
  const last = points.at(-1);

  useEffect(() => {
    // It comes before the shortcuts of the studio, which would cut or delete layers.
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('button, input, textarea, select') && e.key !== 'Escape') return;
      const { points: now, set } = usePen.getState();
      if (e.key === 'Enter') finish(comp, false);
      else if (e.key === 'Escape') set({ points: null });
      else if (e.key === 'Backspace' || e.key === 'Delete' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ')) set({ points: now!.slice(0, -1) });
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [comp]);

  const down = (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    const p = at(e);
    const [first] = points;
    if (points.length > 1 && Math.hypot(p.x - first.x, p.y - first.y) * scale < CLOSE_PX) return finish(comp, true);
    const put = (dx: number, dy: number) => usePen.getState().set({ points: [...points, { ...p, inX: -dx, inY: -dy, outX: dx, outY: dy }] });
    put(0, 0);
    follow(e, (to) => {
      const now = at(to);
      const [dx, dy] = [now.x - p.x, now.y - p.y];
      if (usePen.getState().points) put(...((Math.hypot(dx, dy) * scale < BEND_PX ? [0, 0] : [dx, dy]) as [number, number]));
    });
  };
  const hover = (e: ReactPointerEvent) => {
    const p = at(e);
    rubber.current?.setAttribute('x2', String(p.x));
    rubber.current?.setAttribute('y2', String(p.y));
  };

  const size = 9 / scale;
  return (
    <>
      <rect className="pen-field" data-drag="pen" x={0} y={0} width={comp.width} height={comp.height} onPointerDown={down} onPointerMove={hover} />
      <path className="pen-line" d={pathText(points, false, 1, 1)} />
      {last && <line key={points.length} ref={rubber} className="pen-arm" x1={last.x} y1={last.y} x2={last.x} y2={last.y} />}
      {last && isSmooth(last) && <line className="pen-arm" x1={last.x + last.inX} y1={last.y + last.inY} x2={last.x + last.outX} y2={last.y + last.outY} />}
      {points.map((p, i) => (
        <rect key={i} className={`pen-point is-shown${i === 0 && points.length > 1 ? ' is-first' : ''}`} x={p.x - size / 2} y={p.y - size / 2} width={size} height={size} />
      ))}
    </>
  );
}

function Editing({ comp, scale, at }: { comp: Composition; scale: number; at: (e: PointerEvent | ReactPointerEvent) => XY }) {
  const id = useVideo((s) => (s.selected.length === 1 && !s.playing ? s.selected[0] : null));
  // The points would be in the way of a new mask.
  const masking = useMaskTool((s) => !!s.drawing);
  const layer = comp.layers.find((l) => l.id === id);
  if (masking || !layer || !hasPath(layer.shape) || isLocked(comp, layer)) return null;
  return <Points comp={comp} scale={scale} at={at} layer={layer} />;
}

function Points({ comp, scale, at, layer }: { comp: Composition; scale: number; at: (e: PointerEvent | ReactPointerEvent) => XY; layer: Layer }) {
  const project = useVideo((s) => s.project);
  const frame = useVideo((s) => s.frame);
  const chosen = usePen((s) => (s.chosen?.layer === layer.id ? s.chosen.point : -1));
  if (!seenLayers(comp, frame).includes(layer)) return null;
  const path = drawnAt(layer, frame - layer.start).shape!.path ?? [];
  const { width, height } = layerSize(project, comp, layer, frame);
  const matrix = layerMatrix(project, comp, layer, frame).translateSelf(width / 2, height / 2).scaleSelf(width, height);
  const seen = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(matrix);

  const drag = (e: ReactPointerEvent<SVGElement>, i: number, part: 'point' | 'in' | 'out') => {
    if (e.button !== 0) return;
    // The layer under the point stays where it is.
    e.stopPropagation();
    usePen.getState().set({ chosen: { layer: layer.id, point: i } });
    // Scaled down to nothing it has no way back.
    if (!(matrix.a * matrix.d - matrix.b * matrix.c)) return;
    const back = matrix.inverse();
    const local = (p: XY) => new DOMPoint(p.x, p.y).matrixTransform(back);
    const from = local(at(e));
    const key = `points-${++gesture}`;
    const p = path[i];
    let moved = false;
    follow(e, (to) => {
      if (!moved && Math.hypot(to.clientX - e.clientX, to.clientY - e.clientY) < BEND_PX) return;
      moved = true;
      const now = local(at(to));
      const [dx, dy] = [now.x - from.x, now.y - from.y];
      let next: PathPoint;
      if (part === 'point') next = { ...p, x: p.x + dx, y: p.y + dy };
      else {
        const own = part === 'in' ? { x: p.inX + dx, y: p.inY + dy } : { x: p.outX + dx, y: p.outY + dy };
        // Both handles stay on one line; with Alt they part.
        const other = to.altKey ? (part === 'in' ? { x: p.outX, y: p.outY } : { x: p.inX, y: p.inY }) : { x: -own.x, y: -own.y };
        const [a, b] = part === 'in' ? [own, other] : [other, own];
        next = { ...p, inX: a.x, inY: a.y, outX: b.x, outY: b.y };
      }
      putShapePath(
        path.map((x, k) => (k === i ? next : x)),
        frame - layer.start,
        key,
      );
    });
  };

  const size = 10 / scale;
  const point = path[chosen];
  const arms = point && isSmooth(point) ? ([['in', point.inX, point.inY], ['out', point.outX, point.outY]] as const) : [];
  return (
    <>
      {arms.map(([part, dx, dy]) => {
        const [a, b] = [seen(point.x, point.y), seen(point.x + dx, point.y + dy)];
        return (
          <g key={part}>
            <line className="pen-arm" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            <circle className="pen-point" data-drag="handle" data-handle={part} cx={b.x} cy={b.y} r={size / 2} onPointerDown={(e) => drag(e, chosen, part)} />
          </g>
        );
      })}
      {path.map((p, i) => {
        const { x, y } = seen(p.x, p.y);
        return (
          <circle
            key={i}
            className={`pen-point${i === chosen ? ' is-chosen' : ''}`}
            data-drag="point"
            data-point={i}
            cx={x}
            cy={y}
            r={size * 0.6}
            onPointerDown={(e) => drag(e, i, 'point')}
          />
        );
      })}
    </>
  );
}
