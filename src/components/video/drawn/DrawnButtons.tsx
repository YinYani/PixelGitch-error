import { useT, type TextKey } from '../../../i18n';
import { usePen } from '../../../store/pen';
import { useVideo } from '../../../store/video';
import { newShape, newText, SHAPE_FORMS, type ShapeForm } from '../../../video/drawn';
import { firstFont } from '../../../video/fonts';
import { Button } from '../../Button';
import { Section } from '../../Panel';
import { openedComp, placeDrawn } from './change';

export const FORM_NAMES: Record<ShapeForm, TextKey> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  line: 'Line',
  path: 'Bezier path',
};

/** New text and shape layers. */
export function DrawnButtons() {
  const t = useT();
  const drawing = usePen((s) => !!s.points);
  const add = (form: ShapeForm) => {
    if (form !== 'path') return placeDrawn({ drawn: newShape(form, t(FORM_NAMES[form]), openedComp()) });
    useVideo.getState().set({ playing: false });
    useVideo.getState().select(null);
    usePen.getState().set({ points: drawing ? null : [] });
  };
  return (
    <Section title={t('Text and shapes')}>
      <div className="tabs-chips" data-testid="drawn-buttons">
        <Button small data-add="text" onClick={() => placeDrawn({ drawn: newText(t('Text'), firstFont(), openedComp()) })}>
          {t('Text')}
        </Button>
        {SHAPE_FORMS.map((form) => (
          <Button key={form} small data-add={form} active={form === 'path' && drawing} onClick={() => add(form)}>
            {t(FORM_NAMES[form])}
          </Button>
        ))}
      </div>
    </Section>
  );
}
