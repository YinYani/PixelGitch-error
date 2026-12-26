import { useEffect, useMemo, useState } from 'react';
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
  type ToolId,
  type ToolSettings,
} from '../../media/ffmpegArgs';
import { openImage } from '../../media/image';
import { sniff } from '../../media/sniff';
import { extension, fileBlob, frameName, innerNames, resultName } from '../../media/toolFiles';
import { useMedia } from '../../store/media';
import type { SourceImage } from '../../store/ui';
import { Slider } from '../Slider';
import { FilterSettings } from './FilterSettings';
import { NumberField, ResultActions, useWork, WorkStatus } from './shared';
import { STAGE_LABELS } from './stages';
import { ToolFiles } from './ToolFiles';
import { ToolResults } from './ToolResults';
import { Button } from '../Button';
import { Tabs } from '../Tabs';
import { Section } from '../Panel';
import { Toggle } from '../Toggle';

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

export function FfmpegTab({ source }: { source: SourceImage | null }) {
  const t = useT();
  const { tools: s, files, made, set } = useMedia();
  const state = useWork();
  const [opened, setOpened] = useState<{ file: OutputFile; image: SourceImage } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const chosen = useMedia((m) => m.chosen);
  const one = made.length === 1 ? made[0] : (made.find((f) => f === chosen) ?? null);
  const picked = one && opened?.file === one ? opened.image : null;
  const tool = TOOLS.find((x) => x.id === s.tool)!;
  const put = (patch: Partial<ToolSettings>) => set({ tools: { ...s, ...patch } });
  const filter = (patch: Partial<Filters>) => put({ filters: { ...s.filters, ...patch } });
  const names = useMemo(() => innerNames(s.tool, files), [s.tool, files]);
  const enough = files.length >= (s.tool === 'join' ? 2 : 1);
  const mixed = s.tool === 'sequence' && new Set(files.map((f) => extension(f.name))).size > 1;

  // The chosen frame, or the only result, can go to the other tabs.
  useEffect(() => {
    if (!one || !sniff(one.data)) return;
    let live = true;
    void openImage(fileBlob(one), made.length > 1 ? frameName(one, files) : resultName(one, files)).then(
      (image) => live && setOpened({ file: one, image }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [one, made, files]);

  /** The format and the quality stay; what belongs to the old files does not. */
  const chooseTool = (id: ToolId) => {
    const video = id === 'join' && s.video === 'gif' ? 'mp4' : s.video;
    set({ tools: { ...s, tool: id, filters: defaultFilters(), start: 0, end: 0, fps: 0, video }, files: [], made: [] });
  };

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
              : async (soundOf) => {
                  const sound: boolean[] = [];
                  for (const n of names) sound.push((await soundOf(n)) !== null);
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
  const usesVolume = s.tool === 'audio' || (s.tool === 'video' && s.video !== 'gif' && !s.mute);
  const usesBitrate = s.tool === 'audio' ? s.audio !== 'wav' && s.audio !== 'flac' : usesVolume || (s.tool === 'join' && !s.mute);
  const usesEffort = makesVideo && s.video !== 'gif' && s.video !== 'avi';
  const wrongEnd = usesTrim && s.end > 0 && s.end <= s.start;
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
      <Section title={t('What to do')} className="media-controls">
        <Tabs
          look="chips"
          label={t('What to do')}
          data="tool"
          value={s.tool}
          items={TOOLS.map((x) => ({ id: x.id, label: t(x.label), disabled: !!state.work }))}
          onChange={chooseTool}
        />
        <p className="hint">{t(tool.about)}</p>
        <ToolFiles source={source} accept={tool.accept} many={tool.many} />
        {mixed && <p className="error">{t('All pictures must have the same format.')}</p>}
        <h2>{t('New format')}</h2>
        <Tabs
          look="chips"
          label={t('New format')}
          data="format"
          value={format}
          items={formats.map((f) => ({ id: f as string, label: f === 'aac' ? 'AAC (M4A)' : f.toUpperCase() }))}
          onChange={pickFormat}
        />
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
        {wrongEnd && <p className="error">{t('The end must be after the start.')}</p>}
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
        {usesVolume && (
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
          <Toggle checked={s.mute} onChange={(e) => put({ mute: e.target.checked })}>
            {t('Without sound')}
          </Toggle>
        )}
        <Button
          look="accent"
          className="media-run"
          disabled={!enough || mixed || wrongEnd || !!state.work}
          title={
            !files.length
              ? t('No file yet')
              : mixed
                ? t('All pictures must have the same format.')
                : wrongEnd
                  ? t('The end must be after the start.')
                  : undefined
          }
          onClick={start}
        >
          {t('Start')}
        </Button>
        <WorkStatus state={state} />
        {usesFilters && <FilterSettings />}
        <details className="advanced media-expert">
          <summary>{t('Advanced')}</summary>
          {usesBitrate && (
            <label className="bg-field">
              <span>{t('Sound quality, kbit/s')}</span>
              <select aria-label={t('Sound quality, kbit/s')} value={s.bitrate} onChange={(e) => put({ bitrate: Number(e.target.value) })}>
                {[64, 96, 128, 192, 256, 320].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          )}
          {usesEffort && (
            <Toggle checked={s.careful} onChange={(e) => put({ careful: e.target.checked })}>
              {t('Slower, but a smaller file')}
            </Toggle>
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
          <Button small onClick={() => set({ tools: { ...defaultTools(), tool: s.tool } })}>
            {t('Reset')}
          </Button>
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
      </Section>
      {made.length > 0 && !(picked && made.length === 1) && <ToolResults />}
      {picked && <ResultActions image={picked} use="Use this picture" />}
    </>
  );
}
