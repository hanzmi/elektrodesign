import type { Id, Passage, Project } from '@ed/core';
import type { RoutedCable, SpaceItem } from '@ed/electrical';
import { isCollision, spaceCheck } from '@ed/electrical';
import { type BuildingModel, approvePassage, removePassage, savePassage } from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
};
/** Vedle vedení zůstane prostup o tolik větší z každé strany; rozměr jde změnit. */
const CLEARANCE_MM = 10;
const PAGE = 50;

export function useSpaceCheck(p: Project, cables: readonly RoutedCable[]) {
  return useMemo(() => spaceCheck(p, cables), [p, cables]);
}

/** Prostupy a kolize rozvodů se skokem na místo, návrhem a schválením prostupu. */
export function SpaceCheck(props: {
  project: Project;
  report: ReturnType<typeof spaceCheck>;
  model: BuildingModel;
  onSection: (item: SpaceItem) => void;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const { project: p, report } = props;
  const store = useProjectStore();
  const [by, setBy] = useState('');
  const [page, setPage] = useState(PAGE);
  const collisions = report.items.filter(isCollision);
  const rest = report.items.filter((x) => !isCollision(x));
  const passages = p.passages;

  const name = (id: Id) => p.devices[id]?.label || p.devices[id]?.catalogCode || '?';
  const who = (x: SpaceItem) =>
    [
      ...x.routeIds.map(
        (id) => `${t(`route.discipline.${p.routes[id]!.discipline}`)} ${p.routes[id]!.label}`,
      ),
      ...(x.cables.length > 3
        ? [t('space.cables', { n: x.cables.length })]
        : x.cables.map((c) => `${name(c.deviceId)} → ${name(c.toDeviceId)}`)),
    ].join(', ');
  const jump = (x: Pick<SpaceItem, 'floorId' | 'x' | 'y'>) => {
    store.setMainView('plan');
    store.setFloor(x.floorId);
    store.setTool('select');
    store.updateSettings({ showRoutes: true });
    store.requestFocus([{ x: x.x, y: x.y }]);
    props.onLeave();
  };
  const propose = (x: SpaceItem) => {
    const size = (mm: number) => Math.max(20, Math.ceil(mm + 2 * CLEARANCE_MM));
    const [w, h] = [size(x.needMm.width), size(x.needMm.height)];
    // kruh jen pro kolmé vedení; šikmé a svislé potřebuje obdélník
    const round = Math.abs(w - h) < 1;
    store.dispatch(
      savePassage({
        name: '',
        floorId: x.floorId,
        x: x.x,
        y: x.y,
        zMm: x.zMm,
        shape: round ? 'round' : 'rect',
        widthMm: w,
        heightMm: round ? w : h,
      }),
    );
  };
  const row = (x: SpaceItem) => {
    const passage = x.passageId ? passages[x.passageId] : undefined;
    return (
      <li key={x.key} data-testid={`space-${x.kind}`} data-state={x.state}>
        <span>
          <strong>{t(`space.item.${x.kind}`)}</strong> · {p.floors[x.floorId]?.name}
          {x.zMm !== null && ` · ${t('space.height', { mm: Math.round(x.zMm) })}`} · {who(x)}
          {x.kind !== 'crossing' && ` · ${t(`space.state.${x.state}`)}`}
          {passage && ` ${size(passage)}`}
          {passage?.approval && ` (${passage.approval.by}, ${passage.approval.on})`}
        </span>
        <span className="space-actions">
          <button onClick={() => jump(x)} data-testid="space-jump">
            {t('space.jump')}
          </button>
          <button onClick={() => props.onSection(x)} data-testid="space-section">
            {t('space.toSection')}
          </button>
          {x.kind !== 'crossing' && x.state === 'open' && (
            <button onClick={() => propose(x)} data-testid="space-propose">
              {t('space.propose')}
            </button>
          )}
          {passage && x.state === 'planned' && (
            <button
              disabled={!by.trim()}
              title={by.trim() ? undefined : t('space.byHint')}
              data-testid="space-approve"
              onClick={() =>
                store.dispatch(
                  approvePassage({ id: passage.id, approval: { by: by.trim(), on: today() } }),
                )
              }
            >
              {t('space.approve')}
            </button>
          )}
          {passage?.approval && (
            <button
              data-testid="space-revoke"
              onClick={() => store.dispatch(approvePassage({ id: passage.id, approval: null }))}
            >
              {t('space.revoke')}
            </button>
          )}
          {passage && !passage.approval && (
            <Action kind="danger" onClick={() => store.dispatch(removePassage({ id: passage.id }))}>
              {t('space.remove')}
            </Action>
          )}
        </span>
      </li>
    );
  };
  const count = (s: SpaceItem['state']) => rest.filter((x) => x.state === s).length;
  return (
    <details className="space-check" data-testid="space-check">
      <summary data-testid="space-summary">
        {t('space.summary', { collisions: collisions.length, passages: rest.length })}
      </summary>
      <label>
        {t('space.by')}{' '}
        <input value={by} onChange={(e) => setBy(e.target.value)} data-testid="space-by" />
      </label>
      <h4>{t('space.collisions')}</h4>
      {collisions.length ? <ul>{collisions.slice(0, page).map(row)}</ul> : <p>{t('space.none')}</p>}
      <h4>
        {t('space.passages', {
          open: count('open'),
          planned: count('planned'),
          approved: count('approved'),
        })}
      </h4>
      <ul>{rest.slice(0, page).map(row)}</ul>
      {Math.max(collisions.length, rest.length) > page && (
        <button onClick={() => setPage(page + PAGE)}>{t('space.more')}</button>
      )}
      {report.unused.length > 0 && (
        <>
          <h4>{t('space.unused')}</h4>
          <ul>
            {report.unused.map((id) => (
              <li key={id}>
                <span>
                  {p.floors[passages[id]!.floorId]?.name} · {size(passages[id]!)}
                </span>
                <span className="space-actions">
                  <button onClick={() => jump(passages[id]!)}>{t('space.jump')}</button>
                  <Action kind="danger" onClick={() => store.dispatch(removePassage({ id }))}>
                    {t('space.remove')}
                  </Action>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {report.noDiameter.length > 0 && (
        <p className="hint">
          {t('space.noDiameter', {
            list: report.noDiameter.map((id) => p.routes[id]!.label).join(', '),
          })}
        </p>
      )}
      <p className="hint">{t('space.scope')}</p>
    </details>
  );
}

const size = (x: Passage) =>
  x.shape === 'round'
    ? `⌀ ${Math.round(x.widthMm)} mm`
    : `${Math.round(x.widthMm)} × ${Math.round(x.heightMm)} mm`;
