import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useT } from '../../i18n';
import { useVideo } from '../../store/video';
import { EASE_REACH, easeSpeed, LINEAR, type Ease } from '../../video/curve';
import { keyRef, moveKeys, setKeys, switchKeys } from '../../video/keys';
import { exactFps, keyBefore, timecode, valueAt, within, type Composition, type Key } from '../../video/model';
import type { KeyRow } from './keyRows';
import { valueName } from './valueNames';

/** Must be the same as in video.css. */
const ROW = 38;
const PRESS_PX = 3;
/** Free place over and under a curve, px. */
const PAD = 22;
/** A curve is drawn from points this far from each other, px. */
const DOT_PX = 2;
/** Pieces of a way between two keys that are looked at to find its highest and lowest place. */
const LOOKS = 24;

/** `keys` = rows of keys, `value` and `speed` = curves. */
export type KeyLook = 'keys' | 'value' | 'speed';

interface Props {
  comp: Composition;
  rows: readonly KeyRow[];
  /** Rows whose curves are drawn. */
  shown: readonly KeyRow[];
  look: KeyLook;
  /** Pixels for a frame, and the part in sight. */
  px: number;
  left: number;
  visible: number;
  top: number;
  height: number;
  follow: (down: ReactPointerEvent, move: (e: PointerEvent) => void, done?: () => void) => void;
  /** The shift that brings one of the frames to something near it. */
  stick: (edges: number[], places: readonly number[]) => number;
}

let gesture = 0;

/** How fast a value changes at frame `at` of its layer, for a second. */
function speedAt(keys: readonly Key[], at: number, fps: number): number {
  const i = keyBefore(keys, at);
  const [a, b] = [keys[i], keys[i + 1]];
  if (!a || !b) return 0;
  const length = b.at - a.at;
  return ((easeSpeed(a.ease, (at - a.at) / length) * (b.value - a.value)) / length) * fps;
}

/** Keys of the selected layers: rows of them or curves. Both are chosen, dragged and framed the same way. */
export function KeyLanes({ comp, rows, shown, look, px, left, visible, top, height, follow, stick }: Props) {
  const t = useT();
  const project = useVideo((s) => s.project);
  const chosen = useVideo((s) => s.keys);
  const { set, seek, editComp, editLayer } = useVideo.getState();
  const root = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  /** While something is dragged the scale stays as it was. */
  const [held, setHeld] = useState<{ min: number; max: number } | null>(null);
  const fps = exactFps(comp.fps);
  const curves = look !== 'keys';
  const refs = useMemo(() => new Set(chosen), [chosen]);

  const own = useMemo(() => (curves ? rangeOf(shown, look, fps, refs) : { min: 0, max: 1 }), [curves, shown, look, fps, refs]);
  const range = held ?? own;
  const perUnit = (height - PAD * 2) / (range.max - range.min);
  const yOf = (value: number) => height - PAD - (value - range.min) * perUnit;
  const valueOf = (y: number) => range.min + (height - PAD - y) / perUnit;

  /** Every key as it lies on the screen. */
  const spots = (curves ? shown : rows).flatMap((row, i) =>
    row.keys.map((key) => ({
      row,
      key,
      ref: keyRef(row.layer, row.value, key),
      x: (row.layer.start + key.at) * px,
      y: !curves ? i * ROW + ROW / 2 : yOf(look === 'value' ? key.value : speedOut(row, key, fps)),
    })),
  );

  const pointAt = (e: { clientX: number; clientY: number }) => {
    const box = root.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const adds = (e: ReactPointerEvent) => e.shiftKey || e.ctrlKey || e.metaKey;

  const dragKey = (down: ReactPointerEvent, { ref, row, key }: (typeof spots)[number]) => {
    if (down.button !== 0) return;
    down.stopPropagation();
    const was = refs.has(ref);
    const add = adds(down);
    if (add) set({ keys: was ? chosen.filter((x) => x !== ref) : [...chosen, ref] });
    else if (!was) set({ keys: [ref] });
    if (add && was) return;
    const moving = new Set(useVideo.getState().keys);
    const frames = spots.filter((s) => moving.has(s.ref)).map((s) => s.row.layer.start + s.key.at);
    const places = [
      0,
      comp.length - 1,
      useVideo.getState().frame,
      ...comp.markers,
      row.layer.start,
      row.layer.start + row.layer.length - 1,
      ...spots.filter((s) => !moving.has(s.ref)).map((s) => s.row.layer.start + s.key.at),
    ];
    const curveIds = new Set(shown.map((r) => r.id));
    const undoKey = `drag-key-${++gesture}`;
    let moved = false;
    if (curves) setHeld(range);
    follow(
      down,
      (e) => {
        let [dx, dy] = [e.clientX - down.clientX, e.clientY - down.clientY];
        if (!moved && Math.hypot(dx, dy) < PRESS_PX) return;
        moved = true;
        if (e.shiftKey) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
        let by = Math.round(dx / px);
        by += stick(
          frames.map((f) => f + by),
          places,
        );
        const up = look === 'value' ? -dy / perUnit : 0;
        // Always counted from where the drag began.
        editComp(() => moveKeys(project, comp, moving, by, (l, value) => (curveIds.has(`${l.id}/${value}`) ? up : 0)), undoKey);
      },
      () => {
        setHeld(null);
        if (moved) return;
        if (was && !add) set({ keys: [ref] });
        seek(row.layer.start + key.at);
      },
    );
  };

  const dragHandle = (down: ReactPointerEvent, row: KeyRow, a: Key, b: Key, end: 0 | 1) => {
    if (down.button !== 0) return;
    down.stopPropagation();
    const undoKey = `drag-curve-${++gesture}`;
    const ref = new Set([keyRef(row.layer, row.value, a)]);
    const ease = a.ease ?? LINEAR;
    const [length, way] = [b.at - a.at, b.value - a.value];
    setHeld(range);
    follow(
      down,
      (e) => {
        const p = pointAt(e);
        const time = (p.x / px - row.layer.start - a.at) / length;
        const next: [number, number, number, number] = [...ease];
        if (look === 'value') {
          next[end * 2] = within(time, { min: 0, max: 1 });
          if (way) next[end * 2 + 1] = within((valueOf(p.y) - a.value) / way, EASE_REACH);
        } else {
          // The height of a handle is the speed at the key, its distance is how long that speed holds.
          const x = within(time, end ? { min: 0, max: 0.98 } : { min: 0.02, max: 1 });
          const speed = way ? (valueOf(p.y) * length) / (way * fps) : 1;
          next[end * 2] = x;
          next[end * 2 + 1] = within(end ? 1 - speed * (1 - x) : speed * x, EASE_REACH);
        }
        editComp(() => setKeys(project, comp, ref, { ease: next as Ease }), undoKey);
      },
      () => setHeld(null),
    );
  };

  /** Presses on the empty place: a frame around keys, or a jump of the playhead. */
  const onDown = (down: ReactPointerEvent) => {
    if (down.button !== 0) return;
    const from = pointAt(down);
    const before = adds(down) ? chosen : [];
    let moved = false;
    follow(
      down,
      (e) => {
        const to = pointAt(e);
        if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < PRESS_PX) return;
        moved = true;
        const box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
        setFrame(box);
        const inside = spots.filter((s) => s.x >= box.x && s.x <= box.x + box.width && s.y >= box.y && s.y <= box.y + box.height);
        set({ keys: [...new Set([...before, ...inside.map((s) => s.ref)])] });
      },
      () => {
        setFrame(null);
        if (moved) return;
        set({ keys: before });
        seek(Math.floor(from.x / px));
      },
    );
  };

  /** A new key where it was pressed twice; it lies on the way that is there, so nothing changes yet. */
  const addKey = (e: React.MouseEvent) => {
    const p = pointAt(e);
    const row = curves ? shown[0] : rows[Math.floor(p.y / ROW)];
    if (!row || (e.target as Element).closest('.vk-key, .vk-handle')) return;
    const at = Math.round(p.x / px) - row.layer.start;
    if (at < 0 || at >= row.layer.length) return;
    editLayer(row.layer.id, (_, c, l) => ({ ...c, layers: c.layers.map((x) => (x === l ? switchKeys(l, [row.value], at, true) : x)) }));
  };

  if (!rows.length) {
    return (
      <div ref={root} className="vk-lanes">
        <p className="hint vk-empty">
          {t(comp.layers.length ? 'Select a layer and press ◆ next to a value: it gets its first key.' : 'The composition is empty.')}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={root}
      className={`vk-lanes${curves ? ' is-curves' : ''}`}
      data-testid="key-lanes"
      data-min={range.min}
      data-max={range.max}
      // Curves always fill the part in sight, also when the names are scrolled.
      style={curves ? { top, height, bottom: 'auto' } : undefined}
      onPointerDown={onDown}
      onDoubleClick={addKey}
    >
      {!curves &&
        rows.map((row, i) => (
          <div key={row.id} className="vt-lane" style={{ top: i * ROW }}>
            <i className="vk-span" style={{ left: row.layer.start * px, width: row.layer.length * px }} />
          </div>
        ))}
      {curves && (
        <svg className="vk-curves" style={{ left }} width={visible} height={height} aria-hidden="true">
          {scaleLines(range, height).map((v) => (
            <g key={v} className="vk-line">
              <line x1={0} x2={visible} y1={yOf(v)} y2={yOf(v)} />
              <text x={4} y={yOf(v) - 3}>
                {String(+v.toPrecision(6))}
              </text>
            </g>
          ))}
          {shown.map((row, i) => (
            <path key={row.id} className={`vk-curve is-${i % 4}`} d={drawCurve(row, look, fps, px, left, visible, yOf)} />
          ))}
          {shown.flatMap((row) =>
            row.keys.flatMap((a, i) => {
              const b = row.keys[i + 1];
              if (!b) return [];
              const [x1, y1, x2, y2] = a.ease ?? LINEAR;
              const place = (key: Key, x: number, y: number) => {
                const at = (row.layer.start + a.at + x * (b.at - a.at)) * px - left;
                const value = look === 'value' ? a.value + y * (b.value - a.value) : key === a ? speedOut(row, a, fps) : speedIn(a, b, fps);
                const base = look === 'value' ? key.value : value;
                return { x: at, y: yOf(value), from: { x: (row.layer.start + key.at) * px - left, y: yOf(base) } };
              };
              return ([0, 1] as const).flatMap((end) => {
                const key = end ? b : a;
                if (!refs.has(keyRef(row.layer, row.value, key))) return [];
                const h = end ? place(b, x2, y2) : place(a, x1, y1);
                return [
                  <g key={`${row.id}/${a.id}/${end}`}>
                    <line className="vk-arm" x1={h.from.x} y1={h.from.y} x2={h.x} y2={h.y} />
                    <circle className="vk-handle" data-end={end} cx={h.x} cy={h.y} r={5} onPointerDown={(e) => dragHandle(e, row, a, b, end)} />
                  </g>,
                ];
              });
            }),
          )}
        </svg>
      )}
      {spots.map((s) => {
        const outside = s.key.at < 0 || s.key.at >= s.row.layer.length;
        const name = `${valueName(t, s.row.layer, s.row.value)}: ${+s.key.value.toFixed(2)}, ${timecode(Math.max(0, s.row.layer.start + s.key.at), comp.fps)}`;
        return (
          <button
            key={s.ref}
            type="button"
            className={`vk-key${refs.has(s.ref) ? ' is-selected' : ''}${outside ? ' is-outside' : ''}${s.x >= left && s.x < left + 10 ? ' is-first' : ''}`}
            data-value={s.row.value}
            data-at={s.key.at}
            style={{ left: s.x, top: s.y }}
            title={name}
            aria-label={name}
            aria-pressed={refs.has(s.ref)}
            onPointerDown={(e) => dragKey(e, s)}
          />
        );
      })}
      {frame && <div className="vk-frame" style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />}
    </div>
  );
}

/** Speed right after a key and right before one. */
const speedOut = (row: KeyRow, a: Key, fps: number) => {
  const i = row.keys.indexOf(a);
  const next = row.keys[i + 1];
  if (next) return speedAt(row.keys, a.at, fps);
  return i ? speedIn(row.keys[i - 1], a, fps) : 0;
};
const speedIn = (a: Key, b: Key, fps: number) => ((easeSpeed(a.ease, 1) * (b.value - a.value)) / (b.at - a.at)) * fps;

function rangeOf(shown: readonly KeyRow[], look: KeyLook, fps: number, refs: ReadonlySet<string>): { min: number; max: number } {
  const seen: number[] = look === 'speed' ? [0] : [];
  for (const { layer, value, keys } of shown) {
    keys.forEach((a, i) => {
      const b = keys[i + 1];
      if (look === 'value') seen.push(a.value);
      if (!b) return;
      for (let k = 0; k <= LOOKS; k++) {
        const at = a.at + ((b.at - a.at) * Math.min(k, LOOKS - 0.001)) / LOOKS;
        seen.push(look === 'value' ? valueAt(layer, value, at) : speedAt(keys, at, fps));
      }
      if (look === 'value' && a.ease && (refs.has(keyRef(layer, value, a)) || refs.has(keyRef(layer, value, b))))
        for (const y of [a.ease[1], a.ease[3]]) seen.push(a.value + y * (b.value - a.value));
    });
  }
  const [min, max] = [Math.min(...seen), Math.max(...seen)];
  // A straight level line lies in the middle.
  if (max - min < 1e-6) return { min: min - Math.max(1, Math.abs(min) / 2), max: max + Math.max(1, Math.abs(max) / 2) };
  return { min, max };
}

/** Round numbers across the height. */
function scaleLines({ min, max }: { min: number; max: number }, height: number): number[] {
  const rough = (max - min) / Math.max(2, (height - PAD * 2) / 45);
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough)!;
  const lines: number[] = [];
  for (let i = Math.ceil(min / step - 1e-6); i * step <= max + step * 1e-6; i++) lines.push(i * step);
  return lines;
}

/** Only the part in sight; the keys themselves are always among the points. */
function drawCurve(row: KeyRow, look: KeyLook, fps: number, px: number, left: number, visible: number, yOf: (v: number) => number): string {
  const { layer, value, keys } = row;
  const frameOf = (x: number) => (x + left) / px - layer.start;
  const [from, to] = [Math.max(0, frameOf(0)), Math.min(layer.length, frameOf(visible))];
  if (to <= from) return '';
  const places: number[] = [];
  for (let at = from; at < to; at += DOT_PX / px) places.push(at);
  places.push(to);
  // The speed may jump at a key, so both sides of it are drawn.
  for (const k of keys) if (k.at > from && k.at < to) places.push(k.at - 1e-4, k.at);
  places.sort((a, b) => a - b);
  const read = (at: number) => (look === 'value' ? valueAt(layer, value, at) : speedAt(keys, at, fps));
  return places.map((at, i) => `${i ? 'L' : 'M'}${((layer.start + at) * px - left).toFixed(1)} ${yOf(read(at)).toFixed(1)}`).join('');
}
