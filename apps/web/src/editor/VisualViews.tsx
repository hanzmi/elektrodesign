import { type Id, removeVisualView, saveVisualView } from '@ed/core';
import { cameraInside, floorUnder, safeSpot, walkWorld } from '@ed/geometry';
import { type ComponentProps, type RefObject, Suspense, lazy, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import type { Stage } from './Visual3D';
import { openSet } from './WalkPanel';
import { useVisualState } from './visual-state';
import type { Pose } from './visual-three';

const PresentationDialog = lazy(() =>
  import('./PresentationDialog').then((m) => ({ default: m.PresentationDialog })),
);
const QualityImageDialog = lazy(() =>
  import('./QualityImage').then((m) => ({ default: m.QualityImageDialog })),
);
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
  const [clip, setClip] = useState(false);
  const [quality, setQuality] = useState<ComponentProps<typeof QualityImageDialog>['current']>();
  const views = p.visual?.views ?? [];
  const walking = view.camera !== 'orbit';
  const blocked = useMemo(
    () => new Set(views.filter((v) => cameraInside(p, v.position)).map((v) => v.id)),
    [p, views],
  );
  const walk = (v: (typeof views)[number], safe: boolean) => {
    const d = { x: v.target.x - v.position.x, y: v.target.y - v.position.y };
    const feetMm = v.position.z - view.eyeMm;
    const at = { x: v.position.x, y: v.position.y, feetMm };
    const free = safe ? safeSpot(walkWorld(p), at, feetMm, openSet()) : at;
    if (!free) return onError(t('visual.views.noSafe'));
    view.set({
      ...{ camera: 'walk', fovDeg: v.fovDeg, walkBlock: null },
      walker: {
        ...free,
        yawDeg: (Math.atan2(d.y, d.x) * 180) / Math.PI,
        pitchDeg: (Math.atan2(v.target.z - v.position.z, Math.hypot(d.x, d.y)) * 180) / Math.PI,
      },
    });
  };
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
              ...{ kind: walking ? 'walk' : 'orbit', fovDeg: walking ? view.fovDeg : 44 },
              exposure: view.exposure,
              position: axes(pose.position),
              target: axes(pose.target),
              floorId:
                walking && view.walker
                  ? floorUnder(p, view.walker.feetMm)
                  : view.open
                    ? floorId
                    : null,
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
                if (v.exposure !== undefined) view.set({ exposure: v.exposure });
                if (v.kind === 'walk') return walk(v, false);
                const back = (q: typeof v.position): Pose['position'] => [q.x, q.z, q.y];
                view.set({ open: v.floorId !== null, camera: 'orbit' });
                const pose = { position: back(v.position), target: back(v.target) };
                // z procházky se napřed vymění kamera
                if (walking) setTimeout(() => stage.current?.go(pose, v.fovDeg), 60);
                else stage.current?.go(pose, v.fovDeg);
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
            {blocked.has(v.id) && (
              <span role="status" data-testid="view-blocked">
                {t('visual.views.inside')}{' '}
                <button data-testid="view-safe" onClick={() => walk(v, true)}>
                  {t('visual.walk.safe')}
                </button>
              </span>
            )}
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
        <button
          data-testid="image-open"
          onClick={() => {
            const pose = stage.current?.pose();
            setQuality(
              pose
                ? {
                    ...{ kind: walking ? 'walk' : 'orbit', fovDeg: walking ? view.fovDeg : 44 },
                    ...{ position: axes(pose.position), target: axes(pose.target) },
                  }
                : null,
            );
          }}
        >
          {t('qualityImage.open')}
        </button>
        <button data-testid="clip-open" onClick={() => setClip(true)}>
          {t('presentation.open')}
        </button>
      </div>
      {clip && (
        <Suspense>
          <PresentationDialog onClose={() => setClip(false)} />
        </Suspense>
      )}
      {quality !== undefined && (
        <Suspense>
          <QualityImageDialog current={quality} onClose={() => setQuality(undefined)} />
        </Suspense>
      )}
    </details>
  );
}
