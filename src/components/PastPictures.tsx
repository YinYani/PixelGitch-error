import { useEffect, useRef, useState } from 'react';
import { downloadBlob } from '../engine/export';
import { useT, type TextKey } from '../i18n';
import { zip } from '../media/metadata';
import { makeFile, uniqueNames, type SaveKind } from '../media/saveSet';
import { LIMIT, usePictures } from '../store/pictures';
import { useUi } from '../store/ui';
import { forgetWork, shareWork } from '../store/works';

const SAVE_ALL: Record<SaveKind, TextKey> = {
  editor: 'Save all pictures (ZIP)',
  gif: 'Save all GIFs (ZIP)',
  convert: 'Convert all (ZIP)',
};

type Saving = { status: 'busy'; at: number; of: number; share: number } | { status: 'done'; text: TextKey; details: string[] };

/**
 * The set of pictures: a press opens one with the settings that belong to it.
 * `kind` tells how pictures are saved from here; without it they can only be chosen.
 */
export function PastPictures({ onPick, kind }: { onPick: (file: File) => void; kind?: SaveKind }) {
  const t = useT();
  const list = usePictures((s) => s.list);
  const current = usePictures((s) => s.current);
  const open = useUi((s) => s.source !== null);
  const { file, remove, clear } = usePictures.getState();
  const [saving, setSaving] = useState<Saving | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  if (!list.length) return null;

  const pick = async (id: string) => {
    const found = await file(id);
    if (found) onPick(found);
    // The browser has thrown the file away.
    else remove(id);
  };

  const save = async (ids: string[]) => {
    if (!kind) return;
    work.current?.abort();
    const mine = new AbortController();
    work.current = mine;
    const live = () => work.current === mine;
    const made: { name: string; blob: Blob }[] = [];
    const details: string[] = [];
    for (const [i, id] of ids.entries()) {
      const show = (share: number) => live() && !mine.signal.aborted && setSaving({ status: 'busy', at: i + 1, of: ids.length, share });
      show(0);
      const name = list.find((p) => p.id === id)?.name ?? '';
      try {
        const one = await makeFile(id, kind, mine.signal, show);
        if (one) made.push(one);
        else details.push(`${name}: ${t('does not move, tick an effect for it')}`);
      } catch (err) {
        if (!mine.signal.aborted) details.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (mine.signal.aborted) break;
    }
    if (!live()) return;
    if (mine.signal.aborted) return setSaving({ status: 'done', text: 'Stopped', details: [] });
    if (ids.length === 1 && made.length) downloadBlob(made[0].blob, made[0].name);
    else if (made.length) {
      const names = uniqueNames(made);
      const files = await Promise.all(
        made.map(async ({ blob }, i) => ({ name: names[i], data: new Uint8Array(await blob.arrayBuffer()) })),
      );
      downloadBlob(new Blob([zip(files)], { type: 'application/zip' }), `pictures-PixelGitch-error-${kind}.zip`);
    }
    setSaving({ status: 'done', text: details.length ? 'Not everything was saved' : 'Saved', details });
  };

  const busy = saving?.status === 'busy';
  return (
    <div className="past-pictures" data-testid="past-pictures">
      <div className="section-head">
        <h3>
          {t('My pictures')} {list.length}/{LIMIT}
        </h3>
        <button
          type="button"
          className="btn btn-small past-clear"
          aria-label={`${t('Clear')}: ${t('My pictures')}`}
          onClick={() => {
            if (!window.confirm(t('Remove all pictures and their settings?'))) return;
            forgetWork(list.map((p) => p.id));
            clear();
          }}
        >
          {t('Clear')}
        </button>
      </div>
      {kind && <p className="hint">{t('Every picture keeps its own settings. Press one to open it.')}</p>}
      <ul>
        {list.map((p) => (
          <li key={p.id} className={open && p.id === current ? 'is-current' : undefined}>
            <button
              type="button"
              className="past-item"
              title={p.name}
              aria-label={`${t('Open')}: ${p.name}`}
              aria-current={open && p.id === current}
              onClick={() => void pick(p.id)}
            >
              <img src={p.thumb} alt="" />
            </button>
            {kind && (
              <button
                type="button"
                className="past-remove past-save"
                disabled={busy}
                title={t('Save this one')}
                aria-label={`${t('Save this one')}: ${p.name}`}
                onClick={() => void save([p.id])}
              >
                ↓
              </button>
            )}
            <button
              type="button"
              className="past-remove"
              aria-label={`${t('Delete')}: ${p.name}`}
              onClick={() => {
                forgetWork([p.id]);
                remove(p.id);
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {kind && list.length > 1 && (
        <div className="past-actions">
          <button type="button" className="btn btn-small past-save-all" disabled={busy} onClick={() => void save(list.map((p) => p.id))}>
            {t(SAVE_ALL[kind])}
          </button>
          {open && (
            <button
              type="button"
              className="btn btn-small past-share"
              disabled={busy}
              onClick={() => window.confirm(t('Give the settings of the open picture to all the others?')) && shareWork()}
            >
              {t('Same settings for all')}
            </button>
          )}
        </div>
      )}
      {saving?.status === 'busy' && (
        <div className="media-work" aria-live="polite">
          <span>
            {t('Saving')} {saving.at}/{saving.of}
          </span>
          <progress max={1} value={(saving.at - 1 + saving.share) / saving.of} />
          <button type="button" className="btn btn-small past-stop" onClick={() => work.current?.abort()}>
            {t('Cancel')}
          </button>
        </div>
      )}
      {saving?.status === 'done' && (
        <div className={saving.details.length ? 'error past-result' : 'hint past-result'} role="status">
          {t(saving.text)}
          {saving.details.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
      )}
    </div>
  );
}
