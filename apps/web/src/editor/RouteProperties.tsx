import {
  type Id,
  effectiveRouteNodes,
  isPipe,
  LV_SEPARATIONS,
  MEDIA_OF,
  type PipeMedium,
  type LvSeparation,
  ROUTE_DISCIPLINES,
  ROUTE_LAYINGS,
  type RouteDiscipline,
  type RouteLaying,
} from '@ed/core';
import {
  moveRouteNode,
  removeRoute,
  renameRoute,
  setEdgeRoute,
  setRouteDiscipline,
  setRouteEdgeLocked,
  setRouteEdgeHeight,
  updateRouteEdge,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { RemoveButton } from './RemoveButton';
import { useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { edgeOccupancy, metres, useLiveCables } from './routing';
import { Section, SelectionCard } from './SelectionCard';
import { Action } from '../ui/controls';

const EDITABLE = ROUTE_LAYINGS.filter((l) => l !== 'riser') as Exclude<RouteLaying, 'riser'>[];

/** Vlastnosti hrany nebo uzlu trasy (M4 C1): uložení, výška, kapacita, obsazenost a kabely. */
export function RouteProperties(props: { kind: 'routeNode' | 'routeEdge'; id: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch, batch, select } = useProjectStore();
  const cables = useLiveCables();
  const nodes = effectiveRouteNodes(p);
  if (props.kind === 'routeNode') {
    const n = nodes[props.id];
    if (!n) return null;
    return (
      <SelectionCard
        of={{ kind: 'routeNode', id: n.id }}
        testId="route-properties"
        title={t('route.node')}
        place={p.floors[n.floorId]?.name ?? ''}
      >
        <p className="meta" data-testid="route-position">
          x {Math.round(n.x)} mm, y {Math.round(n.y)} mm
        </p>
        <NumberField
          label={t('route.height')}
          value={n.zMm}
          onCommit={(v) => dispatch(moveRouteNode({ id: n.id, x: n.x, y: n.y, zMm: v }))}
        />
        {Object.values(p.routeEdges)
          .filter((e) => e.laying === 'riser' && (e.a === n.id || e.b === n.id))
          .map((e) => {
            const other = nodes[e.a === n.id ? e.b : e.a];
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
        <RemoveButton of={{ kind: 'routeNode', id: n.id }} label={t('route.delete')} />
      </SelectionCard>
    );
  }
  const e = p.routeEdges[props.id];
  if (!e) return null;
  const a = nodes[e.a]!;
  const b = nodes[e.b]!;
  const used = edgeOccupancy(cables.list).get(e.id) ?? 0;
  const through = cables.list.filter((c) => c.edgeIds.includes(e.id));
  const riser = e.laying === 'riser';
  const len = Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(a.zMm - b.zMm);
  const route = p.routes[e.routeId];
  const pipe = !!route && isPipe(route.discipline);
  const routeEdges = Object.values(p.routeEdges).filter((x) => x.routeId === e.routeId);
  const routeLen = routeEdges.reduce((sum, x) => {
    const na = nodes[x.a];
    const nb = nodes[x.b];
    if (!na || !nb) return sum;
    const dz =
      na.floorId === nb.floorId
        ? Math.abs(na.zMm - nb.zMm)
        : Math.abs(
            (p.floors[na.floorId]?.elevationMm ?? 0) +
              na.zMm -
              (p.floors[nb.floorId]?.elevationMm ?? 0) -
              nb.zMm,
          );
    return sum + Math.hypot(na.x - nb.x, na.y - nb.y) + dz;
  }, 0);
  const sameKind = Object.values(p.routes)
    .filter((r) =>
      Object.values(p.routeEdges).some(
        (x) => x.routeId === r.id && (x.laying === 'riser') === riser,
      ),
    )
    .sort((x, y) => x.label.localeCompare(y.label, 'cs', { numeric: true }));
  return (
    <SelectionCard
      of={{ kind: 'routeEdge', id: e.id }}
      testId="route-properties"
      kind={
        riser
          ? t('route.riserEdge', {
              from: p.floors[a.floorId]?.name ?? '',
              to: p.floors[b.floorId]?.name ?? '',
            })
          : t('route.edge')
      }
      title={route?.label || t('route.edge')}
      place={p.floors[a.floorId]?.name ?? ''}
      locked={e.locked}
    >
      <Section id="params">
        {route && (
          <>
            <TextField
              label={t('route.label')}
              value={route.label}
              testId="route-label"
              onCommit={(v) => dispatch(renameRoute({ id: route.id, label: v }))}
            />
            <SelectField
              label={t('route.routeOf')}
              value={e.routeId}
              testId="route-of"
              options={[
                ...sameKind.map((r) => [r.id, r.label] as [string, string]),
                ['__new', t('route.newRoute')],
              ]}
              onChange={(v) =>
                dispatch(setEdgeRoute({ edgeId: e.id, routeId: v === '__new' ? null : (v as Id) }))
              }
            />
            <SelectField
              label={t('route.discipline.title')}
              value={route.discipline}
              testId="route-discipline"
              options={ROUTE_DISCIPLINES.map((d) => [d, t(`route.discipline.${d}`)])}
              onChange={(v) =>
                dispatch(setRouteDiscipline({ id: route.id, discipline: v as RouteDiscipline }))
              }
            />
            {pipe && (
              <OptionalNumberField
                label={t('route.diameter')}
                value={route.diameterMm ?? null}
                testId="route-diameter"
                onCommit={(v) => dispatch(setRouteDiscipline({ id: route.id, diameterMm: v }))}
              />
            )}
            {route.discipline === 'earthing' && (
              <TextField
                label={t('earthing.material')}
                value={route.material ?? ''}
                testId="route-material"
                onCommit={(v) =>
                  dispatch(setRouteDiscipline({ id: route.id, material: v.trim() || null }))
                }
              />
            )}
            {pipe && route.discipline !== 'earthing' && (
              <OptionalNumberField
                label={t('services.bore')}
                value={route.boreMm ?? null}
                testId="route-bore"
                onCommit={(v) => dispatch(setRouteDiscipline({ id: route.id, boreMm: v }))}
              />
            )}
            {(route.discipline === 'water' ||
              route.discipline === 'ventilation' ||
              route.discipline === 'earthing') && (
              <SelectField
                label={t(
                  route.discipline === 'earthing' ? 'earthing.purpose' : 'services.mediumTitle',
                )}
                value={route.medium ?? ''}
                testId="route-medium"
                options={[
                  ['', '—'],
                  ...MEDIA_OF[route.discipline].map(
                    (m) => [m, t(`services.medium.${m}`)] as [string, string],
                  ),
                ]}
                onChange={(v) =>
                  dispatch(
                    setRouteDiscipline({ id: route.id, medium: (v || null) as PipeMedium | null }),
                  )
                }
              />
            )}
            {route.discipline === 'all' && (
              <SelectField
                label={t('route.separation.title')}
                value={route.lvSeparation ?? ''}
                testId="route-separation"
                options={[
                  ['', t('route.separation.none')],
                  ...LV_SEPARATIONS.map((x) => [x, t(`route.separation.${x}`)] as [string, string]),
                ]}
                onChange={(v) =>
                  dispatch(
                    setRouteDiscipline({
                      id: route.id,
                      lvSeparation: v === '' ? null : (v as LvSeparation),
                    }),
                  )
                }
              />
            )}
            <p className="meta" data-testid="route-summary">
              {t('route.routeSummary', {
                label: route.label,
                edges: routeEdges.length,
                m: metres(routeLen),
              })}
            </p>
          </>
        )}
      </Section>
      <Section id="place">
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
      </Section>
      <Section id="results">
        {!pipe && (
          <>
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
          </>
        )}
        {through.length > 0 && (
          <>
            <h4>{t('route.cables')}</h4>
            <ul className="route-cables">
              {through.map((c) => (
                <li key={`${c.deviceId}#${c.kind}#${c.port}`}>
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
      </Section>
      <Section id="advanced">
        <label className="check">
          <input
            type="checkbox"
            data-testid={routeEdges.length === 1 ? 'route-lock' : 'route-lock-all'}
            checked={routeEdges.every((x) => x.locked)}
            onChange={(ev) => {
              const locked = ev.target.checked;
              batch(
                routeEdges
                  .filter((x) => x.locked !== locked)
                  .map((x) => setRouteEdgeLocked({ id: x.id, locked })),
                t(locked ? 'route.lockAll' : 'route.unlockAll'),
              );
            }}
          />
          {t('route.lockAll')} ({route?.label})
        </label>
        {routeEdges.length > 1 && (
          <label className="check">
            <input
              type="checkbox"
              data-testid="route-lock"
              checked={e.locked}
              onChange={(ev) =>
                dispatch(setRouteEdgeLocked({ id: e.id, locked: ev.target.checked }))
              }
            />
            {t('route.locked')}
          </label>
        )}
      </Section>
      <div className="row">
        <RemoveButton of={{ kind: 'routeEdge', id: e.id }} label={t('route.delete')} />
        {route && routeEdges.length > 1 && (
          <Action
            reason={routeEdges.some((x) => x.locked) ? t('menu.locked') : undefined}
            onClick={() => dispatch(removeRoute({ id: route.id }))}
          >
            {t('route.deleteRoute')}
          </Action>
        )}
      </div>
    </SelectionCard>
  );
}
