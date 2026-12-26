import { useT, type TextKey } from '../../i18n';
import { useVideo } from '../../store/video';
import { easeName, EASES, FREE_EASE, type EaseName } from '../../video/curve';
import { keyRef, limitsOf, moveKeys } from '../../video/keys';
import { exactFps, type Composition } from '../../video/model';
import { Tabs } from '../Tabs';
import type { KeyRow } from './keyRows';
import { LateNumber } from './LateNumber';

const EASE_NAMES: Record<EaseName, TextKey> = {
  linear: 'Linear',
  in: 'Ease in',
  out: 'Ease out',
  inOut: 'Ease in and out',
  bezier: 'Bezier',
};

/** Numbers and the kind of movement of the selected keys. */
export function KeyFields({ comp, rows, speed, onSpeed }: { comp: Composition; rows: readonly KeyRow[]; speed: boolean; onSpeed: (on: boolean) => void }) {
  const t = useT();
  const project = useVideo((s) => s.project);
  const keys = useVideo((s) => s.keys);
  const view = useVideo((s) => s.view);
  const { set, setKeys, editComp } = useVideo.getState();
  const fps = exactFps(comp.fps);
  const refs = new Set(keys);
  const chosen = rows.flatMap((row) =>
    row.keys.map((key, i) => ({ row, key, last: i === row.keys.length - 1 })).filter((x) => refs.has(keyRef(row.layer, row.value, x.key))),
  );
  const first = chosen[0];
  // A form of a mask is no number.
  const sameValue = chosen.every((x) => x.row.value === first.row.value && !x.key.shape);
  // The last key leads nowhere.
  const ways = [...new Set(chosen.filter((x) => !x.last).map((x) => easeName(x.key.ease)))];
  const begin = Math.min(...chosen.map((x) => x.row.layer.start + x.key.at));
  return (
    <div className="toolbar-group vk-tools">
      {view === 'curves' && (
        <Tabs
          label={t('Curves')}
          data="curve"
          value={speed ? 'speed' : 'value'}
          items={[
            { id: 'value', label: t('Value') },
            { id: 'speed', label: t('Speed') },
          ]}
          onChange={(id) => onSpeed(id === 'speed')}
        />
      )}
      {first ? (
        <>
          <label className="gif-fps">
            {t('Movement')}
            <select
              aria-label={t('Movement to the next key')}
              title={t('Movement to the next key')}
              disabled={!ways.length}
              value={ways.length === 1 ? ways[0] : ''}
              onChange={(e) => {
                const name = e.target.value as EaseName;
                setKeys({ ease: name === 'bezier' ? FREE_EASE : name === 'linear' ? undefined : EASES[name] });
                if (name === 'bezier') set({ view: 'curves' });
              }}
            >
              {ways.length !== 1 && <option value="">—</option>}
              {(Object.keys(EASE_NAMES) as EaseName[]).map((name) => (
                <option key={name} value={name}>
                  {t(EASE_NAMES[name])}
                </option>
              ))}
            </select>
          </label>
          <label className="gif-fps">
            {t('Time, s')}
            <LateNumber
              label={t('Time of the key, s')}
              value={begin / fps}
              min={0}
              max={comp.length / fps}
              step={0.01}
              onCommit={(s) => editComp((c, p) => moveKeys(p, c, refs, Math.round(s * fps) - begin))}
            />
          </label>
          {sameValue && (
            <label className="gif-fps">
              {t('Value')}
              <LateNumber
                key={first.row.value}
                label={t('Value of the key')}
                value={first.key.value}
                {...limitsOf(project, first.row.layer, first.row.value)}
                step={first.row.value === 'time' ? 0.01 : 1}
                onCommit={(value) => setKeys({ value })}
              />
            </label>
          )}
        </>
      ) : (
        <span className="vk-hint">{t(rows.length ? 'Press a key to change it, twice on the empty place to add one.' : 'No keys yet.')}</span>
      )}
    </div>
  );
}
