import { useRef, useState } from 'react';
import { ACCEPT_ATTR } from '../engine/source';
import { useT } from '../i18n';
import type { SaveKind } from '../media/saveSet';
import { useUi } from '../store/ui';
import { PastPictures } from './PastPictures';
import { useLoadFile } from './useLoadFile';
import { Section } from './Panel';

/** Says it plainly when only the first frame of a moving picture is used. */
export function FirstFrameNote() {
  const t = useT();
  const animated = useUi((s) => s.source?.animated);
  if (!animated) return null;
  return (
    <p className="media-warning first-frame" data-testid="first-frame">
      {t('This picture moves, but only its first frame is used here. The movement is kept in GIF Effects, Enhance and the converter.')}
    </p>
  );
}

/** `save`: what a picture of the set is saved as; `firstFrame`: this tab shows only the first frame of a moving picture. */
export function UploadZone({ save, firstFrame = false }: { save?: SaveKind; firstFrame?: boolean }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const loadFile = useLoadFile();
  const source = useUi((s) => s.source);
  const error = useUi((s) => s.loadError);

  return (
    <Section title={t('Image')}>
      <div
        className={`dropzone${over ? ' is-over' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void loadFile(e.dataTransfer.files);
        }}
      >
        <span className="dropzone-title">{t(source ? 'Add pictures' : 'Drop pictures here')}</span>
        <span className="dropzone-sub">{t('or click to choose · PNG, JPG, WebP, AVIF, GIF, TIFF')}</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        multiple
        hidden
        data-testid="file-input"
        onChange={(e) => {
          void loadFile(e.target.files);
          e.target.value = '';
        }}
      />
      {source && (
        <p className="file-info" title={source.name}>
          {source.name}
          <br />
          {source.width} × {source.height}px
        </p>
      )}
      {firstFrame && <FirstFrameNote />}
      {error && <p className="error">{t(error)}</p>}
      <PastPictures kind={save} onPick={(file) => void loadFile(file)} />
    </Section>
  );
}
