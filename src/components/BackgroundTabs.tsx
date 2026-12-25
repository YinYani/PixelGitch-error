import { useT } from '../i18n';
import { useUi } from '../store/ui';
import { Tabs } from './Tabs';

/** Switches the Backgrounds tab between the fractal generator and the pixel styles. */
export function BackgroundTabs() {
  const t = useT();
  const tab = useUi((s) => s.backgroundTab);
  const set = useUi((s) => s.set);
  return (
    <Tabs
      className="bg-tabs"
      label={t('Background generator')}
      value={tab}
      items={[
        { id: 'fractals', label: t('Fractals'), className: 'bg-tab-fractals' },
        { id: 'styles', label: t('Pixel styles'), className: 'bg-tab-styles' },
      ]}
      onChange={(backgroundTab) => set({ backgroundTab })}
    />
  );
}
