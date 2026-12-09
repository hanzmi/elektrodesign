import { type Id, ROUTE_LAYINGS, type RouteLaying } from '@ed/core';
import {
  moveRouteNode,
  removeRouteEdge,
  removeRouteNode,
  setRouteEdgeHeight,
  updateRouteEdge,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import { edgeOccupancy, metres, useCables } from './routing';

const EDITABLE = ROUTE_LAYINGS.filter((l) => l !== 'riser') as Exclude<RouteLaying, 'riser'>[];

/** Vlastnosti hrany nebo uzlu trasy (M4 C1): uložení, výška, kapacita, obsazenost a kabely. */
export function RouteProperties(props: { kind: 'routeNode' | 'routeEdge'; id: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch, select } = useProjectStore();
  const cables = useCables();
  if (props.kind === 'routeNode') {
    const n = p.routeNodes[props.id];
    if (!n) return null;
    return (
      <section className="panel" data-testid="route-properties">
        <h3>{t('route.node')}</h3>
        <NumberField
          label={t('route.height')}
          value={n.zMm}
          onCommit={(v) => dispatch(moveRouteNode({ id: n.id, x: n.x, y: n.y, zMm: v }))}
        />
        {Object.values(p.routeEdges)
          .filter((e) => e.laying === 'riser' && (e.a === n.id || e.b === n.id))
          .map((e) => {
            const other = p.routeNodes[e.a === n.id ? e.b : e.a];
            return (
              <button
                key={e.id}
                className="linklike"
                data-testid="route-riser-link"
                onClick={() => select({ kind: 'routeEdge', id: e.id })}
              >
                {t('route.riserEdge', {
                  from: p.floors[n.floorId]?.name ?? '',
                  to: other ? (p.floors[other.floorId]?.name ?? '') : '',
                })}
              </button>
            );
          })}
        <button onClick={() => dispatch(removeRouteNode({ id: n.id }))}>{t('route.delete')}</button>
      </section>
    );
  }
  const e = p.routeEdges[props.id];
  if (!e) return null;
  const a = p.routeNodes[e.a]!;
  const b = p.routeNodes[e.b]!;
  const used = edgeOccupancy(cables.list).get(e.id) ?? 0;
  const through = cables.list.filter((c) => c.edgeIds.includes(e.id));
  const riser = e.laying === 'riser';
  const len = Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(a.zMm - b.zMm);
  return (
    <section className="panel" data-testid="route-properties">
      <h3>
        {riser
          ? t('route.riserEdge', {
              from: p.floors[a.floorId]?.name ?? '',
              to: p.floors[b.floorId]?.name ?? '',
            })
          : t('route.edge')}
      </h3>
      {!riser && (
        <>
          <SelectField
            label={t('route.laying')}
            value={e.laying}
            testId="route-laying"
            options={EDITABLE.map((l) => [l, t(`laying.${l}`)])}
            onChange={(v) =>
              dispatch(updateRouteEdge({ id: e.id, laying: v as Exclude<RouteLaying, 'riser'> }))
            }
          />
          <NumberField
            label={t('route.height')}
            value={a.zMm}
            onCommit={(v) => dispatch(setRouteEdgeHeight({ id: e.id, zMm: v }))}
          />
          <p className="meta">
            {t('route.length', { m: metres(len) })}
            {e.wallId ? ` · ${t('route.wall')}` : ''}
          </p>
        </>
      )}
      <OptionalNumberField
        label={t('route.capacity')}
        value={e.maxCables}
        testId="route-capacity"
        onCommit={(v) => dispatch(updateRouteEdge({ id: e.id, maxCables: v }))}
      />
      <p
        className={e.maxCables !== null && used > e.maxCables ? 'error' : 'meta'}
        data-testid="route-used"
      >
        {e.maxCables !== null
          ? t('route.occupancy', { used, max: e.maxCables })
          : t('route.occupancyNoMax', { used })}
      </p>
      {through.length > 0 && (
        <>
          <h4>{t('route.cables')}</h4>
          <ul className="route-cables">
            {through.map((c) => (
              <li key={`${c.deviceId}#${c.kind}`}>
                <button
                  className="linklike"
                  onClick={() => select({ kind: 'device', id: c.deviceId })}
                >
                  {p.devices[c.deviceId]?.label || c.cableType || '?'}
                </button>{' '}
                <span className="meta">{c.cableType ?? ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <button onClick={() => dispatch(removeRouteEdge({ id: e.id }))}>{t('route.delete')}</button>
    </section>
  );
}
