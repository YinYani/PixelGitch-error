import { useRef } from 'react';
import { CURVE_MULTIPLIER_MAX, CURVE_MULTIPLIER_MIN, evaluateCurve, type CurvePoint } from '../engine/curves';

const W = 220;
const H = 104;
const PAD_X = 10;
const PAD_Y = 8;
const MIN_Y = CURVE_MULTIPLIER_MIN;
const MAX_Y = CURVE_MULTIPLIER_MAX;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function toPx(x: number): number {
  return PAD_X + clamp(x, 0, 1) * (W - PAD_X * 2);
}
function toPy(y: number): number {
  return PAD_Y + (1 - (clamp(y, MIN_Y, MAX_Y) - MIN_Y) / (MAX_Y - MIN_Y)) * (H - PAD_Y * 2);
}
function fromPx(px: number): number {
  return clamp((px - PAD_X) / (W - PAD_X * 2), 0, 1);
}
function fromPy(py: number): number {
  return clamp(MIN_Y + (1 - (py - PAD_Y) / (H - PAD_Y * 2)) * (MAX_Y - MIN_Y), MIN_Y, MAX_Y);
}

function graphToLocal(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = svg.getBoundingClientRect();
  const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
  const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * H;
  return { x: fromPx(sx), y: fromPy(sy) };
}

interface CurveGraphProps {
  points: CurvePoint[];
  onChange: (points: CurvePoint[]) => void;
}

/** Small editable coefficient-vs-h graph: drag points, double-click to add, right-click to remove. */
export function CurveGraph({ points, onChange }: CurveGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ index: number; pointerId: number } | null>(null);

  const samples: string[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    samples.push(`${toPx(x).toFixed(2)},${toPy(evaluateCurve(points, x)).toFixed(2)}`);
  }

  const movePoint = (index: number, x: number, y: number) => {
    const next = points.map((p) => ({ ...p }));
    const prev = index > 0 ? next[index - 1].x + 0.02 : 0;
    const after = index < next.length - 1 ? next[index + 1].x - 0.02 : 1;
    next[index].x = index === 0 ? 0 : index === next.length - 1 ? 1 : clamp(x, prev, after);
    next[index].y = clamp(y, MIN_Y, MAX_Y);
    onChange(next);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const svg = svgRef.current;
    if (!drag || !svg || drag.pointerId !== e.pointerId) return;
    const { x, y } = graphToLocal(svg, e.clientX, e.clientY);
    movePoint(drag.index, x, y);
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
  };

  return (
    <svg
      ref={svgRef}
      className="curve-graph"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Hybrid Distortion coefficient curve"
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => {
        if (points.length >= 8) return;
        const svg = svgRef.current;
        if (!svg) return;
        const { x, y } = graphToLocal(svg, e.clientX, e.clientY);
        const nx = clamp(x, 0.03, 0.97);
        const next = [...points.map((p) => ({ ...p })), { x: nx, y }].sort((a, b) => a.x - b.x);
        onChange(next);
      }}
    >
      <rect className="curve-bg" x="0" y="0" width={W} height={H} rx="6" />
      <line className="curve-baseline" x1={PAD_X} x2={W - PAD_X} y1={toPy(1)} y2={toPy(1)} />
      <line className="curve-axis" x1={PAD_X} x2={W - PAD_X} y1={H - PAD_Y} y2={H - PAD_Y} />
      <polyline className="curve-line" points={samples.join(' ')} />
      {points.map((p, i) => (
        <circle
          key={i}
          className="curve-point"
          data-index={i}
          cx={toPx(p.x)}
          cy={toPy(p.y)}
          r="4.5"
          onPointerDown={(e) => {
            e.preventDefault();
            dragRef.current = { index: i, pointerId: e.pointerId };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (points.length <= 2 || i === 0 || i === points.length - 1) return;
            onChange(points.filter((_, idx) => idx !== i).map((q) => ({ ...q })));
          }}
        />
      ))}
    </svg>
  );
}
