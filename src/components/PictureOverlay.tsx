import { useT } from '../i18n';
import { useUi } from '../store/ui';

/** Where the picture goes on a background of w × h: centred, whole, at the chosen size. */
function overlayRect(w: number, h: number, pw: number, ph: number, size: number) {
  const k = Math.min(w / pw, h / ph) * (size / 100);
  return { x: (w - pw * k) / 2, y: (h - ph * k) / 2, w: pw * k, h: ph * k };
}

/** Lays the loaded picture, at full quality, over a finished background. */
export function drawOverlay(canvas: HTMLCanvasElement): void {
  const { source, overlay, overlaySize } = useUi.getState();
  if (!source || !overlay) return;
  const r = overlayRect(canvas.width, canvas.height, source.width, source.height, overlaySize);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.image, r.x, r.y, r.w, r.h);
}

/** The same picture shown over a preview of w × h; the generator itself is not touched. */
export function OverlayLayer({ width, height }: { width: number; height: number }) {
  const { source, overlay, overlaySize } = useUi();
  if (!overlay || !source) return null;
  const r = overlayRect(width, height, source.width, source.height, overlaySize);
  return (
    <img
      className="overlay-picture"
      data-testid="overlay-picture"
      src={source.image.src}
      alt=""
      style={{
        left: `${(r.x / width) * 100}%`,
        top: `${(r.y / height) * 100}%`,
        width: `${(r.w / width) * 100}%`,
        height: `${(r.h / height) * 100}%`,
      }}
    />
  );
}

export function OverlayControl() {
  const t = useT();
  const { source, overlay, overlaySize, set } = useUi();
  if (!source) return null;
  return (
    <section className="panel-section overlay-control">
      <label className="check">
        <input type="checkbox" checked={overlay} onChange={(e) => set({ overlay: e.target.checked })} />
        {t('Put my picture on top')}
      </label>
      {overlay && (
        <label className="bg-field">
          <span>
            {t('Picture size, %')} {overlaySize}
          </span>
          <input
            type="range"
            min={10}
            max={100}
            value={overlaySize}
            aria-label={t('Picture size, %')}
            onChange={(e) => set({ overlaySize: Number(e.target.value) })}
          />
        </label>
      )}
    </section>
  );
}
