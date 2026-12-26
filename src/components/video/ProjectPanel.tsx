import { useRef, useState } from 'react';
import { useLang, useT } from '../../i18n';
import { isDirty, useProjects } from '../../store/projects';
import { useVideo } from '../../store/video';
import { PROJECT_EXTENSION } from '../../video/project/file';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { formatBytes } from '../media/shared';
import { Section } from '../Panel';

/** The open project: its name, where it is saved, and the others. */
export function ProjectPanel() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const project = useVideo((s) => s.project);
  const s = useProjects();
  const { rename, setNaming, save, saveAs, open, startNew, remove, exportFile, importFile } = s;
  const input = useRef<HTMLInputElement>(null);
  const [next, setNext] = useState<string | null>(null);
  const dirty = isDirty(s, project);
  const busy = !!s.busy;
  const time = (at: number) => new Date(at).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' });
  const finish = () => {
    void saveAs(next ?? s.name);
    setNext(null);
  };
  return (
    <Section title={t('Project')} data-testid="project-panel">
      <input type="text" className="preset-name" aria-label={t('Project name')} value={s.name} onChange={(e) => rename(e.target.value)} />
      <div className="fx-tools">
        <Button small look={dirty ? 'accent' : undefined} disabled={busy} data-project="save" title="Ctrl+S" onClick={() => void save()}>
          {t('Save')}
        </Button>
        <Button small active={s.naming} disabled={busy} data-project="save-as" title="Ctrl+Shift+S" onClick={() => setNaming(!s.naming)}>
          {t('Save as')}
        </Button>
        <Button small disabled={busy} data-project="new" onClick={() => void startNew()}>
          {t('New project')}
        </Button>
      </div>
      {s.naming && (
        <form
          className="project-naming"
          onSubmit={(e) => {
            e.preventDefault();
            finish();
          }}
        >
          <input type="text" autoFocus aria-label={t('New name')} value={next ?? s.name} onChange={(e) => setNext(e.target.value)} />
          <Button small type="submit" disabled={busy}>
            OK
          </Button>
        </form>
      )}
      <div className="fx-tools">
        <Button small disabled={busy} data-project="export" title={t('One file with all videos, pictures, sounds and fonts, for another device')} onClick={() => void exportFile()}>
          {t('To a file')}
        </Button>
        <Button small disabled={busy} data-project="import" onClick={() => input.current?.click()}>
          {t('From a file')}
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          accept={`.${PROJECT_EXTENSION}`}
          data-testid="project-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = '';
          }}
        />
      </div>
      {s.busy ? (
        <p className="hint" role="status" data-testid="project-busy">
          {t(s.busy.label)} {s.busy.value !== null && `${Math.round(s.busy.value * 100)}%`}
        </p>
      ) : (
        <p className="hint" data-testid="project-state" data-dirty={dirty} data-auto={s.auto}>
          {s.auto === 'writing' ? t('Saving a copy…') : dirty ? (s.auto === 'done' ? t('Not saved, but a copy is kept in this browser') : t('Not saved')) : s.id ? t('Saved') : t('Changes are kept in this browser by themselves.')}
        </p>
      )}
      {[...(s.autoFault ? [s.autoFault] : []), ...s.notes].map((n, i) => (
        <p key={i} className={n.bad ? 'error' : 'hint'} role="status" data-testid="project-note">
          {t(n.text)} {n.detail}
        </p>
      ))}
      {s.list.length > 0 && (
        <details className="advanced project-list" data-testid="project-list">
          <summary>
            {t('My projects')} ({s.list.length})
          </summary>
          <ul className="video-assets">
            {s.list.map((x) => (
              <li key={x.id} data-saved={x.name} className={x.id === s.id ? 'is-current' : undefined}>
                <button type="button" className="video-asset" disabled={busy} title={t('Open')} onClick={() => void open(x)}>
                  <span className="video-thumb">{x.thumb ? <img src={x.thumb} alt="" /> : <Icon name="film" />}</span>
                  <span className="video-asset-text">
                    <span>{x.name}</span>
                    <small>
                      {x.draft ? `${t('Not saved')} · ` : ''}
                      {time(x.at)} · {formatBytes(x.bytes)}
                    </small>
                  </span>
                </button>
                <button type="button" className="video-mini" disabled={busy} title={t('Delete')} aria-label={`${t('Delete')}: ${x.name}`} onClick={() => void remove(x)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
