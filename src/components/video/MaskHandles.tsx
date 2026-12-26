import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useMaskTool } from '../../store/maskTool';
import { useVideo } from '../../store/video';
import { layerMatrix, seenLayers } from '../../video/compose';
import { localFrame } from '../../video/keys';
import { insertPoint, maskKey, pathPieces, smoothLine, toggleSmooth, type Mask, type MaskPath, type MaskPoint } from '../../video/mask';
import { maskMatrix, maskSize, outline } from '../../video/maskDraw';
import { addPath, changePaths, putPath } from '../../video/maskEdit';
import { pathAt } from '../../video/maskPath';
import { isLocked, layerSize, valueAt, type Composition, type Layer, type ValueKey } from '../../video/model';
import { FEWEST_POINTS } from './MaskSection';

/** Sizes on the screen, px. */
const HANDLE_PX = 9;
const CLOSE_PX = 12;
const PRESS_PX = 3;
/** How far a line drawn by hand may be from its points. */
const SMOOTH_PX = 4;

type Spot = { x: number; y: number };
type Follow = (e: PointerEvent, moved: Spot) => void;

let gesture = 0;
const round = (v: number) => Math.round(v * 100) / 100;
const corner = (p: Spot): MaskPoint => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0 });
const through = (m: DOMMatrix, p: Spot): Spot => {
  const { x, y } = new DOMPoint(p.x, p.y).matrixTransform(m);
  return { x, y };
};
const lineOf = (path: MaskPath, open: boolean) =>
  path.length
    ? `M${path[0].x} ${path[0].y}${pathPieces(path, 1, 1)
        .slice(0, open ? -1 : undefined)
        .map((c) => `C${c.join(' ')}`)
        .join('')}`
    : '';

/** Outlines of the masks of the selected layer, the handles of the open one, and new paths while they are drawn. */
export function MaskHandles({ comp, scale }: { comp: Composition; scale: number }) {
  const project = useVideo((s) => s.project);
  const selected = useVideo((s) => s.selected);
  const frame = useVideo((s) => s.frame);
  const playing = useVideo((s) => s.playing);
  const { maskId, drawing, point, open, draw, pick } = useMaskTool();
  const svg = useRef<SVGSVGElement>(null);
  /** The new path, in pixels of the layer. */
  const [draft, setDraft] = useState<MaskPath>([]);
  const [over, setOver] = useState<Spot | null>(null);
  const layer = selected.length === 1 && !playing ? seenLayers(comp, frame).find((l) => l.id === selected[0]) : undefined;
  const usable = !!layer && !isLocked(comp, layer);
  const { editLayer, setValues } = useVideo.getState();

  useEffect(() => {
    setDraft([]);
    setOver(null);
  }, [drawing, layer?.id]);
  // A tool does not wait for a layer that is not there.
  useEffect(() => {
    if (drawing && !usable) draw(null);
  }, [drawing, usable, draw]);
  useEffect(() => () => useMaskTool.getState().open(null), []);

  const change = (next: (l: Layer) => Layer, key?: string) =>
    editLayer(layer!.id, (_, c, l) => ({ ...c, layers: c.layers.map((x) => (x === l ? next(l) : x)) }), key);

  const finish = (path: MaskPath) => {
    const made = layer && path.length >= FEWEST_POINTS ? addPath(layer, path, layerSize(project, comp, layer, frame)) : null;
    if (!made) return setDraft([]);
    change(() => made.layer);
    open(made.id);
  };

  const mask = layer?.masks?.find((m) => m.id === maskId);
  const removePoint = () => {
    if (!mask?.path || point === null || mask.path.length <= FEWEST_POINTS) return;
    change((l) => changePaths(l, mask.id, (path) => path.filter((_, k) => k !== point)));
    pick(null);
  };
  const keys = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keys.current = (e) => {
    if (drawing) {
      if (e.key === 'Escape') draw(null);
      else if (e.key === 'Enter' && drawing === 'pen') finish(draft);
      else if ((e.key === 'Backspace' || e.key === 'Delete') && drawing === 'pen') setDraft(draft.slice(0, -1));
      else return false;
      return true;
    }
    if (!mask) return false;
    if (e.key === 'Escape') open(null);
    else if ((e.key === 'Backspace' || e.key === 'Delete') && point !== null) removePoint();
    else return false;
    return true;
  };
  useEffect(() => {
    // Before the shortcuts of the whole studio.
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input:not([type="range"], [type="checkbox"]), textarea, select')) return;
      if (keys.current(e)) e.preventDefault();
    };
    // With a press elsewhere Delete means something else again; the panel has buttons for the point.
    const onPress = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.mask-handles, .video-side')) pick(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, [pick]);

  if (!layer || !usable || (!drawing && !layer.masks?.length)) return null;

  const local = localFrame(layer, frame);
  const size = layerSize(project, comp, layer, frame);
  const toComp = layerMatrix(project, comp, layer, frame);
  const spot = (e: { clientX: number; clientY: number }): Spot => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * comp.width, y: ((e.clientY - r.top) / r.height) * comp.height };
  };
  const inLayer = (e: { clientX: number; clientY: number }) => through(toComp.inverse(), spot(e));

  const follow = (down: ReactPointerEvent<Element>, move: Follow, done?: () => void) => {
    if (down.button !== 0) return;
    down.stopPropagation();
    const el = down.currentTarget;
    el.setPointerCapture(down.pointerId);
    const from = spot(down);
    let moved = false;
    const onMove = (event: Event) => {
      const e = event as PointerEvent;
      if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < PRESS_PX) return;
      moved = true;
      const to = spot(e);
      move(e, { x: to.x - from.x, y: to.y - from.y });
    };
    const stop = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('lostpointercapture', stop);
      done?.();
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('lostpointercapture', stop);
  };

  if (drawing) {
    const press = (down: ReactPointerEvent<SVGSVGElement>) => {
      if (down.button !== 0) return;
      const at = inLayer(down);
      if (drawing === 'line') {
        const line = [at];
        follow(
          down,
          (e) => {
            line.push(inLayer(e));
            setDraft(line.map(corner));
          },
          () => finish(smoothLine(line, SMOOTH_PX / scale / Math.max(1e-6, Math.sqrt(Math.abs(toComp.a * toComp.d - toComp.b * toComp.c))))),
        );
        return;
      }
      const first = draft[0] && through(toComp, draft[0]);
      const here = spot(down);
      if (draft.length >= FEWEST_POINTS && Math.hypot(first.x - here.x, first.y - here.y) * scale < CLOSE_PX) return finish(draft);
      setDraft([...draft, corner(at)]);
      follow(down, (e) => {
        const to = inLayer(e);
        const [dx, dy] = [to.x - at.x, to.y - at.y];
        setDraft([...draft, { ...at, inX: -dx, inY: -dy, outX: dx, outY: dy }]);
      });
    };
    const seen = draft.map((p) => through(toComp, p));
    const last = draft.at(-1);
    return (
      <svg
        ref={svg}
        className="mask-handles is-drawing"
        data-drag="mask"
        data-testid="mask-draw"
        viewBox={`0 0 ${comp.width} ${comp.height}`}
        onPointerDown={press}
        onPointerMove={(e) => drawing === 'pen' && !e.buttons && setOver(inLayer(e))}
      >
        <g transform={toComp.toString()}>
          <path className="mask-line is-open" d={lineOf(draft, true)} />
          {drawing === 'pen' && last && over && <path className="mask-line" d={lineOf([last, corner(over)], true)} />}
        </g>
        {drawing === 'pen' && seen.map((p, i) => <circle key={i} className={`mask-point${i ? '' : ' is-first'}`} cx={p.x} cy={p.y} r={5 / scale} />)}
      </svg>
    );
  }

  const placeOf = (m: Mask) => toComp.multiply(maskMatrix(layer, m, local, size));
  const values = (patch: Partial<Record<ValueKey, number>>, key: string) =>
    setValues(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, round(v!)])), key);

  const dragMask = (down: ReactPointerEvent<Element>, m: Mask) => {
    const key = `drag-mask-${++gesture}`;
    const [x, y] = (['x', 'y'] as const).map((k) => valueAt(layer, maskKey(m.id, k), local));
    const back = toComp.inverse();
    const zero = through(back, { x: 0, y: 0 });
    pick(null);
    follow(down, (e, by) => {
      if (e.shiftKey) by = Math.abs(by.x) > Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y };
      const to = through(back, by);
      values(
        { [maskKey(m.id, 'x')]: x + ((to.x - zero.x) / size.width) * 100, [maskKey(m.id, 'y')]: y + ((to.y - zero.y) / size.height) * 100 },
        key,
      );
    });
  };

  const own = mask && maskSize(layer, mask, local, size);
  const place = mask && placeOf(mask);

  /** The opposite corner stays where it is. */
  const dragCorner = (down: ReactPointerEvent<Element>, sx: number, sy: number) => {
    const key = `drag-mask-${++gesture}`;
    const { width, height } = own!;
    const still = { x: (-sx * width) / 2, y: (-sy * height) / 2 };
    const inner = maskMatrix(layer, mask!, local, size);
    const back = place!.inverse();
    follow(down, (e) => {
      const to = through(back, spot(e));
      let [w, h] = [Math.max(0, (to.x - still.x) * sx), Math.max(0, (to.y - still.y) * sy)];
      if (e.shiftKey && width && height) {
        const k = Math.max(w / width, h / height);
        [w, h] = [width * k, height * k];
      }
      const middle = through(inner, { x: still.x + (sx * w) / 2, y: still.y + (sy * h) / 2 });
      values(
        {
          [maskKey(mask!.id, 'x')]: (middle.x / size.width) * 100,
          [maskKey(mask!.id, 'y')]: (middle.y / size.height) * 100,
          [maskKey(mask!.id, 'width')]: (w / size.width) * 100,
          [maskKey(mask!.id, 'height')]: (h / size.height) * 100,
        },
        key,
      );
    });
  };

  const path = mask?.shape === 'path' && own!.width && own!.height ? pathAt(layer, mask, local) : null;
  /** From the picture to the measure of the path. */
  const inPath = (e: { clientX: number; clientY: number }): Spot => {
    const p = through(place!.inverse(), spot(e));
    return { x: p.x / own!.width, y: p.y / own!.height };
  };
  const dragPoint = (down: ReactPointerEvent<Element>, i: number, part: 'point' | 'in' | 'out') => {
    const key = `drag-mask-${++gesture}`;
    const from = inPath(down);
    pick(i);
    follow(down, (e) => {
      const to = inPath(e);
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      const moved = path!.map((p, k): MaskPoint => {
        if (k !== i) return p;
        if (part === 'point') return { ...p, x: p.x + dx, y: p.y + dy };
        const [x, y] = part === 'in' ? [p.inX + dx, p.inY + dy] : [p.outX + dx, p.outY + dy];
        // With Alt the handles go apart.
        const other = e.altKey ? null : { x: -x, y: -y };
        return part === 'in'
          ? { ...p, inX: x, inY: y, ...(other && { outX: other.x, outY: other.y }) }
          : { ...p, outX: x, outY: y, ...(other && { inX: other.x, inY: other.y }) };
      });
      change((l) => putPath(l, mask!.id, moved, local), key);
    });
  };
  const addPoint = (e: React.MouseEvent) => {
    if (!path) return;
    const to = inPath(e);
    let best = { away: Infinity, i: 0, share: 0 };
    pathPieces(path, 1, 1).forEach(([x1, y1, x2, y2, x3, y3], i) => {
      const a = path[i];
      for (let k = 1; k < 40; k++) {
        const s = k / 40;
        const on = (p0: number, p1: number, p2: number, p3: number) =>
          (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3 * p3;
        const away = Math.hypot((on(a.x, x1, x2, x3) - to.x) * own!.width, (on(a.y, y1, y2, y3) - to.y) * own!.height);
        if (away < best.away) best = { away, i, share: s };
      }
    });
    change((l) => changePaths(l, mask!.id, (old) => insertPoint(old, best.i, best.share)));
    pick(best.i + 1);
  };

  const half = HANDLE_PX / 2 / scale;
  const onScreen = (x: number, y: number) => through(place!, { x: x * own!.width, y: y * own!.height });
  return (
    <svg ref={svg} className="mask-handles" data-testid="mask-handles" viewBox={`0 0 ${comp.width} ${comp.height}`}>
      {layer.masks!.map((m) => (
        <path
          key={m.id}
          className={`mask-line${m === mask ? ' is-chosen' : ''}`}
          transform={placeOf(m).toString()}
          d={outline(m.shape, maskSize(layer, m, local, size), m.shape === 'path' ? pathAt(layer, m, local) : [])}
          data-drag={m === mask ? "mask" : undefined}
          onPointerDown={m === mask ? (e) => dragMask(e, m) : undefined}
          onDoubleClick={m === mask ? addPoint : undefined}
        />
      ))}
      {mask &&
        mask.shape !== 'path' &&
        [-1, 1].flatMap((sx) =>
          [-1, 1].map((sy) => {
            const p = onScreen(sx / 2, sy / 2);
            return (
              <rect
                key={`${sx}${sy}`}
                className="mask-corner"
                data-drag="mask"
                data-corner={`${sx},${sy}`}
                x={p.x - half}
                y={p.y - half}
                width={half * 2}
                height={half * 2}
                onPointerDown={(e) => dragCorner(e, sx, sy)}
              />
            );
          }),
        )}
      {path?.map((p, i) => {
        const at = onScreen(p.x, p.y);
        const arms = (['in', 'out'] as const).filter((part) => p[`${part}X`] || p[`${part}Y`]);
        return (
          <g key={i}>
            {arms.map((part) => {
              const end = onScreen(p.x + p[`${part}X`], p.y + p[`${part}Y`]);
              return (
                <g key={part}>
                  <line className="mask-arm" x1={at.x} y1={at.y} x2={end.x} y2={end.y} />
                  <circle className="mask-arm-end" data-drag="mask" data-arm={`${i}-${part}`} cx={end.x} cy={end.y} r={4 / scale} onPointerDown={(e) => dragPoint(e, i, part)} />
                </g>
              );
            })}
            <circle
              className={`mask-point${i === point ? ' is-chosen' : ''}`}
              data-drag="mask"
              data-point={i}
              cx={at.x}
              cy={at.y}
              r={5 / scale}
              onPointerDown={(e) => dragPoint(e, i, 'point')}
              onDoubleClick={() => change((l) => putPath(l, mask!.id, toggleSmooth(path, i), local))}
            />
          </g>
        );
      })}
    </svg>
  );
}
