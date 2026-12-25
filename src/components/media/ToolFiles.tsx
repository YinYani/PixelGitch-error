import { useRef } from 'react';
import { useT } from '../../i18n';
import type { ToolId } from '../../media/ffmpegArgs';
import { openImage } from '../../media/image';
import { useMedia } from '../../store/media';
import { usePictures } from '../../store/pictures';
import type { SourceImage } from '../../store/ui';
import { PastPictures } from '../PastPictures';
import { formatBytes } from './shared';

/** A long row of video frames must not push every other picture out. */
const KEPT_AT_ONCE = 6;
const TAKES_PICTURES: ToolId[] = ['picture', 'sequence'];
const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** Pictures added here join the set too. */
async function keep(list: File[]) {
  for (const f of list.slice(0, KEPT_AT_ONCE)) {
    await openImage(f, f.name).then(
      (image) => usePictures.getState().remember(image),
      () => {
        // Not a picture this app can show.
      },
    );
  }
}

/** The files a tool works with: adding, ordering and removing them. */
export function ToolFiles({ source, accept, many = false }: { source: SourceImage | null; accept: string; many?: boolean }) {
  const t = useT();
  const tool = useMedia((m) => m.tools.tool);
  const files = useMedia((m) => m.files);
  const input = useRef<HTMLInputElement>(null);
  const change = (next: File[]) => useMedia.getState().set({ files: next, made: [] });

  const add = (list: FileList | File[]) => {
    const next = [...list];
    if (!next.length) return;
    const all = [...files, ...next];
    if (!many) change([next[0]]);
    else change(tool === 'sequence' ? all.sort(byName) : all);
    if (TAKES_PICTURES.includes(tool)) void keep(next);
  };
  const addCurrent = ({ original, name, format }: SourceImage) =>
    add([new File([original], name.includes('.') ? name : `${name}.${format}`)]);
  const moveUp = (i: number) => {
    const next = [...files];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    change(next);
  };

  return (
    <>
      <div
        className="dropzone"
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          add(e.dataTransfer.files);
        }}
      >
        <span className="dropzone-title">{t(many ? 'Drop files here' : 'Drop a file here')}</span>
        <span className="dropzone-sub">{t('or click to choose')}</span>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        multiple={many}
        accept={accept}
        data-testid="ffmpeg-input"
        onChange={(e) => {
          add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {tool === 'picture' && source && (
        <button type="button" className="btn btn-small media-current" onClick={() => addCurrent(source)}>
          {t('Take the current picture')}
        </button>
      )}
      {TAKES_PICTURES.includes(tool) && <PastPictures onPick={(f) => add([f])} />}
      {files.length > 0 && (
        <ul className="media-files">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span title={f.name}>{f.name}</span>
              <small>{formatBytes(f.size)}</small>
              {tool === 'join' && i > 0 && (
                <button type="button" className="btn btn-small" aria-label={`${t('Move earlier')}: ${f.name}`} onClick={() => moveUp(i)}>
                  ↑
                </button>
              )}
              <button
                type="button"
                className="btn btn-small"
                aria-label={`${t('Delete')}: ${f.name}`}
                onClick={() => change(files.filter((_, k) => k !== i))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
