import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { currentComp, useVideo } from '../../store/video';
import { longestFade } from '../../video/loudness';
import type { Layer } from '../../video/model';
import { detachSound, setFade } from '../../video/soundEdit';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Toggle } from '../Toggle';

/** Sound of the selected layers; `loudness` are the fields of the animated values. Fades belong to one layer. */
export function SoundSection({ layer, alone, loudness }: { layer: Layer; alone: boolean; loudness: ReactNode }) {
  const t = useT();
  const comp = useVideo(currentComp);
  const { setLayers, editLayer, select } = useVideo.getState();
  const fade = (end: 'fadeIn' | 'fadeOut') => (
    <NumberField
      label={t(end === 'fadeIn' ? 'Fade in, s' : 'Fade out, s')}
      value={layer[end] ?? 0}
      min={0}
      max={longestFade(comp, layer, end)}
      step={0.1}
      onChange={(s) => editLayer(layer.id, (_, c, l) => setFade(c, l, end, s), `${end}:${layer.id}`)}
    />
  );
  return (
    <Section title={t('Sound')}>
      {loudness}
      {alone && layer.freeze === undefined && (
        <div className="media-pair">
          {fade('fadeIn')}
          {fade('fadeOut')}
        </div>
      )}
      <Toggle checked={layer.muted} onChange={(e) => setLayers({ muted: e.target.checked })}>
        {t('Without sound')}
      </Toggle>
      {alone && layer.kind === 'video' && !layer.muted && layer.freeze === undefined && (
        <Button
          small
          icon="sound"
          onClick={() => {
            let made = '';
            editLayer(layer.id, (_, c, l) => {
              const done = detachSound(c, l);
              made = done.made;
              return done.comp;
            });
            if (made) select(made);
          }}
        >
          {t('Sound to its own track')}
        </Button>
      )}
    </Section>
  );
}
