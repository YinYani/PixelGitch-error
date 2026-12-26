import { useT } from '../../i18n';
import { useVideo } from '../../store/video';
import { GEN_KINDS, GEN_LABELS } from '../../video/generate/kinds';
import { Button } from '../Button';
import { Section } from '../Panel';

/** Layers that need no file. */
export function Generators() {
  const t = useT();
  const { place } = useVideo.getState();
  return (
    <Section title={t('Create')}>
      <div className="tabs-chips" data-testid="generators">
        {GEN_KINDS.map((kind) => (
          <Button key={kind} small icon="plus" onClick={() => place({ gen: kind, name: t(GEN_LABELS[kind]) })}>
            {t(GEN_LABELS[kind])}
          </Button>
        ))}
      </div>
    </Section>
  );
}
