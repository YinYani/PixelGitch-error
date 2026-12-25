import { useDeferredValue, useMemo, useRef } from 'react';
import { fitSpeed } from '../gif/layers';
import { frameCount, useGif } from '../store/gif';
import { EffectList } from './gif/EffectList';
import { ExportPanel } from './gif/ExportPanel';
import { LayerSettings } from './gif/LayerSettings';
import { LayerStack } from './gif/LayerStack';
import { Player } from './gif/Player';
import { useGifPreview } from './gif/useGifPreview';
import { useGifSource } from './gif/useGifSource';

export function GifStudio() {
  const settings = useGif((s) => s.settings);
  const count = frameCount(settings);
  const [source, reading] = useGifSource(useDeferredValue(settings.longSide));
  const wanted = useGif((s) => s.layers);
  const layers = useMemo(() => fitSpeed(wanted, count), [wanted, count]);
  const at = useRef<number | null>(null);
  const [preview, frameOf] = useGifPreview(source, layers, count, at);
  return (
    <main className="gif-studio" data-testid="gif-studio">
      <EffectList />
      <Player source={source} reading={reading} preview={preview} frameOf={frameOf} count={count} at={at} />
      <aside className="panel gif-side">
        <ExportPanel source={source} reading={reading} preview={preview} layers={layers} />
        <LayerStack checks={preview.checks} />
        <LayerSettings checks={preview.checks} layers={layers} count={count} />
      </aside>
    </main>
  );
}
