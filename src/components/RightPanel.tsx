import { CATEGORIES, EFFECTS } from '../effects/registry';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { EffectCard } from './EffectCard';
import { HybridControl } from './HybridControl';
import { Badge } from './Badge';
import { Slider } from './Slider';
import { Button } from './Button';
import { Section } from './Panel';

function GlobalControl() {
  const t = useT();
  const distortion = useEditor((s) => s.settings.global);
  const active = useEditor((s) => Object.values(s.settings.effects).some((e) => e.enabled));
  const { setGlobal, reseed } = useEditor.getState();
  return (
    <Section title={t('Global distortion')} className="global">
      <Slider label={t('Distortion')} value={distortion} min={0} max={100} disabled={!active} onChange={setGlobal} />
      <p className="hint">{t(active ? 'Makes all effects weaker or stronger. 50 = as set.' : 'Turn on an effect first.')}</p>
      <Button small disabled={!active} onClick={reseed} title={t('Pick a new random pattern for glitch, melt and noise')}>
        {t('New random seed')}
      </Button>
    </Section>
  );
}

export function RightPanel({ className = '' }: { className?: string }) {
  const t = useT();
  const category = useUi((s) => s.category);
  const { label } = CATEGORIES.find((c) => c.id === category)!;
  const list = EFFECTS.filter((e) => e.category === category);
  const on = useEditor((s) => list.filter((e) => s.settings.effects[e.id].enabled).length);
  return (
    <aside className={`panel panel-right ${className}`}>
      <GlobalControl />
      <HybridControl />
      <Section className="effects" title={t('{name} effects').replace('{name}', t(label))} action={<Badge on={on} of={list.length} />}>
        {list.map((def) => (
          <EffectCard key={def.id} def={def} />
        ))}
      </Section>
    </aside>
  );
}
