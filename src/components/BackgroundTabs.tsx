import { useT } from '../i18n';
import { useUi } from '../store/ui';

/** Switches the Backgrounds tab between the fractal generator and the pixel styles. */
export function BackgroundTabs() {
  const t = useT();
  const tab = useUi((s) => s.backgroundTab);
  const set = useUi((s) => s.set);
  return (
    <div className="bg-tabs" role="group" aria-label={t('Background generator')}>
      <button
        type="button"
        className={`btn btn-small bg-tab-fractals${tab === 'fractals' ? ' is-active' : ''}`}
        aria-pressed={tab === 'fractals'}
        onClick={() => set({ backgroundTab: 'fractals' })}
      >
        {t('Fractals')}
      </button>
      <button
        type="button"
        className={`btn btn-small bg-tab-styles${tab === 'styles' ? ' is-active' : ''}`}
        aria-pressed={tab === 'styles'}
        onClick={() => set({ backgroundTab: 'styles' })}
      >
        {t('Pixel styles')}
      </button>
    </div>
  );
}
