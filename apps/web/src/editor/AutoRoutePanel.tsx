import {
  AUTO_ROUTE_MODES,
  type AutoRouteMode,
  type Id,
  SOCKET_TOPOLOGIES,
  type SocketTopology,
} from '@ed/core';
import {
  isAutoRouted,
  isKnxDevice,
  panelFeeder,
  autoRouteSettings,
  setAutoRoute,
  setCableFree,
  setCableReserves,
} from '@ed/electrical';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { autoCtx, useProjectStore } from '../store';
import { warningText } from '../proposalText';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import { startRoutePlan } from '../compute/routePlan';
import {
  metres,
  primePreview,
  useAnalysisInput,
  useCircuitRoutes,
  useRoutingOptions,
} from './routing';

/**
 * Automatický návrh kabelových tras zásuvek, svítidel a vypínačů: nastavení, návrh s náhledem ve výkresu,
 * materiál po obvodech. Bez rozpracovaného návrhu ukazuje současné trasy, takže se čísla mění
 * i při ručním posunu uzlů.
 */
export function AutoRoutePanel() {
  const { t } = useTranslation();
  const {
    project: p,
    routePlan: plan,
    setRoutePlan,
    updateSettings,
    settings,
    setAutoRouteOpen,
    hiddenCircuits,
    setHiddenCircuits,
    dispatch,
    batch,
    setFloor,
    requestFocus,
    floorId,
  } = useProjectStore();
  const opts = useRoutingOptions();
  const set = autoRouteSettings(p);
  const shown = useCircuitRoutes();
  /** Návrh je rozpracovaný: po změně nastavení (nebo modelu) se přepočítá. */
  const [wanted, setWanted] = useState(false);
  const input = useAnalysisInput();
  const computing = wanted && !plan;
  useEffect(() => {
    if (!computing) return;
    // změna projektu nebo zavření panelu rozdělaný výpočet zruší
    return startRoutePlan(input, (result) => {
      primePreview(result, opts);
      setRoutePlan(result.plan);
    });
  }, [computing, p, opts, setRoutePlan]);
  const discard = () => {
    setWanted(false);
    setRoutePlan(null);
  };
  if (!shown) return null;
  const { routes, colors } = shown;
  const hasOutlets = (Object.keys(p.devices) as Id[]).some(
    (id) =>
      isKnxDevice(opts.itemOf(p.devices[id]!.catalogCode)) ||
      isAutoRouted(p, opts, id) ||
      panelFeeder(p, id) !== null,
  );
  const toggle = (key: string) =>
    setHiddenCircuits(
      hiddenCircuits.includes(key)
        ? hiddenCircuits.filter((k) => k !== key)
        : [...hiddenCircuits, key],
    );
  const show = (c: { floorId: Id; x: number; y: number }) => {
    if (c.floorId !== floorId) setFloor(c.floorId);
    requestFocus([{ x: c.x, y: c.y }]);
  };

  return (
    <aside className="proposal-panel auto-route-panel" data-testid="auto-route-panel">
      <header>
        <h3>{t('autoRoute.title')}</h3>
        <button className="linklike" onClick={() => setAutoRouteOpen(false)}>
          {t('proposal.close')}
        </button>
      </header>
      <p className="hint">{t('autoRoute.intro')}</p>
      <p className="hint">{t('autoRoute.layingHint')}</p>
      {computing && (
        <p className="hint" role="status" data-testid="auto-route-computing">
          {t('autoRoute.computing')}{' '}
          <button data-testid="auto-route-cancel" onClick={discard}>
            {t('autoRoute.cancel')}
          </button>
        </p>
      )}
      {!plan && !computing && (
        <button
          className="primary"
          data-testid="auto-route-propose"
          disabled={!hasOutlets}
          onClick={() => setWanted(true)}
        >
          {t('autoRoute.propose')}
        </button>
      )}
      {!hasOutlets && <p className="hint">{t('autoRoute.noSockets')}</p>}

      <details>
        <summary data-testid="auto-route-settings">{t('autoRoute.settings')}</summary>
        <NumberField
          label={t('autoRoute.wallOffset')}
          value={set.wallOffsetMm}
          testId="auto-route-offset"
          onCommit={(v) => dispatch(setAutoRoute({ wallOffsetMm: v }))}
        />
        <p className="hint">{t('autoRoute.wallOffsetHint')}</p>
        <SelectField
          label={t('autoRoute.mode.title')}
          value={set.mode}
          testId="auto-route-mode"
          options={AUTO_ROUTE_MODES.map((m) => [m, t(`autoRoute.mode.${m}`)])}
          onChange={(v) => dispatch(setAutoRoute({ mode: v as AutoRouteMode }))}
        />
        <SelectField
          label={t('autoRoute.topology.title')}
          value={set.topology}
          testId="auto-route-topology"
          options={SOCKET_TOPOLOGIES.map((m) => [m, t(`autoRoute.topology.${m}`)])}
          onChange={(v) => dispatch(setAutoRoute({ topology: v as SocketTopology }))}
        />
        <label className="check">
          <input
            type="checkbox"
            data-testid="auto-route-shared"
            checked={set.sharedCorridors}
            onChange={(e) => dispatch(setAutoRoute({ sharedCorridors: e.target.checked }))}
          />
          {t('autoRoute.shared')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            data-testid="auto-route-doors"
            checked={set.allowDoors}
            onChange={(e) => dispatch(setAutoRoute({ allowDoors: e.target.checked }))}
          />
          {t('autoRoute.doors')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            data-testid="auto-route-walls"
            checked={set.allowWalls}
            onChange={(e) => dispatch(setAutoRoute({ allowWalls: e.target.checked }))}
          />
          {t('autoRoute.walls')}
        </label>
        <OptionalNumberField
          label={t('autoRoute.reserve')}
          value={p.cableReserves.pct ?? null}
          testId="auto-route-reserve"
          onCommit={(v) => dispatch(setCableReserves({ pct: v }))}
        />
        <p className="hint">{t('autoRoute.lockedHint')}</p>
      </details>

      {plan && (
        <>
          <p className="proposal-summary" data-testid="auto-route-summary">
            {t('autoRoute.corridors', {
              count: routes.totals.corridors,
              length: metres(routes.totals.corridorMm),
            })}
            {' · '}
            {t('autoRoute.summary', { added: plan.added, removed: plan.removed, kept: plan.kept })}
            {plan.rewired > 0 && ` · ${t('autoRoute.rewired', { count: plan.rewired })}`}
          </p>
          {plan.connected > 0 && (
            <p className="hint" data-testid="auto-route-connected">
              {t('autoRoute.connected', { count: plan.connected })}
              {plan.addedDevices.length > 0 &&
                ` ${t('autoRoute.addedDevices', { list: plan.addedDevices.join(', ') })}`}
            </p>
          )}
          {plan.warnings.length > 0 && (
            <ul className="proposal-warnings" data-testid="auto-route-warnings">
              {plan.warnings.map((w, i) => (
                <li key={i} data-code={w.code}>
                  {warningText(w, t, 'autoRoute.warning.')}
                </li>
              ))}
            </ul>
          )}
          {plan.drawnCables.length > 0 && (
            <>
              <button
                data-testid="auto-route-take-drawn"
                onClick={() =>
                  batch(
                    plan.drawnCables.map((deviceId) =>
                      setCableFree({ deviceId, kind: 'power', free: false }),
                    ),
                    t('autoRoute.takeDrawn', { count: plan.drawnCables.length }),
                  )
                }
              >
                {t('autoRoute.takeDrawn', { count: plan.drawnCables.length })}
              </button>
              <p className="hint">{t('autoRoute.takeDrawnHint')}</p>
            </>
          )}
          <div className="buttons">
            <button
              className="primary"
              data-testid="auto-route-apply"
              disabled={plan.commands.length === 0}
              onClick={() => {
                const { commands } = plan;
                discard();
                batch(commands, t('autoRoute.undoLabel'), autoCtx);
                if (
                  settings.linkLayer === 'power' &&
                  routes.circuits.some((c) => 'lineId' in c.circuit)
                )
                  updateSettings({ linkLayer: 'all' });
              }}
            >
              {t('proposal.apply')}
            </button>
            <button data-testid="auto-route-discard" onClick={discard}>
              {t('autoRoute.discard')}
            </button>
          </div>
        </>
      )}

      {!computing && routes.circuits.length > 0 && (
        <>
          <h4>{t(plan ? 'autoRoute.materialPlan' : 'autoRoute.material')}</h4>
          <table className="auto-route-table" data-testid="auto-route-table">
            <thead>
              <tr>
                <th>{t('autoRoute.col.circuit')}</th>
                <th title={t('autoRoute.col.routeHint')}>{t('autoRoute.col.route')}</th>
                <th title={t('autoRoute.col.cableHint')}>{t('autoRoute.col.cable')}</th>
              </tr>
            </thead>
            <tbody>
              {routes.circuits.map((c) => (
                <tr key={c.circuit.key} data-testid="auto-route-circuit">
                  <td>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!hiddenCircuits.includes(c.circuit.key)}
                        aria-label={t('autoRoute.showCircuit', { label: c.label })}
                        onChange={() => toggle(c.circuit.key)}
                      />
                      <span className="swatch" style={{ background: colors.get(c.label) }} />
                      {c.label}
                    </label>
                    {c.cables.some((k) => k.findings.includes('surfaceFeed')) && (
                      <small title={t('cable.finding.surfaceFeed')}>Ověřit přívod po povrchu</small>
                    )}
                    {c.cables.some((k) => k.findings.includes('lintelConflict')) ? (
                      <small title={t('cable.finding.lintelConflict')}>Kolize s překladem</small>
                    ) : (
                      c.missing > 0 && <small>{t('cables.missing', { n: c.missing })}</small>
                    )}
                  </td>
                  <td>{metres(c.routeMm)}</td>
                  <td>{c.cables.length > c.missing ? metres(c.cableMm) : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr data-testid="auto-route-total">
                <th>{t('autoRoute.total')}</th>
                <th>{metres(routes.totals.routeMm)}</th>
                <th>{metres(routes.totals.cableMm)}</th>
              </tr>
            </tfoot>
          </table>
          <p className="hint">{t('autoRoute.unit')}</p>
          {(['heightUnknown', 'reservesMissing'] as const)
            .filter((f) =>
              routes.circuits.some((c) => c.cables.some((x) => x.findings.includes(f))),
            )
            .map((f) => (
              <p key={f} className="hint" data-testid={`auto-route-${f}`}>
                {t(`autoRoute.${f}`)}
              </p>
            ))}
          <details>
            <summary>{t('autoRoute.detail')}</summary>
            <ul className="proposal-changes" data-testid="auto-route-detail">
              {routes.circuits.map((c) => (
                <li key={c.circuit.key}>
                  {t('autoRoute.circuitDetail', {
                    label: c.label,
                    outlets: c.circuit.outlets.length,
                    drop: metres(c.dropMm),
                    vertical: metres(c.verticalMm),
                    reserve: metres(c.reserveMm),
                    walls: c.penetrations,
                  })}
                  {c.missing > 0 && ` · ${t('cables.missing', { n: c.missing })}`}
                </li>
              ))}
            </ul>
          </details>
          <ul className="auto-route-types" data-testid="auto-route-types">
            <li data-testid="auto-route-corridors">
              {t('autoRoute.corridors', {
                count: routes.totals.corridors,
                length: metres(routes.totals.corridorMm),
              })}
            </li>
            {routes.totals.byType.map((x) => (
              <li key={x.cableType ?? ''}>
                {x.cableType ?? t('cables.unknownType')}: <strong>{metres(x.lengthMm)} m</strong>
              </li>
            ))}
            <li>{t('autoRoute.penetrations', { count: routes.totals.penetrations })}</li>
          </ul>
          <details open={routes.crossings.length > 0}>
            <summary data-testid="auto-route-crossings">
              {t('autoRoute.crossings', { count: routes.crossings.length })}
            </summary>
            <ul className="proposal-changes">
              {routes.crossings.map((c, i) => (
                <li key={i}>
                  <button className="linklike" onClick={() => show(c)}>
                    {c.circuits.join(' × ')}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      <p className="hint" data-testid="auto-route-disclaimer">
        {t('autoRoute.heating')} {t('autoRoute.disclaimer')}
      </p>
    </aside>
  );
}
