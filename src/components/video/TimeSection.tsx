import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { useVideo } from '../../store/video';
import { layerEnd } from '../../video/edit';
import { limitsOf } from '../../video/keys';
import type { Layer, Project } from '../../video/model';
import { freezeFrame, setLoop, setRemap, setSpeed, SPEED_LIMITS } from '../../video/retime';
import { isRemapped } from '../../video/time';
import { Button } from '../Button';
import { NumberField } from '../media/shared';
import { Section } from '../Panel';
import { Toggle } from '../Toggle';
import { LateNumber } from './LateNumber';

const SPEEDS = [25, 50, 100, 200, 400];

/** Speed and direction of one layer; `moment` is the field of its animated time. */
export function TimeSection({ project, layer, moment }: { project: Project; layer: Layer; moment: ReactNode }) {
  const t = useT();
  const under = useVideo((s) => s.frame >= layer.start && s.frame < layerEnd(layer));
  const { editLayer, set } = useVideo.getState();
  const remapped = isRemapped(layer);
  const speed = (layer.speed ?? 1) * 100;
  const change = (patch: Partial<Layer>, key?: string) =>
    editLayer(layer.id, (_, c, l) => ({ ...c, layers: c.layers.map((x) => (x === l ? { ...l, ...patch } : x)) }), key);
  const faster = (percent: number) => editLayer(layer.id, (p, c, l) => setSpeed(p, c, l, percent / 100));

  if (layer.freeze !== undefined) {
    return (
      <Section title={t('Freeze frame')}>
        <NumberField
          label={t('Moment of the source, s')}
          value={layer.freeze}
          {...limitsOf(project, layer, 'time')}
          step={0.01}
          onChange={(freeze) => change({ freeze }, `freeze:${layer.id}`)}
        />
        <p className="hint">{t('Drag the ends of the layer to change how long it stands.')}</p>
      </Section>
    );
  }
  return (
    <Section title={t('Speed and time')}>
      {remapped ? (
        moment
      ) : (
        <>
          <label className="bg-field gif-number">
            <span>{t('Speed, %')}</span>
            <LateNumber label={t('Speed, %')} value={speed} min={SPEED_LIMITS.min * 100} max={SPEED_LIMITS.max * 100} onCommit={faster} />
          </label>
          <div className="tabs-chips">
            {SPEEDS.map((x) => (
              <Button key={x} small active={Math.abs(speed - x) < 0.01} onClick={() => faster(x)}>
                {x}%
              </Button>
            ))}
          </div>
          <Toggle checked={!!layer.reverse} onChange={(e) => change({ reverse: e.target.checked || undefined })}>
            {t('Backwards')}
          </Toggle>
          {layer.kind !== 'gif' && (
            <Toggle checked={!!layer.loop} onChange={(e) => editLayer(layer.id, (p, c, l) => setLoop(p, c, l, e.target.checked))}>
              {t('Repeat')}
            </Toggle>
          )}
          {layer.loop && <p className="hint">{t('Drag the end of the layer to repeat it longer.')}</p>}
        </>
      )}
      <Toggle
        checked={remapped}
        onChange={(e) => {
          const on = e.target.checked;
          editLayer(layer.id, (p, c, l) => setRemap(p, c, l, on));
          if (on) set({ view: 'curves', keys: [] });
        }}
      >
        {t('Time remapping')}
      </Toggle>
      {remapped && <p className="hint">{t('Keys say which moment of the source is shown. Move them on the timeline.')}</p>}
      <Button
        small
        icon="pause"
        disabled={!under}
        onClick={() => {
          const s = useVideo.getState();
          let made = '';
          editLayer(layer.id, (p, c, l) => {
            const done = freezeFrame(p, c, l, s.frame);
            if (done) made = done.made;
            return done?.comp ?? c;
          });
          if (made) s.select(made);
        }}
      >
        {t('Freeze this frame')}
      </Button>
    </Section>
  );
}
