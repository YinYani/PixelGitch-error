import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { downloadBlob } from '../../engine/export';
import { useT, type TextKey } from '../../i18n';
import { lastLoad, runFfmpeg, type OutputFile } from '../../media/ffmpeg';
import {
  AUDIO_FORMATS,
  defaultFilters,
  defaultTools,
  planTool,
  STILL_FORMATS,
  VIDEO_FORMATS,
  type Filters,
  type Look,
  type ToolId,
  type ToolSettings,
} from '../../media/ffmpegArgs';
import { openImage } from '../../media/image';
import { zip } from '../../media/metadata';
import { sniff } from '../../media/sniff';
import { useMedia } from '../../store/media';
import type { SourceImage } from '../../store/ui';
import { Slider } from '../Slider';
import { useZoom } from '../useZoom';
import { formatBytes, NumberField, ResultActions, useObjectUrl, useWork, WorkStatus } from './shared';
import { STAGE_LABELS } from './stages';

const TOOLS: { id: ToolId; label: TextKey; about: TextKey; accept: string; many?: boolean }[] = [
  {
    id: 'video',
    label: 'Change a video',
    about: 'Another format, size, speed of frames, or a part of it.',
    accept: 'video/*,.mkv,.avi,.mov,.gif',
  },
  { id: 'frames', label: 'Pictures from a video', about: 'Saves frames of a video as pictures.', accept: 'video/*,.mkv,.avi,.mov,.gif' },
  { id: 'join', label: 'Join videos', about: 'Puts several videos one after another.', accept: 'video/*,.mkv,.avi,.mov', many: true },
  { id: 'sequence', label: 'Video from pictures', about: 'Pictures become frames, ordered by name.', accept: 'image/*', many: true },
  {
    id: 'audio',
    label: 'Sound',
    about: 'Takes the sound out of a video or changes a sound file.',
    accept: 'audio/*,video/*,.mkv,.avi,.mov,.flac,.ogg',
  },
  { id: 'picture', label: 'One picture', about: 'Turn, crop, filters and format of one picture.', accept: 'image/*,.tif,.tiff' },
];
const LOOKS: { id: Look; label: TextKey }[] = [
  { id: 'none', label: 'As it is' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cold' },
  { id: 'vintage', label: 'Old photo' },
  { id: 'mono', label: 'Black and white' },
  { id: 'film', label: 'Cinema' },
];
const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
};
const extension = (name: string) => name.split('.').pop()!.toLowerCase();
const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** The names the files get inside FFmpeg: never the user's own, which may hold any characters. */
function innerNames(tool: ToolId, files: { name: string }[]): string[] {
  const ext = (n: string) => (/^[a-z0-9]{2,5}$/.test(extension(n)) && n.includes('.') ? extension(n) : 'bin');
  return files.map((f, i) => (tool === 'sequence' ? `in-${String(i + 1).padStart(5, '0')}.${ext(f.name)}` : `in${i}.${ext(f.name)}`));
}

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
  const kind = MIME[extension(name)]?.split('/')[0] ?? blob.type.split('/')[0];
  if (failed === blob) return <p className="hint">{t('The browser cannot show this format, but the file is fine.')}</p>;
  const shared = { src: url, 'data-testid': test, onError: () => setFailed(blob) };
  if (kind === 'image') return <PictureView {...shared} alt={name} />;
  if (kind === 'audio') return <audio {...shared} controls />;
  return <video {...shared} controls playsInline />;
}

export function FfmpegTab({ source }: { source: SourceImage | null }) {
  const t = useT();
  const { tools: s, files, made, set } = useMedia();
  const state = useWork();
  const input = useRef<HTMLInputElement>(null);
  const [log, setLog] = useState<string[]>([]);
  const [opened, setOpened] = useState<{ made: OutputFile[]; image: SourceImage } | null>(null);
  const picked = opened?.made === made ? opened.image : null;
  const tool = TOOLS.find((x) => x.id === s.tool)!;
  const put = (patch: Partial<ToolSettings>) => set({ tools: { ...s, ...patch } });
  const filter = (patch: Partial<Filters>) => put({ filters: { ...s.filters, ...patch } });
  const crop = (side: keyof Filters['crop']) => (v: number) => filter({ crop: { ...s.filters.crop, [side]: Math.min(90, v) } });
  const names = useMemo(() => innerNames(s.tool, files), [s.tool, files]);
  const add = (list: FileList | File[]) => {
    const next = [...list];
    if (!next.length) return;
    set({ files: tool.many ? [...files, ...next].sort(s.tool === 'sequence' ? byName : () => 0) : [next[0]], made: [] });
  };
  const enough = files.length >= (s.tool === 'join' ? 2 : 1);
  const mixed = s.tool === 'sequence' && new Set(files.map((f) => extension(f.name))).size > 1;

  // One picture among the results can go to the other tabs.
  useEffect(() => {
    if (made.length !== 1 || !sniff(made[0].data)) return;
    let live = true;
    void openImage(new Blob([made[0].data], { type: MIME[extension(made[0].name)] }), resultName(made[0], files)).then(
      (image) => live && setOpened({ made, image }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [made, files]);

  const start = () =>
    void state.run(async (signal, show) => {
      setLog([]);
      set({ made: [] });
      const lines: string[] = [];
      const plan = planTool(s, names);
      const result = await runFfmpeg(
        {
          inputs: files.map((data, i) => ({ name: names[i], data })),
          output: plan.output,
          args:
            s.tool !== 'join' || s.mute
              ? plan.args
              : async (hasSound) => {
                  const sound: boolean[] = [];
                  for (const n of names) sound.push(await hasSound(n));
                  return planTool(s, names, sound).args;
                },
        },
        signal,
        {
          progress: (stage, value) => show({ label: STAGE_LABELS[stage], value }),
          log: (line) => {
            lines.push(line);
            if (lines.length > 200) lines.shift();
          },
        },
      ).finally(() => setLog([...lines]));
      set({ made: result });
    });

  const usesFilters = s.tool !== 'audio' && s.tool !== 'join';
  const usesTrim = s.tool === 'video' || s.tool === 'frames' || s.tool === 'audio';
  const makesVideo = s.tool === 'video' || s.tool === 'join' || s.tool === 'sequence';
  const usesQuality =
    (makesVideo && s.video !== 'gif') || ((s.tool === 'frames' || s.tool === 'picture') && (s.still === 'jpg' || s.still === 'webp'));
  const usesSound = s.tool === 'audio' || (s.tool === 'video' && s.video !== 'gif');
  const formats = makesVideo
    ? [...VIDEO_FORMATS, ...(s.tool === 'join' ? [] : (['gif'] as const))]
    : s.tool === 'audio'
      ? AUDIO_FORMATS
      : STILL_FORMATS;
  const format = makesVideo ? s.video : s.tool === 'audio' ? s.audio : s.still;
  const pickFormat = (f: string) =>
    put(
      makesVideo
        ? { video: f as ToolSettings['video'] }
        : s.tool === 'audio'
          ? { audio: f as ToolSettings['audio'] }
          : { still: f as ToolSettings['still'] },
    );

  return (
    <>
      <section className="panel-section media-controls">
        <h2>{t('What to do')}</h2>
        <div className="media-formats" role="group" aria-label={t('What to do')}>
          {TOOLS.map((x) => (
            <button
              key={x.id}
              type="button"
              data-tool={x.id}
              className={`btn btn-small${s.tool === x.id ? ' is-active' : ''}`}
              aria-pressed={s.tool === x.id}
              disabled={!!state.work}
              onClick={() =>
                set({
                  tools: {
                    ...s,
                    tool: x.id,
                    filters: defaultFilters(),
                    start: 0,
                    end: 0,
                    fps: 0,
                    video: x.id === 'join' && s.video === 'gif' ? 'mp4' : s.video,
                  },
                  files: [],
                  made: [],
                })
              }
            >
              {t(x.label)}
            </button>
          ))}
        </div>
        <p className="hint">{t(tool.about)}</p>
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
          <span className="dropzone-title">{t(tool.many ? 'Drop files here' : 'Drop a file here')}</span>
          <span className="dropzone-sub">{t('or click to choose')}</span>
        </div>
        <input
          ref={input}
          type="file"
          hidden
          multiple={tool.many}
          accept={tool.accept}
          data-testid="ffmpeg-input"
          onChange={(e) => {
            add([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        {s.tool === 'picture' && source && (
          <button
            type="button"
            className="btn btn-small media-current"
            onClick={() => add([new File([source.original], source.name.includes('.') ? source.name : `${source.name}.${source.format}`)])}
          >
            {t('Take the current picture')}
          </button>
        )}
        {files.length > 0 && (
          <ul className="media-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span title={f.name}>{f.name}</span>
                <small>{formatBytes(f.size)}</small>
                {s.tool === 'join' && i > 0 && (
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={`${t('Move earlier')}: ${f.name}`}
                    onClick={() => set({ files: files.map((x, k) => (k === i - 1 ? files[i] : k === i ? files[i - 1] : x)), made: [] })}
                  >
                    ↑
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={`${t('Delete')}: ${f.name}`}
                  onClick={() => set({ files: files.filter((_, k) => k !== i), made: [] })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {mixed && <p className="error">{t('All pictures must have the same format.')}</p>}
        <h2>{t('New format')}</h2>
        <div className="media-formats" role="group" aria-label={t('New format')}>
          {formats.map((f) => (
            <button
              key={f}
              type="button"
              data-format={f}
              className={`btn btn-small${format === f ? ' is-active' : ''}`}
              aria-pressed={format === f}
              onClick={() => pickFormat(f)}
            >
              {f === 'aac' ? 'AAC (M4A)' : f.toUpperCase()}
            </button>
          ))}
        </div>
        {usesQuality && <Slider label={t('Quality')} value={s.quality} min={1} max={100} onChange={(quality) => put({ quality })} />}
        {usesTrim && (
          <div className="media-pair">
            <NumberField
              label={t('From, s')}
              value={s.start}
              min={0}
              max={86400}
              step={0.1}
              blank="0"
              onChange={(v) => put({ start: v })}
            />
            <NumberField
              label={t('To, s')}
              value={s.end}
              min={0}
              max={86400}
              step={0.1}
              blank={t('End')}
              onChange={(v) => put({ end: v })}
            />
          </div>
        )}
        {s.tool !== 'audio' && s.tool !== 'picture' && (
          <NumberField
            label={t(s.tool === 'frames' ? 'Pictures per second' : 'Frames per second')}
            value={s.fps}
            min={0}
            max={120}
            step={s.tool === 'frames' ? 0.1 : 1}
            blank={s.tool === 'video' ? t('As in the original') : s.tool === 'frames' ? '1' : s.tool === 'join' ? '30' : '12'}
            onChange={(fps) => put({ fps })}
          />
        )}
        {s.tool !== 'audio' && (
          <div className="media-pair">
            <NumberField
              label={t('Width, px')}
              value={s.filters.width}
              min={0}
              max={8192}
              blank={s.tool === 'join' ? '1280' : t('Automatic')}
              onChange={(width) => filter({ width })}
            />
            <NumberField
              label={t('Height, px')}
              value={s.filters.height}
              min={0}
              max={8192}
              blank={s.tool === 'join' ? '720' : t('Automatic')}
              onChange={(height) => filter({ height })}
            />
          </div>
        )}
        {usesSound && (
          <Slider
            label={t('Loudness, %')}
            value={s.volume}
            min={0}
            max={300}
            defaultValue={100}
            resetLabel={t('Reset parameter')}
            onReset={() => put({ volume: 100 })}
            onChange={(volume) => put({ volume })}
          />
        )}
        {(s.tool === 'video' || s.tool === 'join') && s.video !== 'gif' && (
          <label className="check">
            <input type="checkbox" checked={s.mute} onChange={(e) => put({ mute: e.target.checked })} />
            {t('Without sound')}
          </label>
        )}
        <button type="button" className="btn btn-accent media-run" disabled={!enough || mixed || !!state.work} onClick={start}>
          {t('Start')}
        </button>
        <WorkStatus state={state} />
        {usesFilters && (
          <details className="advanced media-filters">
            <summary>{t('Turn, crop and filters')}</summary>
            <label className="bg-field">
              <span>{t('Turn')}</span>
              <select
                aria-label={t('Turn')}
                value={s.filters.rotate}
                onChange={(e) => filter({ rotate: Number(e.target.value) as Filters['rotate'] })}
              >
                {[0, 90, 180, 270].map((r) => (
                  <option key={r} value={r}>
                    {r}°
                  </option>
                ))}
              </select>
            </label>
            <div className="media-pair">
              <NumberField label={t('Cut left, %')} value={s.filters.crop.left} min={0} max={90} onChange={crop('left')} />
              <NumberField label={t('Cut right, %')} value={s.filters.crop.right} min={0} max={90} onChange={crop('right')} />
              <NumberField label={t('Cut top, %')} value={s.filters.crop.top} min={0} max={90} onChange={crop('top')} />
              <NumberField label={t('Cut bottom, %')} value={s.filters.crop.bottom} min={0} max={90} onChange={crop('bottom')} />
            </div>
            <label className="bg-field">
              <span>{t('Mood of colours')}</span>
              <select aria-label={t('Mood of colours')} value={s.filters.look} onChange={(e) => filter({ look: e.target.value as Look })}>
                {LOOKS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {t(l.label)}
                  </option>
                ))}
              </select>
            </label>
            <Slider
              label={t('Brightness')}
              value={s.filters.brightness}
              min={-100}
              max={100}
              onChange={(brightness) => filter({ brightness })}
            />
            <Slider label={t('Contrast')} value={s.filters.contrast} min={-100} max={100} onChange={(contrast) => filter({ contrast })} />
            <Slider
              label={t('Saturation')}
              value={s.filters.saturation}
              min={-100}
              max={100}
              onChange={(saturation) => filter({ saturation })}
            />
            <Slider label={t('Remove noise')} value={s.filters.denoise} min={0} max={100} onChange={(denoise) => filter({ denoise })} />
            <Slider label={t('Sharpness')} value={s.filters.sharpen} min={0} max={100} onChange={(sharpen) => filter({ sharpen })} />
            <Slider label={t('Blur')} value={s.filters.blur} min={0} max={100} onChange={(blur) => filter({ blur })} />
            <button type="button" className="btn btn-small" onClick={() => put({ filters: defaultFilters() })}>
              {t('Reset')}
            </button>
          </details>
        )}
        <details className="advanced media-expert">
          <summary>{t('Advanced')}</summary>
          {(usesSound || s.tool === 'join') && (
            <label className="bg-field">
              <span>{t('Sound quality, kbit/s')}</span>
              <select aria-label={t('Sound quality, kbit/s')} value={s.bitrate} onChange={(e) => put({ bitrate: Number(e.target.value) })}>
                {[64, 96, 128, 192, 256, 320].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          )}
          {makesVideo && (
            <label className="check">
              <input type="checkbox" checked={s.careful} onChange={(e) => put({ careful: e.target.checked })} />
              {t('Slower, but a smaller file')}
            </label>
          )}
          <label className="bg-field">
            <span>{t('Extra FFmpeg options')}</span>
            <input
              type="text"
              className="preset-name"
              aria-label={t('Extra FFmpeg options')}
              value={s.extra}
              placeholder="-metadata title=Demo"
              spellCheck={false}
              onChange={(e) => put({ extra: e.target.value })}
            />
          </label>
          {files.length > 0 && (
            <code className="media-command" data-testid="ffmpeg-command">
              ffmpeg {planTool(s, names).args.join(' ')}
            </code>
          )}
          <button type="button" className="btn btn-small" onClick={() => set({ tools: { ...defaultTools(), tool: s.tool } })}>
            {t('Reset')}
          </button>
          {lastLoad && (
            <p
              className="hint"
              data-testid="ffmpeg-timing"
              data-download={Math.round(lastLoad.downloadMs)}
              data-start={Math.round(lastLoad.startMs)}
            >
              {t('First start')}: {(lastLoad.downloadMs / 1000).toFixed(1)} + {(lastLoad.startMs / 1000).toFixed(1)} s
            </p>
          )}
          {log.length > 0 && <pre className="media-log">{log.join('\n')}</pre>}
        </details>
      </section>
      {made.length > 0 && !picked && (
        <section
          className="panel-section media-actions"
          data-testid="ffmpeg-result"
          data-count={made.length}
          data-bytes={made.reduce((n, f) => n + f.data.length, 0)}
        >
          <p className="hint">
            {made.length > 1 ? `${t('Pictures')}: ${made.length}, ` : ''}
            {formatBytes(made.reduce((n, f) => n + f.data.length, 0))}
          </p>
          <button
            type="button"
            className="btn btn-accent media-download"
            onClick={() =>
              made.length > 1
                ? downloadBlob(new Blob([zip(made)], { type: 'application/zip' }), `${baseName(files)}-frames.zip`)
                : downloadBlob(new Blob([made[0].data], { type: MIME[extension(made[0].name)] }), resultName(made[0], files))
            }
          >
            {t(made.length > 1 ? 'Download all (ZIP)' : 'Download')}
          </button>
          {made.length > 1 && <p className="hint">{t('Press a picture on the left to use it.')}</p>}
        </section>
      )}
      {picked && <ResultActions image={picked} use="Use this picture" />}
    </>
  );
}

const baseName = (files: File[]) => files[0]?.name.replace(/\.[^.]+$/, '') || 'media';
const resultName = (f: OutputFile, files: File[]) => `${baseName(files)}-PixelGitch-error.${extension(f.name)}`;

function FrameThumb({ file, onPick }: { file: OutputFile; onPick: () => void }) {
  const blob = useMemo(() => new Blob([file.data], { type: MIME[extension(file.name)] }), [file]);
  const url = useObjectUrl(blob);
  return (
    <button type="button" className="media-thumb" aria-label={file.name} onClick={onPick}>
      {url && <img src={url} alt="" loading="lazy" />}
    </button>
  );
}

const FRAMES_SHOWN = 60;

export function FfmpegStage() {
  const t = useT();
  const { files, made, tools, set } = useMedia();
  const result = useMemo(() => (made.length === 1 ? new Blob([made[0].data], { type: MIME[extension(made[0].name)] }) : null), [made]);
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
          {made.slice(0, FRAMES_SHOWN).map((f) => (
            <FrameThumb key={f.name} file={f} onPick={() => set({ made: [f] })} />
          ))}
          {made.length > FRAMES_SHOWN && <p className="hint">{t('The rest are in the ZIP file.')}</p>}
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
