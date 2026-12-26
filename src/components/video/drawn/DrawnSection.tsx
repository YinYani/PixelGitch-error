import { useRef, useState, type ReactNode } from 'react';
import { useT, type TextKey } from '../../../i18n';
import { usePen } from '../../../store/pen';
import { currentComp, useVideo } from '../../../store/video';
import {
  colourKeys,
  DRAWN_LIMITS,
  fromHex,
  hasPath,
  paintsOf,
  SHAPE_PATH,
  TEXT_LOOKS,
  toHex,
  type ColourName,
  type DrawnKey,
  type PaintKind,
  type ShapeStyle,
  type TextLook,
  type TextStyle,
} from '../../../video/drawn';
import { canListFonts, listFonts, openFont, useFonts, weightsOf } from '../../../video/fonts';
import { withKeys } from '../../../video/keys';
import { drawnAt } from '../../../video/maskPath';
import { exactFps, newId, type Layer, type LayerValues, type ValueKey } from '../../../video/model';
import { addPoint, isSmooth, toggleSmooth } from '../../../video/path';
import { Button } from '../../Button';
import { Section } from '../../Panel';
import { Tabs } from '../../Tabs';
import { Toggle } from '../../Toggle';
import { changeDrawn, changeShapePaths, putShapePath, setPaints, setShape, setText } from './change';
import { FORM_NAMES } from './DrawnButtons';

interface Props {
  layer: Layer;
  /** Only one layer is selected. */
  single: boolean;
  v: LayerValues;
  /** Frame of the layer under the playhead. */
  local: number;
  keyed: (keys: readonly ValueKey[], label: TextKey, field: ReactNode) => ReactNode;
  slider: (key: DrawnKey, range: { min: number; max: number; step?: number }, label?: TextKey) => ReactNode;
}

const WEIGHT_NAMES: Record<number, TextKey> = {
  100: 'Thin',
  200: 'Extra light',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semibold',
  700: 'Bold',
  800: 'Extra bold',
  900: 'Black',
};
const LOOK_NAMES: Record<TextLook, TextKey> = {
  type: 'Typing',
  fade: 'Fade',
  rise: 'From below',
  fall: 'From above',
  zoom: 'Grow',
  spin: 'Spin',
};
const PAINT_NAMES: Record<PaintKind, TextKey> = {
  none: 'None',
  color: 'Colour',
  linear: 'Linear gradient',
  radial: 'Radial gradient',
};
/** The text comes or goes within this time, seconds. */
const COMING = 1;

function Choice<V extends string | number>({ label, value, items, onChange }: { label: string; value: V; items: readonly (readonly [V, string])[]; onChange: (v: V) => void }) {
  return (
    <label className="bg-field">
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(items[e.target.selectedIndex][0])}>
        {items.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Settings of a text or a shape. */
export function DrawnSection(props: Props) {
  const t = useT();
  const { layer, v, slider, keyed } = props;
  const { text, shape } = layer;
  const paints = paintsOf(layer)!;
  const { setValues } = useVideo.getState();
  const line = shape?.form === 'line';

  const colour = (name: ColourName, label: TextKey) => {
    const keys = colourKeys(name);
    return keyed(
      keys,
      label,
      <label className="bg-field drawn-colour">
        <span>{t(label)}</span>
        <input type="color" aria-label={t(label)} value={toHex(keys.map((k) => v[k]))} onChange={(e) => setValues(fromHex(name, e.target.value))} />
      </label>,
    );
  };
  const paint = (name: 'fill' | 'stroke') => {
    const kind = paints[name];
    const gradient = kind === 'linear' || kind === 'radial';
    return (
      <Section title={t(name === 'fill' ? 'Fill' : 'Stroke')} data-testid={`drawn-${name}`}>
        <Choice
          label={t(name === 'fill' ? 'Fill' : 'Stroke')}
          value={kind}
          // Without its stroke nothing is left of a line.
          items={(Object.keys(PAINT_NAMES) as PaintKind[]).filter((k) => !line || k !== 'none').map((k) => [k, t(PAINT_NAMES[k])] as const)}
          onChange={(next) => setPaints({ [name]: next })}
        />
        {kind !== 'none' && (
          <>
            <div className={gradient ? 'media-pair' : undefined}>
              {colour(name, name === 'fill' ? 'Fill colour' : 'Stroke colour')}
              {gradient && colour(`${name}2`, 'Second colour')}
            </div>
            {kind === 'linear' && slider(`${name}Angle`, { min: -360, max: 360 })}
            {name === 'stroke' && slider('strokeWidth', { min: 0, max: 200 })}
            {name === 'stroke' && shape && (
              <Toggle checked={shape.soft} onChange={(e) => setShape({ soft: e.target.checked })}>
                {t('Round ends and corners')}
              </Toggle>
            )}
          </>
        )}
      </Section>
    );
  };

  return (
    <>
      {text && <TextFields {...props} text={text} />}
      {shape && (
        <Section title={t(FORM_NAMES[shape.form])} data-testid="drawn-shape">
          {slider('shapeWidth', { min: 1, max: 4096 })}
          {/* A line that lies flat has no height to change. */}
          {!(line && flat(shape)) && slider('shapeHeight', { min: 1, max: 4096 })}
          {shape.form === 'rect' && slider('shapeRound', { min: 0, max: Math.max(1, Math.round(Math.min(v.shapeWidth, v.shapeHeight) / 2)) })}
          {(shape.form === 'polygon' || shape.form === 'star') && slider('shapeCorners', { min: 3, max: 30 })}
          {shape.form === 'star' && slider('shapeInner', DRAWN_LIMITS.shapeInner)}
          {props.single && hasPath(shape) && <PointFields layer={layer} shape={shape} frame={props.local} keyed={keyed} />}
        </Section>
      )}
      {!line && paint('fill')}
      {paint('stroke')}
      <Section title={t('Shadow')} data-testid="drawn-shadow">
        <Toggle checked={paints.shadow} onChange={(e) => setPaints({ shadow: e.target.checked })}>
          {t('Shadow')}
        </Toggle>
        {paints.shadow && (
          <>
            {colour('shadow', 'Shadow colour')}
            {slider('shadowX', { min: -200, max: 200 })}
            {slider('shadowY', { min: -200, max: 200 })}
            {slider('shadowBlur', { min: 0, max: 200 })}
            {slider('shadowOpacity', DRAWN_LIMITS.shadowOpacity)}
          </>
        )}
      </Section>
    </>
  );
}

const flat = (shape: ShapeStyle) => !!shape.path?.every((p) => p.y === shape.path![0].y && !p.inY && !p.outY);

function TextFields({ layer, single, slider, text }: Props & { text: TextStyle }) {
  const t = useT();
  const fonts = useFonts((s) => s.names);
  const fps = useVideo((s) => exactFps(currentComp(s).fps));
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<TextKey | null>(null);
  const weights = weightsOf(text.font);

  const write = (content: string) =>
    changeDrawn((l) => {
      if (!l.text) return l;
      // The name follows the text until the layer gets one of its own.
      const first = (s: string) => s.trim().split('\n')[0].slice(0, 60);
      const name = l.name === first(l.text.content) && first(content) ? first(content) : l.name;
      return { ...l, name, text: { ...l.text, content } };
    }, 'content');
  const pickFont = (font: string) => setText({ font, weight: weightsOf(font).includes(text.weight) ? text.weight : text.weight > 500 ? 700 : 400 });
  const load = async (files: FileList | null) => {
    if (!files?.[0]) return;
    setNote(null);
    try {
      pickFont(await openFont(files[0]));
    } catch {
      setNote('This font cannot be opened.');
    }
  };
  /** Two keys for the text to come in the first half of the layer, or to go in the second. */
  const come = (goes: boolean) =>
    changeDrawn((l) => {
      if (!l.text) return l;
      const half = l.length / 2;
      const long = Math.max(1, Math.min(Math.round(COMING * fps), Math.floor(half)));
      const kept = (l.keys?.shown ?? []).filter((k) => (goes ? k.at < half : k.at >= half));
      const last = Math.max(1, l.length - 1);
      const made = goes ? [{ at: Math.max(0, last - long), value: 100 }, { at: last, value: 0 }] : [{ at: 0, value: 0 }, { at: long, value: 100 }];
      return withKeys(l, 'shown', [...kept, ...made.map((k) => ({ ...k, id: newId() }))]);
    });
  const stay = () =>
    changeDrawn((l) => {
      const next = withKeys(l, 'shown', []);
      return { ...next, values: { ...next.values, shown: 100 } };
    });

  return (
    <>
      <Section title={t('Text')} data-testid="drawn-text">
        {single && <textarea className="drawn-content" rows={3} aria-label={t('Text')} value={text.content} onChange={(e) => write(e.target.value)} />}
        <Choice label={t('Font')} value={text.font} items={(fonts.includes(text.font) ? fonts : [text.font, ...fonts]).map((f) => [f, f] as const)} onChange={pickFont} />
        <div className="tabs-chips">
          <Button small onClick={() => file.current?.click()}>
            {t('Font from a file')}
          </Button>
          {canListFonts() && (
            <Button small onClick={() => void listFonts().then((ok) => setNote(ok ? null : 'The browser did not give the list of fonts.'))}>
              {t('All fonts of the computer')}
            </Button>
          )}
          <input
            ref={file}
            type="file"
            hidden
            accept=".ttf,.otf,.woff,.woff2"
            data-testid="font-input"
            onChange={(e) => {
              void load(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        {note && <p className="error">{t(note)}</p>}
        <Choice label={t('Weight')} value={text.weight} items={weights.map((w) => [w, t(WEIGHT_NAMES[w])] as const)} onChange={(weight) => setText({ weight })} />
        <Toggle checked={text.italic} onChange={(e) => setText({ italic: e.target.checked })}>
          {t('Italic')}
        </Toggle>
        {slider('fontSize', { min: 4, max: 600 })}
        <Tabs
          label={t('Alignment')}
          data="align"
          value={text.align}
          items={[
            { id: 'left', label: t('Left') },
            { id: 'center', label: t('Centre') },
            { id: 'right', label: t('Right') },
          ]}
          onChange={(align) => setText({ align })}
        />
        {slider('letterGap', { min: -50, max: 200 })}
        {slider('lineGap', { min: 50, max: 300 })}
      </Section>
      <Section title={t('Text animation')} data-testid="drawn-animation">
        <Choice label={t('Look')} value={text.look} items={TEXT_LOOKS.map((x) => [x, t(LOOK_NAMES[x])] as const)} onChange={(look) => setText({ look })} />
        <Tabs
          label={t('Text animation')}
          data="by"
          value={text.by}
          items={[
            { id: 'letter', label: t('By letters') },
            { id: 'word', label: t('By words') },
            { id: 'line', label: t('By lines') },
          ]}
          onChange={(by) => setText({ by })}
        />
        <div className="tabs-chips">
          <Button small onClick={() => come(false)}>
            {t('Appear')}
          </Button>
          <Button small onClick={() => come(true)}>
            {t('Disappear')}
          </Button>
          {layer.keys?.shown && (
            <Button small onClick={stay}>
              {t('Without appearing')}
            </Button>
          )}
        </div>
        {slider('shown', DRAWN_LIMITS.shown)}
        {slider('wave', { min: 0, max: 200 })}
      </Section>
    </>
  );
}

/** Points of a path; they are chosen and moved in the picture. */
function PointFields({ layer, shape, frame, keyed }: { layer: Layer; shape: ShapeStyle; frame: number; keyed: Props['keyed'] }) {
  const t = useT();
  const chosen = usePen((s) => (s.chosen?.layer === layer.id ? s.chosen.point : -1));
  const path = drawnAt(layer, frame).shape?.path ?? [];
  const point = path[chosen];
  const closed = !!shape.closed;
  const choose = (at: number) => usePen.getState().set({ chosen: { layer: layer.id, point: at } });
  return (
    <div data-testid="drawn-points">
      {keyed([SHAPE_PATH], 'Shape', <span className="mask-form">{t('Shape')}</span>)}
      {!point ? (
        <p className="hint">{t('Press a point in the picture to change it.')}</p>
      ) : (
        <>
          <p className="hint">
            {t('Point')} {chosen + 1} / {path.length}
          </p>
          <div className="tabs-chips">
            <Button
              small
              onClick={() => {
                changeShapePaths((old) => addPoint(old, closed, chosen).path, `add-${newId()}`);
                choose(addPoint(path, closed, chosen).at);
              }}
            >
              {t('Add a point')}
            </Button>
            <Button small onClick={() => putShapePath(toggleSmooth(path, closed, chosen), frame, `smooth-${newId()}`)}>
              {t(isSmooth(point) ? 'Make a corner' : 'Make smooth')}
            </Button>
            {path.length > 2 && (
              <Button
                small
                onClick={() => {
                  changeShapePaths((old) => old.filter((_, i) => i !== chosen), `less-${newId()}`);
                  choose(Math.max(0, chosen - 1));
                }}
              >
                {t('Delete the point')}
              </Button>
            )}
          </div>
        </>
      )}
      {shape.form === 'path' && (
        <Toggle checked={closed} onChange={(e) => setShape({ closed: e.target.checked })}>
          {t('Closed path')}
        </Toggle>
      )}
    </div>
  );
}
