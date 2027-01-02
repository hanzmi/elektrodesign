import { type Id, removeVisualView, saveVisualView } from '@ed/core';
import { type RefObject, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import type { Stage } from './Visual3D';
import { useVisualState } from './visual-state';
import type { Pose } from './visual-three';

const SIZES = ['1920x1080', '1280x720', '3840x2160', '1080x1920'] as const;
/** Uložené kamery a snímek stejné scény do PNG. */
export function VisualViews({
  stage,
  floorId,
  revision,
  onError,
}: {
  stage: RefObject<Stage | null>;
  floorId: Id;
  revision: string;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const view = useVisualState();
  const [name, setName] = useState('');
  const [size, setSize] = useState<(typeof SIZES)[number]>('1920x1080');
  const [stamp, setStamp] = useState(true);
  const [busy, setBusy] = useState(false);
  const views = p.visual?.views ?? [];
  const axes = ([x, z, y]: Pose['position']) => ({ x, y, z });
  return (
    <details open className="visual-card">
      <summary>{t('visual.views.title')}</summary>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const pose = stage.current?.pose();
          if (!pose) return;
          dispatch(
            saveVisualView({
              id: crypto.randomUUID(),
              name: name.trim() || t('visual.views.default', { n: views.length + 1 }),
              ...{ kind: 'orbit', fovDeg: 44, exposure: view.exposure },
              position: axes(pose.position),
              target: axes(pose.target),
              floorId: view.open ? floorId : null,
            }),
          );
          setName('');
        }}
      >
        <input
          data-testid="view-name"
          aria-label={t('visual.views.name')}
          placeholder={t('visual.views.name')}
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button data-testid="view-save">{t('visual.views.save')}</button>
      </form>
      <ul>
        {views.map((v) => (
          <li key={v.id} data-testid="saved-view">
            <button
              onClick={() => {
                const back = (q: typeof v.position): Pose['position'] => [q.x, q.z, q.y];
                stage.current?.go({ position: back(v.position), target: back(v.target) }, v.fovDeg);
                view.set({
                  open: v.floorId !== null,
                  ...(v.exposure !== undefined && { exposure: v.exposure }),
                });
              }}
            >
              {v.name}
            </button>
            <button
              aria-label={t('visual.remove', { name: v.name })}
              onClick={() => dispatch(removeVisualView({ id: v.id }))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="row">
        <label>
          {t('visual.shot.size')}{' '}
          <select
            data-testid="shot-size"
            value={size}
            onChange={(e) => setSize(e.target.value as typeof size)}
          >
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s.replace('x', ' × ')}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={stamp} onChange={() => setStamp(!stamp)} />{' '}
          {t('visual.shot.stamp')}
        </label>
        <button
          data-testid="shot-save"
          disabled={busy}
          onClick={() => {
            const [width, height] = size.split('x').map(Number) as [number, number];
            setBusy(true);
            void (async () => {
              try {
                if (!stage.current) throw new Error(t('visual.noGpu'));
                const blob = await stage.current.shoot({
                  ...{ width, height, background: view.background },
                  note: stamp ? t('visual.shot.note', { name: p.name, revision }) : null,
                });
                downloadBytes(
                  new Uint8Array(await blob.arrayBuffer()),
                  `${p.name}-${revision}.png`,
                  'image/png',
                );
              } catch (e) {
                onError(t('visual.shot.failed', { why: e instanceof Error ? e.message : '' }));
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          {t('visual.shot.save')}
        </button>
      </div>
    </details>
  );
}
