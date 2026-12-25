/** Glass that shows a light under the pointer; the look is in styles/glass.css. */
const SURFACES =
  '.topbar, .panel, .toolbar, .gif-controls, .media-zoom, .dropzone, .effect, .category, .preset, .preset-btn, .gif-layer, .bg-history-restore, .btn';
/** A card and the panel around it. */
const DEPTH = 2;
/** Movements without an end: they stop while they are out of sight. */
const ENDLESS = ['breathe', 'float', 'rainbow'];

function followPointer() {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let last: PointerEvent;
  const paint = () => {
    frame = 0;
    const lit: { style: CSSStyleDeclaration; x: number; y: number }[] = [];
    let at = (last.target as Element).closest<HTMLElement>(SURFACES);
    for (let n = 0; at && n < DEPTH; n++) {
      const box = at.getBoundingClientRect();
      lit.push({ style: at.style, x: last.clientX - box.left, y: last.clientY - box.top });
      at = at.parentElement?.closest<HTMLElement>(SURFACES) ?? null;
    }
    for (const { style, x, y } of lit) {
      style.setProperty('--mx', `${Math.round(x)}px`);
      style.setProperty('--my', `${Math.round(y)}px`);
    }
  };
  document.addEventListener(
    'pointermove',
    (e) => {
      // Nothing extra while something is dragged, and none for a finger.
      if (e.pointerType === 'touch' || e.buttons || still.matches) return;
      last = e;
      frame ||= requestAnimationFrame(paint);
    },
    { passive: true },
  );
}

function restOutOfSight() {
  const seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) target.toggleAttribute('data-away', !isIntersecting);
  });
  document.addEventListener('animationstart', (e) => {
    if (ENDLESS.includes(e.animationName)) seen.observe(e.target as Element);
  });
  document.addEventListener('animationcancel', (e) => {
    if (!ENDLESS.includes(e.animationName)) return;
    const el = e.target as Element;
    seen.unobserve(el);
    el.removeAttribute('data-away');
  });
}

/** Works beside React: it only sets two CSS values and one attribute, so nothing is rendered again. */
export function startLiquidLight() {
  followPointer();
  restOutOfSight();
}
