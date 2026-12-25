import { CATEGORIES, EFFECTS } from '../effects/registry';
import { useT } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { EffectCard } from './EffectCard';
import { HybridControl } from './HybridControl';
import { Slider } from './Slider';

function GlobalControl() {
  const t = useT();
  const distortion = useEditor((s) => s.settings.global);
  const active = useEditor((s) => Object.values(s.settings.effects).some((e) => e.enabled));
  const { setGlobal, reseed } = useEditor.getState();
  return (
    <section className="panel-section global">
      <h2>{t('Global distortion')}</h2>
      <Slider label={t('Distortion')} value={distortion} min={0} max={100} disabled={!active} onChange={setGlobal} />
      <p className="hint">{t(active ? 'Makes all effects weaker or stronger. 50 = as set.' : 'Turn on an effect first.')}</p>
      <button
        type="button"
        className="btn btn-small"
        disabled={!active}
        onClick={reseed}
        title={t('Pick a new random pattern for glitch, melt and noise')}
      >
        {t('New random seed')}
      </button>
    </section>
  );
}

export function RightPanel({ className = '' }: { className?: string }) {
  const t = useT();
  const category = useUi((s) => s.category);
  const { label } = CATEGORIES.find((c) => c.id === category)!;
  return (
    <aside className={`panel panel-right ${className}`}>
      <GlobalControl />
      <HybridControl />
      <section className="panel-section">
        <h2>{t('{name} effects').replace('{name}', t(label))}</h2>
        {EFFECTS.filter((e) => e.category === category).map((def) => (
          <EffectCard key={def.id} def={def} />
        ))}
      </section>
    </aside>
  );
}
