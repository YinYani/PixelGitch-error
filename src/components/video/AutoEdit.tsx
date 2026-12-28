import { useT, type TextKey } from '../../i18n';
import { AUTO_SECONDS, useAutoEdit } from '../../store/autoEdit';
import { useVideo } from '../../store/video';
import { autoEdit, canShow } from '../../video/auto/run';
import { STYLES, type StyleId } from '../../video/auto/styles';
import { Button } from '../Button';
import type { useWork } from '../media/shared';
import { Section } from '../Panel';
import { Tabs } from '../Tabs';

const STYLE_NAMES: Record<StyleId, TextKey> = { calm: 'Calm', glitch: 'Glitch', chaos: 'Chaos' };

/** Makes a random montage of all files in the library. */
export function AutoEdit({ work }: { work: ReturnType<typeof useWork> }) {
  const t = useT();
  const assets = useVideo((s) => s.project.assets);
  const { seconds, style, music: chosen, set } = useAutoEdit();
  const sounds = assets.filter((a) => a.kind === 'audio');
  const music = chosen === null ? undefined : (sounds.find((a) => a.id === chosen) ?? sounds[0]);
  const empty = !assets.some(canShow);
  const make = () =>
    void work.run((signal, show) =>
      autoEdit({ music, seconds, style, flash: t('Flash') }, signal, (value) => show({ label: 'Looking at the videos', value })),
    );
  return (
    <Section title={t('Auto Edit')} data-testid="auto-edit">
      <div className="auto-edit">
        <span>{t('Length, s')}</span>
        <Tabs label={t('Length, s')} data="seconds" value={seconds} items={AUTO_SECONDS.map((s) => ({ id: s, label: s }))} onChange={(next) => set({ seconds: next })} />
        <span>{t('Style')}</span>
        <Tabs label={t('Style')} data="style" value={style} items={STYLES.map((s) => ({ id: s, label: t(STYLE_NAMES[s]) }))} onChange={(next) => set({ style: next })} />
        {sounds.length > 0 && (
          <label className="bg-field">
            <span>{t('Music')}</span>
            <select aria-label={t('Music')} value={music?.id ?? ''} onChange={(e) => set({ music: e.target.value || null })}>
              <option value="">{t('None')}</option>
              {sounds.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button look="accent" data-auto="make" disabled={empty || !!work.work} title={t('Makes a random montage. Press again for another one.')} onClick={make}>
          {t('Auto Edit')}
        </Button>
        {empty && <p className="hint">{t('Add videos or pictures first.')}</p>}
      </div>
    </Section>
  );
}
