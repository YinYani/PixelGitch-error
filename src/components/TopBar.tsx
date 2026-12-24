import { downloadBlob, exportFilename, renderExport } from '../engine/export';
import { useLang, useT, type Lang } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi, type ExportFormat } from '../store/ui';

const LANGS: { id: Lang; label: string; name: string }[] = [
  { id: 'ru', label: 'RU', name: 'Русский' },
  { id: 'en', label: 'EN', name: 'English' },
];

interface TopBarProps {
  onOpenLeft: () => void;
  onOpenRight: () => void;
  showLeft: boolean;
  showRight: boolean;
}

export function TopBar({ onOpenLeft, onOpenRight, showLeft, showRight }: TopBarProps) {
  const t = useT();
  const { lang, setLang } = useLang();
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const seed = useEditor((s) => s.settings.seed);
  const { undo, redo, reset, randomize, setSeed } = useEditor.getState();
  const { mode, source, exportFormat, exportQuality, exportFill, exporting, set } = useUi();
  const editing = mode === 'editor';

  const onExport = async () => {
    if (!source || exporting) return;
    set({ exporting: true });
    await new Promise((r) => setTimeout(r, 30));
    try {
      const blob = await renderExport(source, useEditor.getState().settings, exportFormat, exportQuality, exportFill);
      downloadBlob(blob, exportFilename(source.name, exportFormat));
    } catch (err) {
      const { message } = err as Error;
      alert(message === 'Export failed' ? t('Export failed') : message);
    } finally {
      set({ exporting: false });
    }
  };

  return (
    <header className="topbar">
      {editing && showLeft && (
        <button className="btn btn-small" onClick={onOpenLeft} aria-label={t('Effects')} title={t('Effects')}>
          ☰
        </button>
      )}
      <h1 className="logo">
        PIXEL<span>//</span>ERROR
      </h1>
      <div className="topbar-group mode-switch" role="group" aria-label={t('Background generator')}>
        <button
          type="button"
          className={`btn btn-small mode-tab${editing ? ' is-active' : ''}`}
          aria-pressed={editing}
          onClick={() => set({ mode: 'editor' })}
        >
          {t('Editor')}
        </button>
        <button
          type="button"
          className={`btn btn-small mode-tab${mode === 'backgrounds' ? ' is-active' : ''}`}
          aria-pressed={mode === 'backgrounds'}
          onClick={() => set({ mode: 'backgrounds' })}
        >
          {t('Backgrounds')}
        </button>
        <button
          type="button"
          className={`btn btn-small mode-tab${mode === 'gif' ? ' is-active' : ''}`}
          aria-pressed={mode === 'gif'}
          onClick={() => set({ mode: 'gif' })}
        >
          {t('GIF Effects')}
        </button>
        <button
          type="button"
          className={`btn btn-small mode-tab${mode === 'media' ? ' is-active' : ''}`}
          aria-pressed={mode === 'media'}
          onClick={() => set({ mode: 'media' })}
        >
          {t('Media Studio')}
        </button>
      </div>
      {editing && (
        <>
          <div className="topbar-group">
            <button
              className="btn btn-small"
              onClick={randomize}
              title={t('Randomize all effects and settings')}
              aria-label={t('Randomize')}
            >
              {t('Randomize')}
            </button>
          </div>
          <div className="topbar-group seed-group">
            <label className="seed" title={t('Seed for reproducible generation')}>
              <span>{t('Seed')}</span>
              <input
                type="number"
                className="seed-input"
                min={0}
                max={2147483647}
                step={1}
                value={seed}
                aria-label={t('Seed')}
                title={t('Seed for reproducible generation')}
                onChange={(e) => setSeed(Number(e.target.value))}
              />
            </label>
          </div>
        </>
      )}
      <div className="topbar-group lang-switch" role="group" aria-label={t('Language')}>
        {LANGS.map((l) => (
          <button
            key={l.id}
            className={`btn btn-small${lang === l.id ? ' is-active' : ''}`}
            aria-pressed={lang === l.id}
            title={l.name}
            lang={l.id}
            onClick={() => setLang(l.id)}
          >
            {l.label}
          </button>
        ))}
      </div>
      {editing && (
        <>
          <div className="topbar-group">
            <button className="btn" onClick={undo} disabled={!canUndo} title={t('Undo (Ctrl+Z)')}>
              {t('Undo')}
            </button>
            <button className="btn" onClick={redo} disabled={!canRedo} title={t('Redo (Ctrl+Shift+Z)')}>
              {t('Redo')}
            </button>
            <button className="btn" onClick={reset} title={t('Turn every effect off and restore default settings')}>
              {t('Reset')}
            </button>
          </div>
          <div className="topbar-group export">
            <select
              aria-label={t('Export format')}
              value={exportFormat}
              onChange={(e) => set({ exportFormat: e.target.value as ExportFormat })}
            >
              <option value="png">PNG</option>
              <option value="jpeg">JPG</option>
              <option value="webp">WebP</option>
            </select>
            {exportFormat !== 'png' && (
              <label className="quality">
                <span>
                  {t('Quality')} {exportQuality}
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={exportQuality}
                  aria-label={t('Export quality')}
                  onChange={(e) => set({ exportQuality: Number(e.target.value) })}
                />
              </label>
            )}
            {exportFormat === 'jpeg' && source?.alpha && (
              <input
                type="color"
                className="export-fill"
                value={exportFill}
                aria-label={t('Colour under transparent areas')}
                title={t('Colour under transparent areas')}
                onChange={(e) => set({ exportFill: e.target.value })}
              />
            )}
            <button className="btn btn-accent" onClick={onExport} disabled={!source || exporting}>
              {t(exporting ? 'Exporting…' : 'Export')}
            </button>
            {showRight && (
              <button className="btn btn-small" onClick={onOpenRight} aria-label={t('Export')} title={t('Export')}>
                ⬇
              </button>
            )}
          </div>
        </>
      )}
    </header>
  );
}
