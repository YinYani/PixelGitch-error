import { downloadBlob, exportFilename, renderExport } from '../engine/export';
import { useLang, useT, type Lang, type TextKey } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi, type AppMode, type ExportFormat } from '../store/ui';
import { Button } from './Button';
import { NumberInput } from './NumberInput';
import { Range } from './Range';
import { Tabs } from './Tabs';
import { Tooltip } from './Tooltip';

const LANGS: { id: Lang; label: string; name: string }[] = [
  { id: 'ru', label: 'RU', name: 'Русский' },
  { id: 'en', label: 'EN', name: 'English' },
];

const MODES: { id: AppMode; label: TextKey }[] = [
  { id: 'editor', label: 'Editor' },
  { id: 'backgrounds', label: 'Backgrounds' },
  { id: 'gif', label: 'GIF Effects' },
  { id: 'media', label: 'Media Studio' },
  { id: 'video', label: 'Video Studio' },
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
    <header className={`topbar${editing ? ' is-editing' : ''}`}>
      {editing && showLeft && <Button small icon="menu" className="open-left" onClick={onOpenLeft} aria-label={t('Effects')} />}
      <h1 className="logo">
        PIXEL<span>//</span>ERROR
      </h1>
      <Tabs
        className="mode-switch"
        label={t('Sections')}
        data="mode"
        value={mode}
        items={MODES.map((m) => ({ id: m.id, label: t(m.label), className: 'mode-tab' }))}
        onChange={(next) => set({ mode: next })}
      />
      {editing && (
        <>
          <div className="topbar-group create">
            <Tooltip text={t('Randomize all effects and settings')}>
              <Button small look="rainbow" icon="shuffle" onClick={randomize} aria-label={t('Randomize')}>
                {t('Randomize')}
              </Button>
            </Tooltip>
            <Tooltip text={t('Seed for reproducible generation')}>
              <label className="seed">
                <span>{t('Seed')}</span>
                <NumberInput className="seed-input" min={0} max={2147483647} value={seed} aria-label={t('Seed')} onChange={setSeed} />
              </label>
            </Tooltip>
          </div>
          <div className="topbar-group history">
            <Tooltip text={t('Undo (Ctrl+Z)')}>
              <Button small icon="undo" onClick={undo} disabled={!canUndo}>
                {t('Undo')}
              </Button>
            </Tooltip>
            <Tooltip text={t('Redo (Ctrl+Shift+Z)')}>
              <Button small icon="redo" onClick={redo} disabled={!canRedo}>
                {t('Redo')}
              </Button>
            </Tooltip>
            <Tooltip text={t('Turn every effect off and restore default settings')}>
              <Button small icon="reset" onClick={reset}>
                {t('Reset')}
              </Button>
            </Tooltip>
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
                <Range
                  min={10}
                  max={100}
                  value={exportQuality}
                  aria-label={t('Export quality')}
                  onChange={(v) => set({ exportQuality: v })}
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
            <Button
              small
              look="accent"
              icon="download"
              aria-busy={exporting}
              onClick={onExport}
              disabled={!source || exporting}
              title={source ? undefined : t('No image yet')}
            >
              {t(exporting ? 'Exporting…' : 'Export')}
            </Button>
          </div>
        </>
      )}
      <Tabs
        className="lang-switch"
        label={t('Language')}
        data="lang"
        value={lang}
        items={LANGS.map((l) => ({ id: l.id, label: l.label, title: l.name, lang: l.id }))}
        onChange={setLang}
      />
      {editing && showRight && (
        <Button small icon="sliders" className="open-right" onClick={onOpenRight} aria-label={t('Effect settings')} />
      )}
    </header>
  );
}
