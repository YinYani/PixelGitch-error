/** The border between "before" and "after", dragged across its parent. */
export function SplitDivider({ split, onSplit }: { split: number; onSplit: (split: number) => void }) {
  return (
    <div
      className="divider"
      style={{ left: `${split}%` }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        onSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
      }}
    />
  );
}
