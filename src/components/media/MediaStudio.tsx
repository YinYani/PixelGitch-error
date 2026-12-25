import { useT, type TextKey } from '../../i18n';
import { sendTo } from '../../media/image';
import { useMedia, type MediaTab } from '../../store/media';
import { useUi } from '../../store/ui';
import { UploadZone } from '../UploadZone';
import { useLoadFile } from '../useLoadFile';
import { ConvertStage, ConvertTab } from './ConvertTab';
import { EnhanceStage, EnhanceTab } from './EnhanceTab';
import { FfmpegStage } from './FfmpegStage';
import { FfmpegTab } from './FfmpegTab';
import { Button } from '../Button';
import { Tabs } from '../Tabs';
import { Section } from '../Panel';

const TABS: { id: MediaTab; label: TextKey }[] = [
  { id: 'convert', label: 'Convert' },
  { id: 'enhance', label: 'Enhance' },
  { id: 'ffmpeg', label: 'FFmpeg Tools' },
];

export default function MediaStudio() {
  const t = useT();
  const tab = useMedia((m) => m.tab);
  const setMedia = useMedia((m) => m.set);
  const source = useUi((s) => s.source);
  const loadFile = useLoadFile();
  return (
    <main className="media-studio" data-testid="media-studio">
      <aside className="panel media-panel">
        <Tabs
          className="bg-tabs"
          label={t('Media Studio')}
          value={tab}
          items={TABS.map((x) => ({ id: x.id, label: t(x.label) }))}
          onChange={(next) => setMedia({ tab: next })}
        />
        {tab !== 'ffmpeg' && <UploadZone save={tab === 'convert' ? 'convert' : undefined} />}
        {tab !== 'ffmpeg' && source?.parent && (
          <Section>
            <Button small className="media-original" onClick={() => void sendTo(source.parent!)}>
              {t('Back to the original')}
            </Button>
          </Section>
        )}
        {tab === 'convert' ? (
          <ConvertTab source={source} />
        ) : tab === 'enhance' ? (
          <EnhanceTab source={source} />
        ) : (
          <FfmpegTab source={source} />
        )}
        <p className="hint media-licences">
          {t('Everything is done on your device; files are not sent anywhere.')}{' '}
          <a href={`${import.meta.env.BASE_URL}licenses/THIRD-PARTY-NOTICES.txt`} target="_blank" rel="noreferrer">
            {t('Licences')}
          </a>
        </p>
      </aside>
      <div
        className="media-stage"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (tab !== 'ffmpeg') void loadFile(e.dataTransfer.files);
        }}
      >
        {tab === 'ffmpeg' ? (
          <FfmpegStage />
        ) : !source ? (
          <div className="empty">
            <p className="empty-title">{t('No image yet')}</p>
            <p>{t('Drop a picture here.')}</p>
          </div>
        ) : tab === 'convert' ? (
          <ConvertStage source={source} />
        ) : (
          <EnhanceStage source={source} />
        )}
      </div>
    </main>
  );
}
