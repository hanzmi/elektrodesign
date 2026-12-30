import {
  AUTO_ROUTE_MODES,
  batchContext,
  type AutoRouteMode,
  type Id,
  SOCKET_TOPOLOGIES,
  type SocketTopology,
} from '@ed/core';
import { resolveDevice } from '@ed/geometry';
import {
  disconnectAll,
  cableTable,
  cableSizing,
  routeResetPlan,
  resetCableRoutes,
  removableConnections,
  isAutoRouted,
  isKnxDevice,
  isRackRouted,
  panelFeeder,
  autoRouteSettings,
  manualSocketCircuits,
  MODE_WEIGHTS,
  setRoutingWeight,
  setAutoRoute,
  setCableFree,
  setCableReserves,
} from '@ed/electrical';
import { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { autoCtx, useProjectStore } from '../store';
import { deviceCaption, warningText, wiringChangeText } from '../proposalText';
import { useCatalog } from '../catalog';
import { Action } from '../ui/controls';
import { useCircuitLabels } from './circuit-labels';
import './cables.css';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import { ProtectionSection } from './ProtectionDefaultsForm';
import { startRoutePlan, type Phase } from '../compute/routePlan';
import {
  metres,
  primePreview,
  useAnalysisInput,
  useRouteChanges,
  useCircuitRoutes,
  useRoutingOptions,
} from './routing';

/** Kolik míst je u upozornění vidět bez rozbalení. */
const PLACES = 4;
/** Nálezy kabelů, které se řeší na konkrétním místě výkresu. */
const CONFLICTS = ['lintelConflict', 'protectedArea', 'noRoute'] as const;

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
    setProposalOpen,
    hiddenCircuits,
    setHiddenCircuits,
    dispatch,
    batch,
    setFloor,
    requestFocus,
    select,
    floorId,
  } = useProjectStore();
  const removable = useMemo(() => removableConnections(p).length, [p]);
  const opts = useRoutingOptions();
  const set = autoRouteSettings(p);
  const shown = useCircuitRoutes();
  const changes = useRouteChanges();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  /** Návrh je rozpracovaný: po změně nastavení (nebo modelu) se přepočítá. */
  const [wanted, setWanted] = useState(false);
  const [routesOnly, setRoutesOnly] = useState(false);
  const [size, checkSize] = useState(true);
  const sizing = useMemo(() => {
    if (!size || !plan) return null;
    const { rows } = cableSizing(plan.preview, {
      ...opts,
      cables: cableTable(plan.preview, opts).rows,
    });
    const over = rows.filter((r) => r.load.status === 'over' || r.drop.status === 'over');
    const unknown = rows.filter((r) => r.load.status === 'unknown' || r.drop.status === 'unknown');
    return {
      total: rows.length,
      over: over.length,
      unknown: unknown.length,
      problems: over.map((r) => r.id).join(', '),
    };
  }, [plan, opts, size]);
  const [selectedCircuit, selectCircuit] = useState('');
  const choices = useMemo(
    () => (set.topology === 'chain' ? manualSocketCircuits(p, opts) : []),
    [p, opts, set.topology],
  );
  const manualSocketCircuit = choices.includes(selectedCircuit) ? selectedCircuit : '';
  const input = useAnalysisInput();
  const [phase, setPhase] = useState<Phase>('graph');
  const [comparison, pin] = useState<{
    mode: AutoRouteMode;
    cable: number;
    corridor: number;
    walls: number;
    missing: number;
  } | null>(null);
  const computing = wanted && !plan;
  useEffect(() => {
    if (!computing) return;
    // změna projektu nebo zavření panelu rozdělaný výpočet zruší
    return startRoutePlan(
      input,
      (result) => {
        primePreview(result, opts);
        setRoutePlan(result.plan);
      },
      undefined,
      routesOnly ? undefined : manualSocketCircuit || undefined,
      setPhase,
      routesOnly,
    );
  }, [computing, p, opts, setRoutePlan, manualSocketCircuit, routesOnly]);
  const discard = () => {
    selectCircuit('');
    setWanted(false);
    setRoutePlan(null);
  };
  if (!shown) return null;
  const { routes, colors } = shown;
  const covered = (Object.keys(p.devices) as Id[]).filter(
    (id) =>
      isKnxDevice(opts.itemOf(p.devices[id]!.catalogCode)) ||
      isAutoRouted(p, opts, id) ||
      isRackRouted(p, opts, id) ||
      panelFeeder(p, id) !== null,
  );
  const hasOutlets = covered.length > 0;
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

  const showDevice = (id: Id) => {
    const d = p.devices[id];
    const pose = d && resolveDevice(p, d)?.pose;
    if (!d || !pose) return;
    show({ floorId: d.floorId, x: pose.x, y: pose.y });
    select({ kind: 'device', id });
  };
  const link = (id: Id) => (
    <Action
      key={id}
      small
      kind="quiet"
      hint={deviceCaption(p, id, byCode, labels)}
      data-testid="auto-route-place"
      onClick={() => showDevice(id)}
    >
      {labels.get(id) ?? deviceCaption(p, id, byCode, labels)}
    </Action>
  );
  /** Odkazy na místa ve výkresu; delší seznam se rozbalí. */
  const places = (ids: readonly Id[]) => {
    return (
      <>
        <div className="route-places">{ids.slice(0, PLACES).map(link)}</div>
        {ids.length > PLACES && (
          <details>
            <summary>{t('autoRoute.morePlaces', { count: ids.length - PLACES })}</summary>
            <div className="route-places">{ids.slice(PLACES).map(link)}</div>
          </details>
        )}
      </>
    );
  };
  const signed = (mm: number) => (mm > 0 ? '+' : '') + metres(mm);
  const length = (mm: number | null) => (mm === null ? '—' : metres(mm));
  /** Kabely bez trasy, které už vysvětluje upozornění návrhu, se neopakují. */
  const explained = new Set(plan?.warnings.flatMap((w) => w.deviceIds ?? []));
  const issues = CONFLICTS.map((code) => ({
    code,
    ids: [
      ...new Set(
        routes.circuits.flatMap((c) =>
          c.cables
            .filter(
              (k) =>
                k.findings.includes(code) && (code !== 'noRoute' || !explained.has(k.deviceId)),
            )
            .map((k) => k.deviceId),
        ),
      ),
    ],
  })).filter((x) => x.ids.length);

  return (
    <aside className="proposal-panel auto-route-panel" data-testid="auto-route-panel">
      <header>
        <h3>{t('autoRoute.unified')}</h3>
        <button className="linklike" onClick={() => setAutoRouteOpen(false)}>
          {t('proposal.close')}
        </button>
      </header>
      <label className="check">
        <input
          type="checkbox"
          data-testid="include-wiring"
          checked={!routesOnly}
          onChange={() => {
            discard();
            setRoutesOnly(!routesOnly);
          }}
        />
        {t('autoRoute.wire')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          data-testid="include-routes"
          checked
          disabled={routesOnly}
          onChange={() => setProposalOpen(true)}
        />
        {t('autoRoute.route')}
      </label>
      <label className="check">
        <input type="checkbox" checked={size} onChange={(ev) => checkSize(ev.target.checked)} />
        {t('autoRoute.size')}
      </label>
      {!routesOnly && (
        <>
          <TopologyField onChange={() => selectCircuit('')} />
          {choices.length > 0 && (
            <SelectField
              label={t('autoRoute.manualLabel')}
              testId="auto-route-manual"
              value={manualSocketCircuit}
              options={[
                ['', t('autoRoute.manualKeep')],
                ...choices.map((label): [string, string] => [label, label]),
              ]}
              onChange={(v) => {
                selectCircuit(v);
                setRoutePlan(null);
              }}
            />
          )}
        </>
      )}
      <p className="hint">{t(routesOnly ? 'autoRoute.fixed' : 'autoRoute.safe')}</p>
      {sizing && (
        <p role="status">
          {t('autoRoute.sized', sizing)} {sizing.problems}
        </p>
      )}
      {hasOutlets && (
        <p className="meta" data-testid="auto-route-scope">
          {t('autoRoute.scope', { count: covered.length })}
        </p>
      )}
      {computing && (
        <p className="hint" role="status" data-testid="auto-route-computing">
          {t('autoRoute.computing')} {t('autoRoute.phase.' + phase)}{' '}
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
          {t(routesOnly ? 'autoRoute.propose' : 'autoRoute.generate')}
        </button>
      )}
      {!routesOnly && !plan && !computing && Object.keys(p.connections).length > 0 && (
        <button
          className="danger"
          disabled={!removable}
          title={t('autoRoute.keepLocked')}
          onClick={() => {
            if (
              window.confirm(
                t('autoRoute.clearAsk', {
                  amount: removable,
                  kept: Object.keys(p.connections).length - removable,
                }),
              )
            )
              dispatch(disconnectAll({}));
          }}
        >
          {t('autoRoute.clearAll')}
        </button>
      )}
      {!plan && !computing && Object.keys(p.routes).length > 0 && (
        <div className="row">
          {[true, false].map((automaticOnly) => {
            const { ids, kept } = routeResetPlan(p, automaticOnly);
            const label = t(automaticOnly ? 'autoRoute.resetAuto' : 'autoRoute.resetUnlocked');
            return (
              <button
                key={String(automaticOnly)}
                disabled={!ids.length}
                className="danger"
                title={t('autoRoute.resetHint')}
                onClick={() => {
                  if (
                    window.confirm(
                      label + '\n' + t('autoRoute.resetAsk', { amount: ids.length, kept }),
                    )
                  )
                    dispatch(resetCableRoutes({ automaticOnly }));
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
      {!hasOutlets && <p className="hint">{t('autoRoute.noSockets')}</p>}

      <details>
        <summary data-testid="auto-route-settings">{t('autoRoute.settings')}</summary>
        <RoutingSettings />
      </details>
      {!routesOnly && <ProtectionSection />}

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
          <button
            onClick={() =>
              pin({
                mode: set.mode,
                cable: routes.totals.cableMm,
                corridor: routes.totals.corridorMm,
                walls: routes.totals.penetrations,
                missing: routes.circuits.reduce((n, c) => n + c.missing, 0),
              })
            }
          >
            {t('autoRoute.pin')}
          </button>
          {comparison && (
            <div className="hint">
              {t('autoRoute.pinned', {
                mode: t('autoRoute.mode.' + comparison.mode),
                cable: metres(comparison.cable),
                corridor: metres(comparison.corridor),
                walls: comparison.walls,
                missing: comparison.missing,
              })}
              <br />
              {t('autoRoute.pinned', {
                mode: t('autoRoute.mode.' + set.mode),
                cable: metres(routes.totals.cableMm),
                corridor: metres(routes.totals.corridorMm),
                walls: routes.totals.penetrations,
                missing: routes.circuits.reduce((n, c) => n + c.missing, 0),
              })}
              <button onClick={() => pin(null)}>{t('autoRoute.unpin')}</button>
            </div>
          )}
          {!routesOnly && manualSocketCircuit && !plan.manualOrder.length && (
            <p className="hint">
              {t('autoRoute.unchangedOrder', { circuit: manualSocketCircuit })}
            </p>
          )}
          {plan.manualOrder.map(({ circuit, before, after }) => (
            <div key={before[0]} data-testid="auto-route-order">
              <strong>{t('autoRoute.manualReview', { circuit })}</strong>
              <p>
                {t('autoRoute.originalOrder')}{' '}
                {before
                  .map((id) => labels.get(id) ?? deviceCaption(p, id, byCode, labels))
                  .join(' → ')}
              </p>
              <p>
                {t('autoRoute.newOrder')}{' '}
                {after
                  .map((id) => labels.get(id) ?? deviceCaption(p, id, byCode, labels))
                  .join(' → ')}
              </p>
            </div>
          ))}
          {plan.connected > 0 && (
            <p className="hint" data-testid="auto-route-connected">
              {t('autoRoute.connected', { count: plan.connected })}
              {plan.addedDevices.length > 0 &&
                ` ${t('autoRoute.addedDevices', { list: plan.addedDevices.join(', ') })}`}
            </p>
          )}
          {plan.protection.length > 0 && (
            <details>
              <summary data-testid="auto-route-protection">
                {t('autoRoute.protection', { count: plan.protection.length })}
              </summary>
              <ul className="proposal-changes">
                {plan.protection
                  .map(wiringChangeText(p, plan.preview, byCode, labels, t))
                  .map((text) => (
                    <li key={text}>{text}</li>
                  ))}
              </ul>
            </details>
          )}
          {changes && (
            <>
              <p data-testid="auto-route-length">
                {t('autoRoute.lengthChange', {
                  before: metres(changes.beforeMm),
                  after: metres(changes.afterMm),
                  diff: signed(changes.afterMm - changes.beforeMm),
                })}
              </p>
              <details>
                <summary data-testid="auto-route-affected">
                  {t('autoRoute.affected', { count: changes.list.length })}
                </summary>
                <ul className="proposal-changes">
                  {changes.list.map((c) => (
                    <li key={`${c.deviceId}#${c.kind}#${c.port}`}>
                      {link(c.deviceId)}
                      {`${length(c.beforeMm)} → ${length(c.afterMm)} m`}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
          {plan.warnings.length > 0 && (
            <ul className="proposal-warnings" data-testid="auto-route-warnings">
              {plan.warnings.map((w, i) => (
                <li key={i} data-code={w.code}>
                  {warningText(w, t, 'autoRoute.warning.')}
                  {w.deviceIds && places(w.deviceIds)}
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
                batch(
                  commands,
                  t('autoRoute.undoLabel'),
                  batchContext(autoCtx, plan.manualCommands),
                );
                if (
                  settings.linkLayer === 'power' &&
                  routes.circuits.some((c) => 'lineId' in c.circuit || 'rackId' in c.circuit)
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

      {!computing && issues.length > 0 && (
        <section data-testid="auto-route-issues">
          <h4>{t('autoRoute.issues')}</h4>
          <ul className="proposal-changes">
            {issues.map((x) => (
              <li key={x.code} data-code={x.code}>
                {t(`cable.finding.${x.code}`)}
                {places(x.ids)}
              </li>
            ))}
          </ul>
        </section>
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
                      <small title={t('cable.finding.surfaceFeed')}>
                        {t('autoRoute.surfaceFeed')}
                      </small>
                    )}
                    {c.cables.some((k) => k.findings.includes('lintelConflict')) ? (
                      <small title={t('cable.finding.lintelConflict')}>
                        {t('autoRoute.lintelConflict')}
                      </small>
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

export function TopologyField({ onChange }: { onChange?: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const set = autoRouteSettings(p);
  return (
    <SelectField
      label={t('autoRoute.topology.title')}
      value={set.topology}
      testId="auto-route-topology"
      options={SOCKET_TOPOLOGIES.map((m) => [m, t(`autoRoute.topology.${m}`)])}
      onChange={(v) => {
        onChange?.();
        dispatch(setAutoRoute({ topology: v as SocketTopology }));
      }}
    />
  );
}

export function RoutingSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const set = autoRouteSettings(p);
  return (
    <>
      <p className="hint">{t('autoRoute.layingHint')}</p>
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
      <details>
        <summary>{t('autoRoute.weights')}</summary>
        {Object.entries(MODE_WEIGHTS[set.mode]).map(([key, defaultValue]) => {
          const name = 'auto.' + set.mode + '.' + key;
          return (
            <OptionalNumberField
              key={name}
              label={t('autoRoute.weight.' + key) + ' (' + defaultValue + ')'}
              value={p.routingWeights[name] ?? null}
              onCommit={(value) => dispatch(setRoutingWeight({ key: name, value }))}
            />
          );
        })}
      </details>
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
    </>
  );
}
