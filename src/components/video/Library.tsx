import { useRef, useState } from 'react';
import { useT } from '../../i18n';
import { useUi } from '../../store/ui';
import { currentComp, useVideo } from '../../store/video';
import { nestable } from '../../video/edit';
import { canLighten, dropLight, makeLight, useLights } from '../../video/light';
import { importPicture, mediaOf, VIDEO_ACCEPT } from '../../video/media';
import { exactFps, type Asset } from '../../video/model';
import { PROJECT_EXTENSION } from '../../video/project/file';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { useWork, WorkStatus } from '../media/shared';
import { STAGE_LABELS } from '../media/stages';
import { Section } from '../Panel';
import { AutoEdit } from './AutoEdit';
import { dragAsset } from './dragAsset';
import { DrawnButtons } from './drawn/DrawnButtons';
import { Generators } from './Generators';
import { ProjectPanel } from './ProjectPanel';
import type { AddFiles } from './VideoStudio';

const length = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Files and compositions of the project; from here they go to the timeline. */
export function Library({ addFiles, work, notes }: { addFiles: AddFiles; work: ReturnType<typeof useWork>; notes: string[] }) {
  const t = useT();
  const project = useVideo((s) => s.project);
  const comp = useVideo(currentComp);
  const source = useUi((s) => s.source);
  const { place, openComp, addComp, removeComp, removeAsset, renameAsset, addAsset } = useVideo.getState();
  const input = useRef<HTMLInputElement>(null);
  const lights = useLights((s) => s.ids);
  const [search, setSearch] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const inside = new Set(nestable(project, comp.id).map((c) => c.id));
  const found = project.assets.filter((a) => a.name.toLowerCase().includes(search.trim().toLowerCase()));

  const takeOpen = () =>
    void work.run(async () => {
      if (source) addAsset(await importPicture(source));
    });
  const lighten = (asset: Asset) =>
    void (lights.has(asset.id)
      ? dropLight(asset.id)
      : work.run((signal, show) =>
          makeLight(asset, signal, { progress: (stage, value) => show({ label: stage === 'work' ? 'Making a light copy' : STAGE_LABELS[stage], value }) }),
        ));
  const drop = (asset: Asset) => {
    const used = project.comps.some((c) => c.layers.some((l) => l.assetId === asset.id));
    if (!used || window.confirm(t('This file is on the timeline. Delete it together with its layers?'))) removeAsset(asset.id);
  };
  const about = (a: Asset) =>
    [a.width ? `${a.width}×${a.height}` : t('Sound'), a.duration ? length(a.duration) : ''].filter(Boolean).join(' · ');

  return (
    <aside className="panel video-library">
      <ProjectPanel />
      <Section>
        <div
          className="dropzone"
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
        >
          <span className="dropzone-title">{t('Drop files here')}</span>
          <span className="dropzone-sub">{t('Video, pictures, GIF, sound')}</span>
        </div>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={`${VIDEO_ACCEPT},.${PROJECT_EXTENSION}`}
          data-testid="video-input"
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        {source && (
          <Button small className="video-take" disabled={!!work.work} title={source.name} onClick={takeOpen}>
            {t('Take the open picture')}
          </Button>
        )}
        <WorkStatus state={work} />
        {notes.map((n, i) => (
          <p key={i} className="error" data-testid="video-note">
            {n}
          </p>
        ))}
      </Section>
      <AutoEdit work={work} />
      <Generators />
      <Section title={t('Files')}>
        <div className="fx-tools">
          <Button small icon="plus" onClick={() => place({ color: '#a855f7', name: t('Colour') })}>
            {t('Colour')}
          </Button>
          <Button small icon="plus" title={t('A layer whose effects change everything below it')} onClick={() => place({ adjust: t('Adjustment') })}>
            {t('Adjustment')}
          </Button>
        </div>
        {project.assets.length > 5 && (
          <input type="text" className="video-search" value={search} placeholder={t('Search')} aria-label={t('Search')} onChange={(e) => setSearch(e.target.value)} />
        )}
        {!project.assets.length && <p className="hint">{t('Nothing here yet.')}</p>}
        <ul className="video-assets">
          {found.map((a) => {
            const thumb = mediaOf(a.id)?.thumb;
            return (
              <li key={a.id} data-asset={a.name}>
                <button
                  type="button"
                  className="video-asset"
                  draggable
                  title={`${a.name}\n${t('Press or drag to the timeline')}`}
                  onDragStart={(e) => dragAsset.start(e, { assetId: a.id })}
                  onClick={() => place({ assetId: a.id })}
                >
                  <span className="video-thumb">{thumb ? <img src={thumb} alt="" draggable={false} /> : <Icon name="sound" />}</span>
                  {renaming !== a.id && (
                    <span className="video-asset-text">
                      <span>{a.name}</span>
                      <small>{about(a)}</small>
                    </span>
                  )}
                </button>
                {renaming === a.id && (
                  <input
                    type="text"
                    autoFocus
                    aria-label={t('Name')}
                    value={a.name}
                    onChange={(e) => renameAsset(a.id, e.target.value)}
                    onBlur={() => setRenaming(null)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setRenaming(null)}
                  />
                )}
                {canLighten(a) && (
                  <button
                    type="button"
                    className={`video-mini${lights.has(a.id) ? ' is-on' : ''}`}
                    data-light={a.name}
                    aria-pressed={lights.has(a.id)}
                    disabled={!!work.work}
                    title={t(lights.has(a.id) ? 'The preview plays a light copy; the video is saved from the source. Press to remove it.' : 'Make a light copy for a smooth preview')}
                    aria-label={`${t('Light copy')}: ${a.name}`}
                    onClick={() => lighten(a)}
                  >
                    ⚡
                  </button>
                )}
                <button type="button" className="video-mini" title={t('Rename')} aria-label={`${t('Rename')}: ${a.name}`} onClick={() => setRenaming(a.id)}>
                  ✎
                </button>
                <button type="button" className="video-mini" title={t('Delete')} aria-label={`${t('Delete')}: ${a.name}`} onClick={() => drop(a)}>
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
      <DrawnButtons />
      <Section
        title={t('Compositions')}
        action={
          <Button small icon="plus" className="video-add-comp" onClick={() => addComp(`${t('Composition')} ${project.comps.length + 1}`)}>
            {t('New')}
          </Button>
        }
      >
        <ul className="video-assets video-comps">
          {project.comps.map((c) => (
            <li key={c.id} className={c.id === comp.id ? 'is-current' : undefined}>
              <button
                type="button"
                className="video-asset"
                draggable={inside.has(c.id)}
                aria-current={c.id === comp.id}
                title={t('Open')}
                onDragStart={(e) => dragAsset.start(e, { compId: c.id })}
                onClick={() => openComp(c.id)}
              >
                <Icon name="film" />
                <span className="video-asset-text">
                  <span>{c.name}</span>
                  <small>
                    {c.width}×{c.height} · {length(c.length / exactFps(c.fps))}
                  </small>
                </span>
              </button>
              {inside.has(c.id) && (
                <button type="button" className="video-mini" title={t('Put into the open one')} aria-label={`${t('Put into the open one')}: ${c.name}`} onClick={() => place({ compId: c.id })}>
                  +
                </button>
              )}
              {project.comps.length > 1 && (
                <button
                  type="button"
                  className="video-mini"
                  title={t('Delete')}
                  aria-label={`${t('Delete')}: ${c.name}`}
                  onClick={() => (!c.layers.length || window.confirm(t('Delete this composition with its layers?'))) && removeComp(c.id)}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      </Section>
    </aside>
  );
}
