import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useT, type TextKey } from '../../i18n';
import { currentComp, useVideo, type TimelineView } from '../../store/video';
import { layerEnd, moveLayers, moveTrack, snapPlaces, snapShift, trimLayer, type Move } from '../../video/edit';
import { keyRef } from '../../video/keys';
import { mediaOf } from '../../video/media';
import { setFade } from '../../video/soundEdit';
import { canSound, exactFps, findAsset, timecode, type Composition, type Layer } from '../../video/model';
import { useReady } from '../../video/ready';
import { isRemapped } from '../../video/time';
import { Button } from '../Button';
import { Icon, type IconName } from '../Icon';
import { Range } from '../Range';
import { Tabs } from '../Tabs';
import { ClipWave } from './ClipWave';
import { dragAsset } from './dragAsset';
import { KeyLanes } from './KeyLanes';
import { keyRows, type KeyRow } from './keyRows';
import { KeyFields } from './KeyFields';
import { valueName } from './valueNames';
import { trackNames } from './trackNames';
import type { AddFiles } from './VideoStudio';

/** Must be the same as in video.css. */
const RULER = 26;
const ROW = 38;
const HEAD = 170;
const SNAP_PX = 8;
const PRESS_PX = 3;
/** Distance between two labels of the ruler, px at least. */
const LABEL_PX = 84;
const MOST_ZOOM = 1200;
/** Seconds between labels; shorter steps are counted in frames. */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

let gesture = 0;

export function Timeline({ addFiles }: { addFiles: AddFiles }) {
  const t = useT();
  const comp = useVideo(currentComp);
  const project = useVideo((s) => s.project);
  const selected = useVideo((s) => s.selected);
  const zoom = useVideo((s) => s.zoom);
  const { set, seek, select, place, editComp, setTrack } = useVideo.getState();
  const scroll = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const [sight, setSight] = useState({ left: 0, top: 0, width: 800, height: 200 });
  const [guide, setGuide] = useState<number | null>(null);
  const view = useVideo((s) => s.view);
  /** Curves on the screen; without a choice the first one. */
  const [curves, setCurves] = useState<string[]>([]);
  const [speed, setSpeed] = useState(false);
  const rows = useMemo(() => (view === 'layers' ? [] : keyRows(comp, selected)), [view, comp, selected]);
  const shown = useMemo(() => {
    const wanted = rows.filter((row) => curves.includes(row.id));
    return wanted.length ? wanted : rows.slice(0, 1);
  }, [rows, curves]);
  const showRow = (row: KeyRow, add: boolean) => {
    const refs = row.keys.map((k) => keyRef(row.layer, row.value, k));
    const { keys } = useVideo.getState();
    set({ keys: add ? [...new Set([...keys, ...refs])] : refs });
    const now = shown.map((x) => x.id);
    setCurves(!add ? [row.id] : now.includes(row.id) ? now.filter((x) => x !== row.id) : [...now, row.id]);
  };

  const fps = exactFps(comp.fps);
  const end = Math.max(comp.length, ...comp.layers.map(layerEnd));
  const visible = Math.max(100, sight.width - HEAD);
  const fit = (visible - 24) / (end / fps);
  const perSecond = zoom ?? fit;
  const px = perSecond / fps;
  const width = Math.max(visible, end * px + 200 * (zoom === null ? 0 : 1));

  useLayoutEffect(() => {
    const el = scroll.current!;
    const look = () => setSight({ left: el.scrollLeft, top: el.scrollTop, width: el.clientWidth, height: el.clientHeight });
    const watch = new ResizeObserver(look);
    watch.observe(el);
    el.addEventListener('scroll', look, { passive: true });
    return () => {
      watch.disconnect();
      el.removeEventListener('scroll', look);
    };
  }, []);

  /** Zooms so that the moment at `x` px of the visible part stays where it is. */
  const zoomTo = useRef<(to: number, x?: number) => void>(() => {});
  const pending = useRef<{ seconds: number; x: number } | null>(null);
  useLayoutEffect(() => {
    zoomTo.current = (to, x = visible / 2) => {
      const next = Math.min(MOST_ZOOM, Math.max(fit, to));
      pending.current = { seconds: (scroll.current!.scrollLeft + x) / perSecond, x };
      set({ zoom: next <= fit * 1.001 ? null : next });
    };
  });
  useLayoutEffect(() => {
    const at = pending.current;
    pending.current = null;
    if (at) scroll.current!.scrollLeft = at.seconds * perSecond - at.x;
  }, [perSecond]);
  useEffect(() => {
    const el = scroll.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left - HEAD;
      const now = useVideo.getState().zoom;
      zoomTo.current((now ?? Number(el.dataset.scale)) * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.004), Math.max(0, x));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const frameAt = (clientX: number) => (clientX - lanes.current!.getBoundingClientRect().left) / px;
  const rowAt = (clientY: number) => Math.floor((clientY - lanes.current!.getBoundingClientRect().top) / ROW);

  /** Follows the pointer until it is let go. */
  const follow = (down: ReactPointerEvent, move: (e: PointerEvent) => void, done?: () => void) => {
    const el = down.currentTarget;
    el.setPointerCapture(down.pointerId);
    const onMove = (e: Event) => move(e as PointerEvent);
    const onEnd = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('lostpointercapture', onEnd);
      setGuide(null);
      done?.();
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('lostpointercapture', onEnd);
  };

  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const to = (clientX: number) => {
      const s = useVideo.getState();
      const wanted = frameAt(clientX);
      const places = [
        ...comp.markers,
        ...comp.layers.flatMap((l) => [l.start, layerEnd(l)]),
        ...rows.flatMap((r) => r.keys.map((k) => r.layer.start + k.at)),
      ];
      const stick = s.snap && !e.altKey ? snapShift([wanted], places, SNAP_PX / 2 / px) : null;
      seek(Math.floor(stick ? stick.at : wanted));
    };
    to(e.clientX);
    follow(e, (m) => to(m.clientX));
  };

  /** Keeps the edges at things near them; `edges` are frames. */
  const stick = (edges: number[], places: readonly number[]): number => {
    const s = useVideo.getState();
    const found = s.snap ? snapShift(edges, places, SNAP_PX / px) : null;
    setGuide(found?.at ?? null);
    return found?.shift ?? 0;
  };

  const placesBut = (but: ReadonlySet<string>) => snapPlaces(comp, useVideo.getState().frame, but);

  const dragLayer = (down: ReactPointerEvent, layer: Layer) => {
    if (down.button !== 0) return;
    down.stopPropagation();
    const add = down.shiftKey || down.ctrlKey || down.metaKey;
    const was = selected.includes(layer.id);
    if (!was || add) select(layer.id, add);
    const ids = new Set(useVideo.getState().selected);
    if (!ids.has(layer.id)) return;
    const key = `drag-layer-${++gesture}`;
    const row = comp.tracks.findIndex((x) => x.id === layer.trackId);
    const kind = comp.tracks[row].kind;
    const edges = comp.layers.filter((l) => ids.has(l.id)).flatMap((l) => [l.start, layerEnd(l)]);
    let moved = false;
    follow(
      down,
      (e) => {
        if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < PRESS_PX) return;
        moved = true;
        let by = Math.round((e.clientX - down.clientX) / px);
        by += stick(
          edges.map((x) => x + by),
          placesBut(ids),
        );
        const to = rowAt(e.clientY);
        const outside = kind === 'picture' ? to < 0 : to >= comp.tracks.length;
        const target = comp.tracks[to];
        const trackId = outside ? null : target?.kind === kind && !target.locked ? target.id : layer.trackId;
        const change: Move = { by, lead: { id: layer.id, trackId } };
        // Always counted from where the drag began.
        editComp(() => (by === 0 && trackId === layer.trackId ? comp : moveLayers(comp, ids, change)), key);
      },
      () => !moved && was && !add && select(layer.id),
    );
  };

  const trim = (down: ReactPointerEvent, layer: Layer, edge: 'start' | 'end') => {
    if (down.button !== 0) return;
    down.stopPropagation();
    if (!selected.includes(layer.id)) select(layer.id);
    const key = `drag-trim-${++gesture}`;
    const from = edge === 'start' ? layer.start : layerEnd(layer);
    follow(down, (e) => {
      const to = Math.round(from + (e.clientX - down.clientX) / px);
      const at = to + stick([to], placesBut(new Set([layer.id])));
      editComp(() => trimLayer(project, comp, layer.id, edge, at), key);
    });
  };

  const dragFade = (down: ReactPointerEvent, layer: Layer, end: 'fadeIn' | 'fadeOut') => {
    if (down.button !== 0) return;
    down.stopPropagation();
    const key = `drag-fade-${++gesture}`;
    follow(down, (e) => {
      const by = ((e.clientX - down.clientX) / px / fps) * (end === 'fadeIn' ? 1 : -1);
      editComp(() => setFade(comp, layer, end, (layer[end] ?? 0) + by), key);
    });
  };

  const names = trackNames(comp);

  return (
    <section className="video-timeline" aria-label={t('Timeline')}>
      <Tools rows={rows} speed={speed} onSpeed={setSpeed} comp={comp} fit={fit} perSecond={perSecond} zoomTo={(to) => zoomTo.current(to)} />
      <div ref={scroll} className="vt-scroll" data-scale={perSecond} data-testid="video-timeline">
        <div className="vt-grid" style={{ gridTemplateColumns: `${HEAD}px ${width}px` }}>
          <div className="vt-corner" />
          <div className="vt-ruler" onPointerDown={scrub}>
            <ReadyParts px={px} />
            <Ruler comp={comp} px={px} from={sight.left} to={sight.left + visible} />
            {comp.markers.map((m) => (
              <button
                key={m}
                type="button"
                className="vt-marker"
                style={{ left: m * px }}
                title={`${t('Marker')} ${timecode(m, comp.fps)}`}
                aria-label={`${t('Marker')} ${timecode(m, comp.fps)}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => seek(m)}
              />
            ))}
            <Playhead px={px} scroll={scroll} visible={visible} head />
          </div>
          {view === 'layers' ? (
            <div className="vt-heads">
              {comp.tracks.map((x, i) => {
                const flag = (icon: IconName, on: boolean, label: TextKey, act: () => void, off = false) => (
                  <button
                    type="button"
                    className={`vt-flag${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    disabled={off}
                    title={t(label)}
                    aria-label={`${t(label)}: ${names.get(x.id)}`}
                    onClick={act}
                  >
                    <Icon name={icon} />
                  </button>
                );
                const movable = (by: number) => comp.tracks[i + by]?.kind !== x.kind;
                return (
                  <div key={x.id} className="vt-head" data-track={names.get(x.id)}>
                    <span>{names.get(x.id)}</span>
                    {flag('up', false, 'Track up', () => editComp((c) => moveTrack(c, x.id, -1)), movable(-1))}
                    {flag('down', false, 'Track down', () => editComp((c) => moveTrack(c, x.id, 1)), movable(1))}
                    {x.kind === 'picture'
                      ? flag(x.hidden ? 'eyeOff' : 'eye', x.hidden, 'Hide the track', () => setTrack(x.id, { hidden: !x.hidden }))
                      : flag(x.hidden ? 'soundOff' : 'sound', x.hidden, 'Mute the track', () => setTrack(x.id, { hidden: !x.hidden }))}
                    <button
                      type="button"
                      className={`vt-flag${x.solo ? ' is-on' : ''}`}
                      aria-pressed={x.solo}
                      title={t('Only this track')}
                      aria-label={`${t('Only this track')}: ${names.get(x.id)}`}
                      onClick={() => setTrack(x.id, { solo: !x.solo })}
                    >
                      S
                    </button>
                    {flag(x.locked ? 'locked' : 'unlocked', x.locked, 'Lock the track', () => setTrack(x.id, { locked: !x.locked }))}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="vt-heads">
              {rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`vt-head vk-head${view === 'curves' && shown.includes(row) ? ` is-shown is-${shown.indexOf(row) % 4}` : ''}`}
                  data-row={row.value}
                  title={`${row.layer.name}: ${valueName(t, row.layer, row.value)}`}
                  onClick={(e) => showRow(row, e.shiftKey || e.ctrlKey || e.metaKey)}
                >
                  <span>{valueName(t, row.layer, row.value)}</span>
                </button>
              ))}
            </div>
          )}
          <div
            ref={lanes}
            className="vt-lanes"
            style={{ minHeight: Math.max(1, view === 'layers' ? comp.tracks.length : rows.length) * ROW, '--length': `${comp.length * px}px` } as CSSProperties}
            onPointerDown={(e) => {
              if (view !== 'layers') return;
              select(null);
              scrub(e);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const at = { frame: Math.max(0, frameAt(e.clientX)), trackId: comp.tracks[view === 'layers' ? rowAt(e.clientY) : -1]?.id };
              const what = dragAsset.read(e);
              if (what) place(what, at);
              else addFiles(e.dataTransfer.files, at);
            }}
          >
            {view !== 'layers' && (
              <KeyLanes
                comp={comp}
                rows={rows}
                shown={shown}
                look={view === 'keys' ? 'keys' : speed ? 'speed' : 'value'}
                px={px}
                left={sight.left}
                visible={visible}
                top={sight.top}
                height={Math.max(ROW, sight.height - RULER)}
                follow={follow}
                stick={stick}
              />
            )}
            {view === 'layers' &&
              comp.tracks.map((x, i) => (
                <div key={x.id} className={`vt-lane${x.hidden ? ' is-hidden' : ''}${x.locked ? ' is-locked' : ''}`} style={{ top: i * ROW }} />
              ))}
            {view === 'layers' &&
              comp.layers.map((l) => {
                const row = comp.tracks.findIndex((x) => x.id === l.trackId);
                const track = comp.tracks[row];
                const thumb = l.kind === 'audio' ? null : mediaOf(l.assetId)?.thumb;
                const sound = l.assetId && canSound(project, l) ? findAsset(project, l.assetId) : undefined;
                return (
                  <div
                    key={l.id}
                    className={`vt-clip is-${l.kind}${selected.includes(l.id) ? ' is-selected' : ''}${track.locked ? ' is-locked' : ''}${track.hidden ? ' is-hidden' : ''}`}
                    data-clip={l.name}
                    data-start={l.start}
                    data-length={l.length}
                    style={{ left: l.start * px, width: Math.max(3, l.length * px), top: row * ROW + 3, '--own': l.color } as CSSProperties}
                    title={`${l.name}\n${timecode(l.start, comp.fps)} – ${timecode(layerEnd(l), comp.fps)}`}
                    onPointerDown={(e) => (track.locked ? (e.stopPropagation(), select(l.id)) : dragLayer(e, l))}
                    onDoubleClick={() => l.compId && useVideo.getState().openComp(l.compId)}
                  >
                    {sound && <ClipWave comp={comp} layer={l} seconds={sound.duration} px={px} from={sight.left} to={sight.left + visible} />}
                    {thumb && <img src={thumb} alt="" draggable={false} />}
                    <span>{l.name}</span>
                    {l.freeze !== undefined && <Icon name="pause" />}
                    {l.loop && <Icon name="loop" />}
                    {timeMark(l) && <small>{timeMark(l)}</small>}
                    {l.muted && <Icon name="soundOff" />}
                    {l.group && <Icon name="group" />}
                    {layerKeyPlaces(l).map((at) => (
                      <i key={at} className="vt-key" style={{ left: at * px }} />
                    ))}
                    {!track.locked && (
                      <>
                        <i className="vt-edge" data-edge="start" onPointerDown={(e) => trim(e, l, 'start')} />
                        <i className="vt-edge" data-edge="end" onPointerDown={(e) => trim(e, l, 'end')} />
                      </>
                    )}
                    {sound &&
                      !track.locked &&
                      !l.muted &&
                      l.freeze === undefined &&
                      selected.includes(l.id) &&
                      l.length * px > 48 &&
                      (['fadeIn', 'fadeOut'] as const).map((end) => (
                        <i
                          key={end}
                          className="vt-fade"
                          data-fade={end}
                          title={t(end === 'fadeIn' ? 'Fade in, s' : 'Fade out, s')}
                          style={{ [end === 'fadeIn' ? 'left' : 'right']: Math.max(10, (l[end] ?? 0) * fps * px - 5) }}
                          onPointerDown={(e) => dragFade(e, l, end)}
                        />
                      ))}
                  </div>
                );
              })}
            {guide !== null && <div className="vt-guide" style={{ left: guide * px }} />}
            <Playhead px={px} scroll={scroll} visible={visible} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Speed and direction, when they are not as in the source. */
const timeMark = (l: Layer) =>
  l.freeze !== undefined || isRemapped(l) || (!l.reverse && (l.speed ?? 1) === 1) ? '' : `${l.reverse ? '−' : ''}${Math.round((l.speed ?? 1) * 100)}%`;

const layerKeyPlaces = (l: Layer) =>
  l.keys ? [...new Set(Object.values(l.keys).flatMap((list) => list.map((k) => k.at)))].filter((at) => at >= 0 && at < l.length) : [];

const VIEWS: { id: TimelineView; label: TextKey }[] = [
  { id: 'layers', label: 'Layers' },
  { id: 'keys', label: 'Keys' },
  { id: 'curves', label: 'Curves' },
];

interface ToolsProps {
  comp: Composition;
  rows: readonly KeyRow[];
  speed: boolean;
  onSpeed: (on: boolean) => void;
  fit: number;
  perSecond: number;
  zoomTo: (to: number) => void;
}

function Tools({ comp, rows, speed, onSpeed, fit, perSecond, zoomTo }: ToolsProps) {
  const t = useT();
  const view = useVideo((s) => s.view);
  const chosen = useVideo((s) => s.keys.length > 0);
  const canPaste = useVideo((s) => s.copied.length > 0 && s.selected.length > 0);
  const selected = useVideo((s) => s.selected);
  const snap = useVideo((s) => s.snap);
  const canUndo = useVideo((s) => s.past.length > 0);
  const canRedo = useVideo((s) => s.future.length > 0);
  const animated = comp.layers.some((l) => l.keys && selected.includes(l.id));
  const { copyKeys, pasteKeys, removeKeys, goToKey, undo, redo, split, duplicate, remove, group, toggleMarker, set } = useVideo.getState();
  const grouped = comp.layers.some((l) => l.group && selected.includes(l.id));
  const tool = (icon: IconName, label: TextKey, keys: string, act: () => void, off = false, active = false) => (
    <Button
      small
      icon={icon}
      active={active}
      disabled={off}
      title={`${t(label)}${keys && ` (${keys})`}`}
      aria-label={t(label)}
      onClick={act}
    />
  );
  // The slider moves by equal shares, not by equal steps.
  const span = Math.log(MOST_ZOOM / fit);
  return (
    <div className="toolbar vt-tools">
      <Tabs
        label={t('Timeline')}
        data="view"
        value={view}
        items={VIEWS.map((x) => ({ id: x.id, label: t(x.label) }))}
        onChange={(id) => set({ view: id })}
      />
      <div className="toolbar-group">
        {tool('undo', 'Undo', 'Ctrl+Z', undo, !canUndo)}
        {tool('redo', 'Redo', 'Ctrl+Shift+Z', redo, !canRedo)}
        {view === 'layers' && (
          <>
            {tool('cut', 'Split', 'S', split, !comp.layers.length)}
            {tool('copy', 'Duplicate', 'Ctrl+D', duplicate, !selected.length)}
            {tool('trash', 'Delete', 'Del', remove, !selected.length)}
            {tool(
              'group',
              grouped ? 'Ungroup' : 'Group',
              grouped ? 'Ctrl+Shift+G' : 'Ctrl+G',
              () => group(!grouped),
              !grouped && selected.length < 2,
              grouped,
            )}
          </>
        )}
        {tool('keyBack', 'Previous key', 'J', () => goToKey(-1), !animated)}
        {tool('keyForward', 'Next key', 'K', () => goToKey(1), !animated)}
        {view !== 'layers' && (
          <>
            {tool('copy', 'Copy the keys', 'Ctrl+C', copyKeys, !chosen)}
            {tool('paste', 'Paste the keys', 'Ctrl+V', pasteKeys, !canPaste)}
            {tool('trash', 'Delete the keys', 'Del', removeKeys, !chosen)}
          </>
        )}
        {tool('marker', 'Marker', 'M', toggleMarker)}
        {tool('magnet', 'Snapping', '', () => set({ snap: !snap }), false, snap)}
      </div>
      {view !== 'layers' && <KeyFields comp={comp} rows={rows} speed={speed} onSpeed={onSpeed} />}
      <div className="toolbar-group vt-zoom">
        <Button small aria-label={t('Zoom out')} onClick={() => zoomTo(perSecond / 1.4)}>
          −
        </Button>
        <Range
          min={0}
          max={100}
          value={span > 0 ? (Math.log(perSecond / fit) / span) * 100 : 0}
          aria-label={t('Timeline zoom')}
          title={`${t('Timeline zoom')} (Ctrl + ${t('wheel')})`}
          onChange={(v) => zoomTo(fit * Math.exp((v / 100) * span))}
        />
        <Button small aria-label={t('Zoom in')} onClick={() => zoomTo(perSecond * 1.4)}>
          +
        </Button>
      </div>
    </div>
  );
}

/** Only the labels in sight are drawn: a long film would have thousands. */
function Ruler({ comp, px, from, to }: { comp: Composition; px: number; from: number; to: number }) {
  const ticks = useMemo(() => {
    const fps = exactFps(comp.fps);
    const whole = Math.round(comp.fps);
    const inFrames = [1, 2, 5, 10].filter((n) => n < whole).map((n) => n);
    const step = [...inFrames, ...STEPS.map((s) => s * whole)].find((n) => n * px >= LABEL_PX) ?? 7200 * Math.round(fps);
    const list: number[] = [];
    for (let f = Math.floor(from / px / step) * step; f * px <= to + LABEL_PX; f += step) list.push(f);
    return { list, step };
  }, [comp.fps, px, from, to]);
  return (
    <>
      {ticks.list.map((f) => (
        <span key={f} className="vt-tick" style={{ left: f * px, width: ticks.step * px }}>
          {timecode(f, comp.fps)}
        </span>
      ))}
    </>
  );
}

/** A line over the parts that play from finished frames. */
function ReadyParts({ px }: { px: number }) {
  const t = useT();
  const parts = useReady((s) => s.parts);
  return parts.map(([from, to]) => (
    <i key={from} className="vt-ready" data-testid="ready-part" data-from={from} data-to={to} title={t('Prepared: plays smoothly')} style={{ left: from * px, width: (to - from) * px }} />
  ));
}

function Playhead({ px, scroll, visible, head }: { px: number; scroll: React.RefObject<HTMLDivElement | null>; visible: number; head?: boolean }) {
  const frame = useVideo((s) => s.frame);
  const playing = useVideo((s) => s.playing);
  const x = frame * px;
  useEffect(() => {
    const el = scroll.current;
    // While playing the view turns the page.
    if (head && el && playing && (x < el.scrollLeft || x > el.scrollLeft + visible)) el.scrollTo({ left: x - 20 });
  }, [head, playing, scroll, visible, x]);
  return <div className={head ? 'vt-playhead is-head' : 'vt-playhead'} style={{ transform: `translateX(${x}px)` }} />;
}
