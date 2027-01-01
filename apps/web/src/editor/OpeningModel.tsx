import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Color, Matrix4, type InstancedMesh } from 'three';
import { useThree } from '@react-three/fiber';
import { useTranslation } from 'react-i18next';
import type { Id, Opening } from '@ed/core';
import { type OpeningView, updateOpening } from '@ed/geometry';
import { useProjectStore } from '../store';
import { FormNumber } from '../ui/number-field';

const colors = {
  frame: '#364758',
  glass: '#75c7e9',
  leaf: '#bf9067',
  sill: '#b1bdc5',
  hardware: '#d7dce4',
  gate: '#687887',
  pocket: '#d6cdb9',
};
type Item = { view: OpeningView; part: OpeningView['parts'][number] };
function Batch({
  items,
  el,
  opacity,
  onPick,
}: {
  items: Item[];
  el: number;
  opacity: number;
  onPick: (id: Id) => void;
}) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new Matrix4(),
      color = new Color();
    items.forEach(({ view, part }, i) => {
      const {
        axis: { x, y },
        center,
        z0,
      } = view;
      const { u, v, z, width, height, depth } = part;
      m.set(
        x * width,
        0,
        -y * depth,
        center.x + x * u - y * v,
        0,
        height,
        0,
        z0 - el + z,
        y * width,
        0,
        x * depth,
        center.y + y * u + x * v,
        0,
        0,
        0,
        1,
      );
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color.set(colors[part.role]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, el, invalidate]);
  return items.length ? (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[undefined, undefined, items.length]}
      onClick={(e) => {
        if (
          e.instanceId === undefined ||
          e.delta >= 4 ||
          e.intersections.some((h) => h.object.name === 'device')
        )
          return;
        e.stopPropagation();
        onPick(items[e.instanceId]!.view.id);
      }}
    >
      <boxGeometry />
      <meshStandardMaterial
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity === 1}
        roughness={opacity === 1 ? 0.7 : 0.24}
      />
    </instancedMesh>
  ) : null;
}
export function OpeningModels({
  views,
  el,
  ghost,
  onPick,
}: {
  views: OpeningView[];
  el: number;
  ghost: boolean;
  onPick: (id: Id) => void;
}) {
  const { opaque, glass } = useMemo(() => {
    const opaque: Item[] = [],
      glass: Item[] = [];
    for (const view of views)
      for (const part of view.parts) (part.role === 'glass' ? glass : opaque).push({ view, part });
    return { opaque, glass };
  }, [views]);
  return (
    <>
      <Batch items={opaque} el={el} opacity={ghost ? 0.45 : 1} onPick={onPick} />
      <Batch items={glass} el={el} opacity={ghost ? 0.14 : 0.33} onPick={onPick} />
    </>
  );
}

export function OpeningDimensions({
  o,
  view,
  names,
}: {
  o: Opening;
  view: OpeningView;
  names: string[];
}) {
  const { t } = useTranslation();
  const [error, fail] = useState<string | null>(null);
  const locked = useProjectStore((s) => o.locked || s.project.walls[o.wallId]?.locked);
  const swing = o.swing;
  return (
    <details className="opening-size" data-testid="opening-dimensions">
      <summary>
        {t('model3.sizeOpening')} {o.code} · {o.widthMm} × {o.heightMm} mm
      </summary>
      {(names.length > 0 || o.blindCode) && (
        <p>
          {t('model3.related')} {[o.blindCode, ...names].filter(Boolean).join(' · ')}
        </p>
      )}
      {view.panels?.map((panel, i) => (
        <span key={i}>
          {i + 1}.{' '}
          {t(
            panel.slide === 'start'
              ? 'model3.start'
              : panel.slide === 'end'
                ? 'model3.end'
                : 'model3.fixed',
          )}{' '}
        </span>
      ))}
      {swing && !view.panels && (
        <p>
          {t(o.kind === 'pocketDoor' ? 'model3.pocket' : 'model3.hinge')}{' '}
          {t(swing.hinge === 'start' ? 'model3.start' : 'model3.end')}{' '}
          {o.kind !== 'pocketDoor' && t(swing.side === 'left' ? 'model3.left' : 'model3.right')}
        </p>
      )}
      {locked ? (
        <p>{t('model3.lockedOpening')}</p>
      ) : (
        <form
          key={[o.offsetMm, o.widthMm, o.heightMm, o.sillMm].join(':')}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const store = useProjectStore.getState();
            store.dispatch(
              updateOpening({
                id: o.id,
                widthMm: Number(form.get('w')),
                heightMm: Number(form.get('h')),
                sillMm: Number(form.get('s')),
                offsetMm: Number(form.get('x')),
              }),
            );
            fail(useProjectStore.getState().commandError);
          }}
        >
          <FormNumber
            label={t('opening.width')}
            name="w"
            required
            above={0}
            defaultValue={o.widthMm}
          />
          <FormNumber
            label={t('opening.height')}
            name="h"
            required
            above={0}
            defaultValue={o.heightMm}
          />
          <FormNumber label={t('opening.sill')} name="s" required min={0} defaultValue={o.sillMm} />
          <FormNumber
            label={t('opening.offset')}
            name="x"
            required
            min={0}
            defaultValue={o.offsetMm}
          />
          <button type="submit">{t('model3.applyOpening')}</button>
          {error && <span role="alert">{error}</span>}
        </form>
      )}
    </details>
  );
}
