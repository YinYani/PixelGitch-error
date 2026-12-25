import { useState } from 'react';
import { downloadBlob } from '../../engine/export';
import { useT } from '../../i18n';
import type { OutputFile } from '../../media/ffmpeg';
import { openImage } from '../../media/image';
import { zip } from '../../media/metadata';
import { baseName, fileBlob, frameName, resultName } from '../../media/toolFiles';
import { useMedia } from '../../store/media';
import { usePictures } from '../../store/pictures';
import { formatBytes } from './shared';
import { Button } from '../Button';
import { Section } from '../Panel';

/** More frames than this would push the other pictures out of the set. */
const FRAMES_ADDED = 30;
async function addFrames(made: OutputFile[], files: File[]) {
  let after: string | undefined;
  for (const f of made.slice(0, FRAMES_ADDED)) {
    const image = await openImage(fileBlob(f), frameName(f, files)).catch(() => null);
    if (image) after = await usePictures.getState().remember(image, after);
  }
}

/** Saves what a tool has made: one file, or many frames together. */
export function ToolResults() {
  const t = useT();
  const { files, made } = useMedia();
  const [added, setAdded] = useState<OutputFile[] | null>(null);
  const bytes = made.reduce((n, f) => n + f.data.length, 0);
  const many = made.length > 1;
  const download = () =>
    many
      ? downloadBlob(new Blob([zip(made)], { type: 'application/zip' }), `${baseName(files)}-frames.zip`)
      : downloadBlob(fileBlob(made[0]), resultName(made[0], files));
  const addAll = () => {
    setAdded(made);
    void addFrames(made, files);
  };
  return (
    <Section className="media-actions" data-testid="ffmpeg-result" data-count={made.length} data-bytes={bytes}>
      <p className="hint">
        {many ? `${t('Pictures')}: ${made.length}, ` : ''}
        {formatBytes(bytes)}
      </p>
      <Button look="accent" className="media-download" onClick={download}>
        {t(many ? 'Download all (ZIP)' : 'Download')}
      </Button>
      {many && (
        <>
          <Button small className="media-add-all" disabled={added === made} onClick={addAll}>
            {t(added === made ? 'Added to “My pictures”' : 'Add to “My pictures”')}
          </Button>
          {made.length > FRAMES_ADDED && (
            <p className="hint">
              {t('Only the first ones are added:')} {FRAMES_ADDED}
            </p>
          )}
          <p className="hint">{t('Press a frame to use it, or ↓ to save it alone. The others stay.')}</p>
        </>
      )}
    </Section>
  );
}
