import { useMemo, useState, type ComponentProps } from 'react';
import { downloadBlob } from '../../engine/export';
import { useT } from '../../i18n';
import type { OutputFile } from '../../media/ffmpeg';
import { fileBlob, frameName, mediaKind } from '../../media/toolFiles';
import { useMedia } from '../../store/media';
import { useZoom } from '../useZoom';
import { useObjectUrl } from './shared';
import { Button } from '../Button';

function PictureView(props: ComponentProps<'img'>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [zoomRef, zoom] = useZoom({ size, picture: props.src });
  const magnified = !zoom.isFit && zoom.scale * (window.devicePixelRatio || 1) >= 2;
  return (
    <div
      ref={zoomRef}
      className={`media-picture ${zoom.className}`}
      style={size ? { aspectRatio: `${size.width} / ${size.height}` } : undefined}
    >
      <div className={`zoom-frame${magnified ? ' is-magnified' : ''}`} style={zoom.frame}>
        <img
          {...props}
          draggable={false}
          onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth || 1, height: e.currentTarget.naturalHeight || 1 })}
        />
      </div>
    </div>
  );
}

function MediaPlayer({ blob, name, test }: { blob: Blob; name: string; test: string }) {
  const t = useT();
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState<Blob | null>(null);
  if (!url) return null;
  const kind = mediaKind(blob, name);
  if (failed === blob) return <p className="hint">{t('The browser cannot show this format, but the file is fine.')}</p>;
  const shared = { src: url, 'data-testid': test, onError: () => setFailed(blob) };
  if (kind === 'image') return <PictureView {...shared} alt={name} />;
  if (kind === 'audio') return <audio {...shared} controls />;
  return <video {...shared} controls playsInline />;
}

function FrameThumb({ file, chosen, onPick, onSave }: { file: OutputFile; chosen: boolean; onPick: () => void; onSave: () => void }) {
  const t = useT();
  const blob = useMemo(() => fileBlob(file), [file]);
  const url = useObjectUrl(blob);
  return (
    <div className={`media-thumb-box${chosen ? ' is-chosen' : ''}`}>
      <button type="button" className="media-thumb" aria-label={file.name} aria-pressed={chosen} onClick={onPick}>
        {url && <img src={url} alt="" loading="lazy" />}
      </button>
      <button
        type="button"
        className="past-remove past-save"
        title={t('Save this one')}
        aria-label={`${t('Save this one')}: ${file.name}`}
        onClick={onSave}
      >
        ↓
      </button>
    </div>
  );
}

const FRAMES_SHOWN = 60;

export function FfmpegStage() {
  const t = useT();
  const { files, made, tools, chosen, set } = useMedia();
  const [more, setMore] = useState<{ made: OutputFile[]; shown: number } | null>(null);
  const shown = more?.made === made ? more.shown : FRAMES_SHOWN;
  const result = useMemo(() => (made.length === 1 ? fileBlob(made[0]) : null), [made]);
  if (!files.length) {
    return (
      <div className="empty">
        <p className="empty-title">{t('No file yet')}</p>
        <p>{t('Choose what to do, then add a file. Everything stays on your device.')}</p>
      </div>
    );
  }
  return (
    <div className="media-players">
      {made.length > 1 ? (
        <div className="media-thumbs" data-testid="ffmpeg-frames">
          {made.slice(0, shown).map((f) => (
            <FrameThumb
              key={f.name}
              file={f}
              chosen={f === chosen}
              onPick={() => set({ chosen: f === chosen ? null : f })}
              onSave={() => downloadBlob(fileBlob(f), frameName(f, files))}
            />
          ))}
          {made.length > shown && (
            <Button small className="media-more" onClick={() => setMore({ made, shown: shown + FRAMES_SHOWN })}>
              {t('Show more')} ({shown} / {made.length})
            </Button>
          )}
        </div>
      ) : (
        <>
          <figure>
            <figcaption>
              {t('Original')}
              {files.length > 1 ? ` 1 / ${files.length}` : ''}
            </figcaption>
            <MediaPlayer blob={files[0]} name={files[0].name} test="ffmpeg-before" />
          </figure>
          {result && (
            <figure>
              <figcaption>{t('Result')}</figcaption>
              <MediaPlayer key={`${tools.tool}-${made[0].name}`} blob={result} name={made[0].name} test="ffmpeg-after" />
            </figure>
          )}
        </>
      )}
    </div>
  );
}
