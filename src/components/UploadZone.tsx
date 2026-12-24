import { useRef, useState } from 'react';
import { ACCEPT_ATTR } from '../engine/source';
import { useT } from '../i18n';
import { useUi } from '../store/ui';
import { useLoadFile } from './useLoadFile';

export function UploadZone() {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const loadFile = useLoadFile();
  const source = useUi((s) => s.source);
  const error = useUi((s) => s.loadError);

  return (
    <section className="panel-section">
      <h2>{t('Image')}</h2>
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
          loadFile(e.dataTransfer.files[0]);
        }}
      >
        <span className="dropzone-title">{t(source ? 'Replace image' : 'Drop image here')}</span>
        <span className="dropzone-sub">{t('or click to choose · PNG, JPG, WebP, AVIF, GIF, TIFF')}</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        hidden
        data-testid="file-input"
        onChange={(e) => {
          loadFile(e.target.files?.[0]);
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
      {error && <p className="error">{t(error)}</p>}
    </section>
  );
}
