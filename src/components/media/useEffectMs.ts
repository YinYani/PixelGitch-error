import { useEffect, useState } from 'react';
import { Pool } from '../../gif/pool';
import { readPixels } from '../../engine/source';
import type { EffectsPlan } from '../../media/effectsFilm';
import type { SourceImage } from '../../store/ui';

/** Long side of the small picture the effects are timed on. */
const SAMPLE_SIDE = 480;

/** How long all the effects of `plan` take on one pixel, in ms; null while it is not known. */
export function useEffectMs(source: SourceImage | null, plan: EffectsPlan | null): number | null {
  const key = plan && JSON.stringify([plan.layers, plan.seed]);
  const [known, setKnown] = useState<{ of: SourceImage; key: string; ms: number } | null>(null);
  useEffect(() => {
    if (!source || !plan || !key) return;
    let live = true;
    const pool = new Pool();
    const { layers, seed } = plan;
    const time = async () => {
      const base = readPixels(source.image, SAMPLE_SIDE);
      const draw = (t: number) => pool.one('frame', { base, layers, seed, t });
      // The first frame also starts the worker, so it does not count.
      await draw(0);
      const since = performance.now();
      await draw(0.4);
      if (live) setKnown({ of: source, key, ms: (performance.now() - since) / (base.width * base.height) });
    };
    // Without an estimate the button still works.
    time()
      .catch(() => {})
      .finally(() => pool.close());
    return () => {
      live = false;
      pool.close();
    };
  }, [source, key]);
  return known && known.of === source && known.key === key ? known.ms : null;
}
