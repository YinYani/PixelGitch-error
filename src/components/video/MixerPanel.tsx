import { useEffect, useRef } from 'react';
import { useT, type TextKey } from '../../i18n';
import { currentComp, useVideo } from '../../store/video';
import { canSound, isSoundSolo, type Track } from '../../video/model';
import { setTrackSound } from '../../video/soundEdit';
import { peaksOf } from '../../video/soundOut';
import { Section } from '../Panel';
import { Slider } from '../Slider';
import { trackNames } from './trackNames';

const LOUD = { min: 0, max: 200, defaultValue: 100 };
/** The quietest sound the meter shows, dB. */
const FLOOR = -48;

/** Loudness of the tracks and of everything together. */
export function MixerPanel() {
  const t = useT();
  const comp = useVideo(currentComp);
  const project = useVideo((s) => s.project);
  const { editComp, setTrack } = useVideo.getState();
  const names = trackNames(comp);
  const tracks = comp.tracks.filter((x) => x.kind === 'sound' || comp.layers.some((l) => l.trackId === x.id && canSound(project, l)));
  const flag = (x: Track, text: string, on: boolean, label: TextKey, act: () => void) => (
    <button type="button" className={`vt-flag${on ? ' is-on' : ''}`} aria-pressed={on} title={t(label)} aria-label={`${t(label)}: ${names.get(x.id)}`} onClick={act}>
      {text}
    </button>
  );
  if (!tracks.length) {
    return (
      <Section title={t('Sound')}>
        <p className="hint">{t('Tracks with sound will appear here.')}</p>
      </Section>
    );
  }
  return (
    <Section title={t('Sound')} data-testid="mixer">
      {tracks.map((x) => {
        const sound = x.kind === 'sound';
        const off = sound ? x.hidden : !!x.silent;
        const solo = isSoundSolo(x);
        const loud = (volume: number) => editComp((c) => setTrackSound(c, x.id, { volume }), `sound:${x.id}`);
        return (
          <div key={x.id} className="vm-track" data-mixer={names.get(x.id)}>
            <Slider label={names.get(x.id)!} value={x.volume ?? 100} {...LOUD} resetLabel={t('Reset parameter')} onReset={() => loud(100)} onChange={loud} />
            <div className="vm-flags">
              {flag(x, 'M', off, 'Mute the track', () =>
                sound ? setTrack(x.id, { hidden: !off }) : editComp((c) => setTrackSound(c, x.id, { silent: !off })),
              )}
              {flag(x, 'S', solo, 'Hear only this track', () =>
                sound ? setTrack(x.id, { solo: !solo }) : editComp((c) => setTrackSound(c, x.id, { soundSolo: !solo })),
              )}
              <Meter bus={x.id} />
            </div>
          </div>
        );
      })}
      <div className="vm-track" data-mixer="all">
        <Slider
          label={t('Everything together')}
          value={comp.volume ?? 100}
          {...LOUD}
          resetLabel={t('Reset parameter')}
          onReset={() => editComp((c) => ({ ...c, volume: 100 }))}
          onChange={(volume) => editComp((c) => ({ ...c, volume }), 'sound:all')}
        />
        <div className="vm-flags">
          <Meter />
        </div>
      </div>
      <p className="hint">{t('Red means too loud: such places are made quieter by themselves.')}</p>
    </Section>
  );
}

/** Left and right side; it moves while the composition plays. */
function Meter({ bus }: { bus?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const playing = useVideo((s) => s.playing);
  useEffect(() => {
    const show = (peaks: readonly number[]) =>
      peaks.forEach((peak, i) => {
        const bar = el.current!.children[i] as HTMLElement;
        const share = Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak || 1e-9)) / FLOOR));
        bar.style.setProperty('--peak', share.toFixed(3));
        bar.classList.toggle('is-over', peak > 1);
      });
    if (!playing) return show([0, 0]);
    let id = 0;
    const look = () => {
      show(peaksOf(bus) ?? [0, 0]);
      id = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(id);
  }, [bus, playing]);
  return (
    <div ref={el} className="vm-meter" aria-hidden>
      <i />
      <i />
    </div>
  );
}
