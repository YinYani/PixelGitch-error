import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { FIT, type ZoomView } from '../store/ui';

/** Closest view: this many times the fitted size. */
const MAX_OVER_FIT = 16;
/** Time constant of the glide after a wheel step. */
const GLIDE_MS = 55;
/** A dragged picture always keeps this much of itself in sight. */
const KEEP_PX = 48;

interface ZoomOptions {
  /** Size of the picture in its own units; null = nothing to show yet. */
  size: { width: number; height: number } | null;
  /** Another picture starts fitted. */
  picture: unknown;
  /** Largest scale "Fit" may choose. */
  maxFit?: number;
  min?: (fit: number) => number;
  max?: (fit: number) => number;
  /** Where the view is kept, when it has to outlive the component. */
  state?: [ZoomView, (view: ZoomView) => void];
}

/**
 * Wheel and touchpad-pinch zoom towards the pointer, drag to move, double click to
 * fit. The picture is laid out at its real size, so the browser draws it sharp.
 */
export function useZoom<T extends HTMLElement = HTMLDivElement>({ size, picture, maxFit = Infinity, min, max, state }: ZoomOptions) {
  const ref = useRef<T>(null);
  const own = useState<ZoomView>(FIT);
  const [view, setView] = state ?? own;
  const [box, setBox] = useState({ w: 0, h: 0, innerW: 0, innerH: 0 });
  const width = size?.width ?? 1,
    height = size?.height ?? 1;
  const fit = Math.max(0.001, Math.min(box.innerW / width, box.innerH / height, maxFit));
  const least = min?.(fit) ?? fit;
  const most = max?.(fit) ?? fit * MAX_OVER_FIT;
  const scale = view.zoom ?? fit;

  const clamp = (v: ZoomView): ZoomView => {
    const k = v.zoom ?? fit;
    const x = Math.max(0, (width * k + box.w) / 2 - KEEP_PX),
      y = Math.max(0, (height * k + box.h) / 2 - KEEP_PX);
    return { zoom: v.zoom, x: Math.min(x, Math.max(-x, v.x)), y: Math.min(y, Math.max(-y, v.y)) };
  };
  /** `from` at another scale; the point (cx, cy), counted from the middle of the view, stays in place. */
  const zoomed = (from: ZoomView, to: number, cx = 0, cy = 0): ZoomView => {
    const k = from.zoom ?? fit;
    const next = Math.min(most, Math.max(least, to));
    if ((k - fit) * (next - fit) < 0 || (next === fit && least === fit)) return FIT;
    // Smaller than the view: nothing to look for, keep it in the middle.
    if (next < fit) return { zoom: next, x: 0, y: 0 };
    return clamp({ zoom: next, x: cx - ((cx - from.x) * next) / k, y: cy - ((cy - from.y) * next) / k });
  };

  const active = !!size;
  const live = useRef({ active, view, setView, fit, clamp, zoomed });
  useLayoutEffect(() => {
    live.current = { active, view, setView, fit, clamp, zoomed };
  });
  const glide = useRef<{ to: ZoomView; frame: number } | null>(null);
  const stop = () => {
    if (glide.current) cancelAnimationFrame(glide.current.frame);
    glide.current = null;
  };

  const shown = useRef(picture);
  useEffect(() => {
    if (shown.current === picture) return;
    shown.current = picture;
    stop();
    live.current.setView(FIT);
  }, [picture]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) =>
      setBox({ w: el.clientWidth, h: el.clientHeight, innerW: entry.contentRect.width, innerH: entry.contentRect.height }),
    );
    watch.observe(el);

    // All three numbers move in step, which keeps the point under the pointer still on the way.
    const start = (to: ZoomView) => {
      stop();
      let last = performance.now();
      const tick = (now: number) => {
        const { view: at, fit: f, setView: put } = live.current;
        const a = at.zoom ?? f,
          b = to.zoom ?? f;
        if (Math.abs(b / a - 1) < 0.001 && Math.abs(to.x - at.x) < 0.5 && Math.abs(to.y - at.y) < 0.5) {
          glide.current = null;
          put(to);
          return;
        }
        const e = 1 - Math.exp(-Math.max(1, now - last) / GLIDE_MS);
        last = now;
        put({ zoom: a + (b - a) * e, x: at.x + (to.x - at.x) * e, y: at.y + (to.y - at.y) * e });
        glide.current = { to, frame: requestAnimationFrame(tick) };
      };
      glide.current = { to, frame: requestAnimationFrame(tick) };
    };

    const onWheel = (e: WheelEvent) => {
      const { active: on, view: at, fit: f, zoomed: move } = live.current;
      if (!on) return;
      // Neither the page nor the browser zoom may react.
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1);
      if (!delta) return;
      // A touchpad pinch comes as a wheel with Ctrl and small steps.
      const power = e.ctrlKey ? Math.min(25, Math.max(-25, delta)) * 0.01 : Math.min(300, Math.max(-300, delta)) * 0.002;
      const from = glide.current?.to ?? at;
      const r = el.getBoundingClientRect();
      const to = (from.zoom ?? f) * Math.exp(-power);
      start(move(from, to, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2));
    };

    let drag: { id: number; x: number; y: number; view: ZoomView } | null = null;
    const onDown = (e: PointerEvent) => {
      const { active: on, view: at } = live.current;
      if (!on || at.zoom === null || e.button !== 0 || !e.isPrimary) return;
      // The before/after border and the layers of a video have a drag of their own.
      if ((e.target as Element).closest('.divider, [data-drag]')) return;
      stop();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view: at };
      el.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return;
      const { clamp: keep, setView: put } = live.current;
      put(keep({ zoom: drag.view.zoom, x: drag.view.x + e.clientX - drag.x, y: drag.view.y + e.clientY - drag.y }));
    };
    const onUp = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    const onDouble = (e: MouseEvent) => {
      // A mask gets a new point there.
      if ((e.target as Element).closest('[data-drag="mask"]')) return;
      if (live.current.active && live.current.view.zoom !== null) start(FIT);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('dblclick', onDouble);
    return () => {
      stop();
      watch.disconnect();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('dblclick', onDouble);
    };
  }, []);

  const w = width * scale,
    h = height * scale;
  const frame: CSSProperties = { width: w, height: h, left: (box.w - w) / 2 + view.x, top: (box.h - h) / 2 + view.y };
  const zoom = {
    scale,
    isFit: view.zoom === null,
    /** For the element that catches the pointer; the picture goes into a .zoom-frame with the `frame` style. */
    className: `zoom-view${active && view.zoom !== null ? ' is-zoomed' : ''}`,
    frame,
    zoomTo: (to: number) => {
      stop();
      setView(zoomed(view, to));
    },
    reset: () => {
      stop();
      setView(FIT);
    },
  };
  return [ref, zoom] as const;
}
