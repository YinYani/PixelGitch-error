import { useRef, useState } from 'react';
import { downloadBlob } from '../engine/export';
import { CATEGORIES, EFFECTS } from '../effects/registry';
import { useT, type TextKey } from '../i18n';
import { useEditor } from '../store/editor';
import { readPresetFile, serializePresetFile } from '../store/presetFile';
import { HYBRID_PRESETS, PRESETS } from '../store/presets';
import { useUi } from '../store/ui';
import { UploadZone } from './UploadZone';

interface LeftPanelProps {
  className?: string;
  onClose?: () => void;
}

export function LeftPanel({ className = '', onClose }: LeftPanelProps) {
  const t = useT();
  const category = useUi((s) => s.category);
  const setUi = useUi((s) => s.set);
  const effects = useEditor((s) => s.settings.effects);
  const activePreset = useEditor((s) => s.activePreset);
  const userPresets = useEditor((s) => s.userPresets);
  const { applyPreset, applyUserPreset, saveUserPreset, deleteUserPreset } = useEditor.getState();
  const { importUserPresets } = useEditor.getState();
  const [presetName, setPresetName] = useState('');
  const [presetStatus, setPresetStatus] = useState<{ key: TextKey; error: boolean } | null>(null);
  const presetFileRef = useRef<HTMLInputElement>(null);

  const exportPresetsFile = () => {
    const current = useEditor.getState();
    const list = current.userPresets.length > 0 ? current.userPresets : [{ name: t('Current settings'), settings: current.settings }];
    const blob = new Blob([serializePresetFile(list)], { type: 'application/json' });
    downloadBlob(blob, 'pixelgitch-error-presets.json');
    setPresetStatus({ key: 'Presets exported', error: false });
  };

  const importPresetsFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = await readPresetFile(file);
    if (!parsed.ok) {
      setPresetStatus({ key: parsed.error, error: true });
      return;
    }
    importUserPresets(parsed.presets);
    setPresetStatus({ key: 'Presets imported', error: false });
  };

  return (
    <aside className={`panel panel-left ${className}`}>
      <UploadZone save="editor" firstFrame />
      <section className="panel-section">
        <h2>{t('Effects')}</h2>
        <p className="hint">{t('Effects work one after another, from the first group to the last.')}</p>
        <nav className="categories">
          {CATEGORIES.map((c) => {
            const list = EFFECTS.filter((e) => e.category === c.id);
            const on = list.filter((e) => effects[e.id].enabled).length;
            return (
              <button
                key={c.id}
                className={`category${category === c.id ? ' is-active' : ''}`}
                onClick={() => {
                  setUi({ category: c.id });
                  onClose?.();
                }}
              >
                <span>{t(c.label)}</span>
                <span className={`badge${on ? ' is-on' : ''}`}>
                  {on}/{list.length}
                </span>
              </button>
            );
          })}
        </nav>
        <button type="button" className="btn gif-open" onClick={() => setUi({ mode: 'gif' })}>
          {t('GIF Effects')}
        </button>
      </section>
      {PRESETS.length > 0 && (
        <section className="panel-section">
          <h2>{t('Presets')}</h2>
          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                className={`preset${activePreset === p.name ? ' is-active' : ''}`}
                title={t(p.description)}
                onClick={() => {
                  applyPreset(p.name);
                  onClose?.();
                }}
              >
                {t(p.name)}
              </button>
            ))}
          </div>
        </section>
      )}
      {HYBRID_PRESETS.length > 0 && (
        <section className="panel-section">
          <h2>{t('Hybrid presets')}</h2>
          <div className="presets hybrid-presets">
            {HYBRID_PRESETS.map((p) => (
              <button
                key={p.name}
                className={`preset-btn hybrid-preset${activePreset === p.name ? ' is-active' : ''}`}
                title={t(p.description)}
                onClick={() => {
                  applyPreset(p.name);
                  onClose?.();
                }}
              >
                {t(p.name)}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="panel-section">
        <h2>{t('My presets')}</h2>
        <div className="preset-save">
          <input
            type="text"
            className="preset-name"
            value={presetName}
            maxLength={60}
            placeholder={t('Preset name')}
            aria-label={t('Preset name')}
            onChange={(e) => setPresetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && saveUserPreset(presetName)) setPresetName('');
            }}
          />
          <button
            type="button"
            className="btn btn-small"
            disabled={!presetName.trim()}
            onClick={() => {
              if (saveUserPreset(presetName)) setPresetName('');
            }}
          >
            {t('Save')}
          </button>
        </div>
        <div className="preset-file-actions">
          <button type="button" className="btn btn-small preset-import-btn" onClick={() => presetFileRef.current?.click()}>
            {t('Presets from file')}
          </button>
          <button type="button" className="btn btn-small preset-export-btn" onClick={exportPresetsFile}>
            {t('Presets to file')}
          </button>
          <input
            ref={presetFileRef}
            type="file"
            accept=".json,application/json"
            className="preset-file-input"
            data-testid="preset-file-input"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void importPresetsFile(file);
            }}
          />
        </div>
        {presetStatus && (
          <p className={`hint preset-status${presetStatus.error ? ' is-error' : ''}`} role="status" data-testid="preset-status">
            {t(presetStatus.key)}
          </p>
        )}
        {userPresets.length === 0 ? (
          <p className="hint">{t('No saved presets yet')}</p>
        ) : (
          <div className="presets user-presets">
            {userPresets.map((p) => (
              <div key={p.name} className="user-preset-row">
                <button
                  type="button"
                  className={`preset-btn user-preset${activePreset === p.name ? ' is-active' : ''}`}
                  onClick={() => {
                    applyUserPreset(p.name);
                    onClose?.();
                  }}
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  className="btn btn-small preset-delete"
                  title={t('Delete')}
                  aria-label={`${t('Delete')}: ${p.name}`}
                  onClick={() => deleteUserPreset(p.name)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  );
}
