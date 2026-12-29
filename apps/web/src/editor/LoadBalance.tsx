import {
  type Id,
  type NetworkType,
  LINE_PHASES,
  LOAD_GROUPS,
  createUlidGenerator,
  updateProjectSettings,
} from '@ed/core';
import {
  type CircuitLoad,
  type PanelLoad,
  type PhaseWatts,
  MAIN_BREAKER_CURRENT_SOURCE,
  MAIN_BREAKER_RATINGS_A,
  MAIN_BREAKER_RATINGS_SOURCE,
  cableSizingSettings,
  loadReport,
  loadSettings,
  proposePhaseBalance,
  setCableSizing,
  setCircuitLoad,
  setLoadSettings,
  setPanelDemandFactor,
} from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { autoCtx, useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { useRoutingOptions } from './routing';

const num = (v: number | null, digits = 0) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Bilance příkonů celé stavby, hlavní jistič a návrh vyvážení fází. */
export function LoadBalance(props: {
  panelId: Id;
  selected: Id | null;
  onSelect: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch, batch } = useProjectStore();
  const { itemOf } = useRoutingOptions();
  const report = useMemo(() => loadReport(p, { itemOf }), [p, itemOf]);
  // návrh platí jen pro stav, ze kterého vznikl
  const [askedFor, setAskedFor] = useState<typeof p | null>(null);
  const plan = useMemo(
    () => (askedFor === p ? proposePhaseBalance(p, { itemOf, ids: createUlidGenerator() }) : null),
    [askedFor, p, itemOf],
  );
  const { main, building } = report;
  const gapText = (gaps: readonly string[]) => gaps.map((g) => t(`loads.gap.${g}`)).join(', ');
  const phases = (w: PhaseWatts, digits = 0) =>
    LINE_PHASES.map((k) => (
      <td key={k} className="num">
        {num(w[k], digits)}
      </td>
    ));
  const panelRow = (n: PanelLoad) => (
    <tr key={n.panelId ?? 'all'} data-testid="load-panel" data-label={n.label}>
      <td>
        {n.panelId === null ? <strong>{t('loads.building')}</strong> : n.label || '?'}
        {n.parentId && (
          <div className="meta">
            {t('loads.fedFrom', { label: p.panels[n.parentId]?.label || '?' })}
          </div>
        )}
      </td>
      <td className="num">{num(n.installedW)}</td>
      <td>
        {n.panelId && (
          <OptionalNumberField
            label={t('loads.factor')}
            value={n.demandFactor}
            testId={`load-panel-factor-${n.label}`}
            min={0}
            max={1}
            onCommit={(demandFactor) => {
              dispatch(setPanelDemandFactor({ panelId: n.panelId!, demandFactor }));
            }}
          />
        )}
      </td>
      <td className="num">{num(n.demandW)}</td>
      {phases(n.demand)}
      <td className="num">{num(n.unassignedW)}</td>
      <td className="num">{num(n.imbalancePct)}</td>
    </tr>
  );
  const circuitRow = (c: CircuitLoad) => {
    const own = Object.values(p.circuits).find((x) => x.panelDeviceId === c.panelDeviceId);
    return (
      <tr
        key={c.panelDeviceId}
        data-testid="load-circuit"
        data-label={c.circuit}
        className={props.selected === c.panelDeviceId ? 'selected' : ''}
        onClick={() => props.onSelect(c.panelDeviceId)}
      >
        <td>{c.circuit}</td>
        <td>{c.phase ?? '—'}</td>
        <td>
          <OptionalNumberField
            label={
              c.declared
                ? t('loads.declared')
                : t('loads.fromCatalog', { w: num(c.installedW), n: c.unknown })
            }
            value={own?.installedW ?? null}
            testId={`load-w-${c.circuit}`}
            min={0}
            onCommit={(installedW) => {
              dispatch(setCircuitLoad({ panelDeviceId: c.panelDeviceId, installedW }));
            }}
          />
        </td>
        <td>
          <OptionalNumberField
            label={t('loads.factorUsed', { k: num(c.demandFactor, 2) })}
            value={own?.demandFactor ?? null}
            testId={`load-factor-${c.circuit}`}
            min={0}
            max={1}
            onCommit={(demandFactor) => {
              dispatch(setCircuitLoad({ panelDeviceId: c.panelDeviceId, demandFactor }));
            }}
          />
        </td>
        <td className="num">{num(c.demandW)}</td>
        <td>{gapText(c.gaps) || '—'}</td>
      </tr>
    );
  };
  const rows = report.circuits.filter((c) => c.panelId === props.panelId);

  return (
    <section data-testid="loads" className="loads">
      <p className="hint">{t('loads.intro')}</p>
      <h3>{t('loads.main')}</h3>
      <p data-testid="load-main" data-status={main.status}>
        {main.currentA !== null && (
          <strong className={`sizing-${main.status}`}>{t(`loads.status.${main.status}`)} </strong>
        )}
        {main.loadA === null
          ? t('loads.noCurrent')
          : t('loads.current', { a: num(main.loadA, 1), req: num(main.requiredA, 1) })}{' '}
        {main.recommendedA !== null && (
          <strong>{t('loads.recommended', { a: main.recommendedA })}</strong>
        )}
        {main.aboveSeries && t('loads.aboveSeries', { a: MAIN_BREAKER_RATINGS_A.at(-1) })}
      </p>
      {main.gaps.length > 0 && (
        <p className="meta" data-testid="load-gaps">
          {t('loads.incomplete')} {gapText(main.gaps)}
        </p>
      )}
      <LoadSettingsFields />
      <h3>{t('loads.phases')}</h3>
      <div className="table-scroll">
        <table className="circuit-table" data-testid="load-panels">
          <thead>
            <tr>
              <th>{t('loads.panel')}</th>
              <th className="num">{t('loads.installed')}</th>
              <th>{t('loads.factor')}</th>
              <th className="num">{t('loads.demand')}</th>
              {LINE_PHASES.map((k) => (
                <th key={k} className="num">
                  {k} (W)
                </th>
              ))}
              <th className="num">{t('loads.unassigned')}</th>
              <th className="num">{t('loads.imbalance')}</th>
            </tr>
          </thead>
          <tbody>{[building, ...report.panels].map(panelRow)}</tbody>
        </table>
      </div>

      <h3>{t('loads.balance')}</h3>
      <p className="hint">{t('loads.balanceHint')}</p>
      <button data-testid="load-propose" onClick={() => setAskedFor(p)}>
        {t('loads.propose')}
      </button>
      {plan && (
        <div data-testid="load-plan">
          {plan.changes.length === 0 ? (
            <p data-testid="load-plan-none">{t('loads.nothing')}</p>
          ) : (
            <>
              <div className="table-scroll">
                <table className="circuit-table">
                  <thead>
                    <tr>
                      <th />
                      {LINE_PHASES.map((k) => (
                        <th key={k} className="num">
                          {k} (W)
                        </th>
                      ))}
                      <th className="num">{t('loads.imbalance')}</th>
                      <th className="num">{t('loads.breaker')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['before', 'after'] as const).map((k) => (
                      <tr key={k} data-testid={`load-${k}`}>
                        <td>{t(`loads.${k}`)}</td>
                        {phases(plan[k].building.demand)}
                        <td className="num">{num(plan[k].building.imbalancePct)}</td>
                        <td className="num">{num(plan[k].main.recommendedA)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul data-testid="load-changes">
                {plan.changes.map((c) => (
                  <li key={c.panelDeviceId}>
                    {t('loads.change', {
                      circuit: c.circuit,
                      from: c.from ?? '—',
                      to: c.to,
                      w: num(c.demandW),
                    })}
                  </li>
                ))}
              </ul>
              <button
                className="primary"
                data-testid="load-apply"
                onClick={() => {
                  setAskedFor(null);
                  batch(plan.commands, t('loads.undo'), autoCtx);
                }}
              >
                {t('loads.apply')}
              </button>
            </>
          )}
          {plan.fixed.length > 0 && (
            <details>
              <summary>{t('loads.fixed', { count: plan.fixed.length })}</summary>
              <ul>
                {plan.fixed.map((c) => (
                  <li key={c.panelDeviceId}>
                    {c.circuit} · {t(`loads.fixedReason.${c.fixed}`)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <h3>{t('loads.circuits', { label: p.panels[props.panelId]?.label ?? '' })}</h3>
      {rows.length === 0 ? (
        <p className="hint">{t('circuits.none')}</p>
      ) : (
        <div className="table-scroll">
          <table className="circuit-table" data-testid="load-circuits">
            <thead>
              <tr>
                <th>{t('circuits.circuit')}</th>
                <th>{t('circuits.phase')}</th>
                <th>{t('loads.installed')}</th>
                <th>{t('loads.factor')}</th>
                <th className="num">{t('loads.demand')}</th>
                <th>{t('sizing.missing')}</th>
              </tr>
            </thead>
            <tbody>{rows.map(circuitRow)}</tbody>
          </table>
        </div>
      )}
      <details className="sizing-method">
        <summary>{t('sizing.method')}</summary>
        <ul className="sizing-inputs">
          {(['demand', 'socket', 'panel', 'current', 'breaker', 'led', 'scope'] as const).map(
            (k) => (
              <li key={k}>{t(`loads.methodology.${k}`)}</li>
            ),
          )}
        </ul>
        <p className="hint">
          {t('loads.sources', {
            current: MAIN_BREAKER_CURRENT_SOURCE,
            ratings: MAIN_BREAKER_RATINGS_SOURCE,
          })}
        </p>
      </details>
    </section>
  );
}
/** Sítě, které umí kreslení přívodu hlavního rozvaděče (panelWiring). */
const INCOMING_NETWORKS: NetworkType[] = ['TN-C-S', 'TN-S', 'TT'];

export function NetworkField() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <SelectField
      label={t('panelView.network')}
      value={p.network}
      testId="incoming-network"
      options={INCOMING_NETWORKS.map((n) => [n, t(`panelView.network_${n}`)] as [string, string])}
      onChange={(v) => dispatch(updateProjectSettings({ network: v as NetworkType }))}
    />
  );
}

export function LoadSettingsFields({ central = false }: { central?: boolean }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const settings = loadSettings(p);
  const cos = cableSizingSettings(p).powerFactor;
  return (
    <div className="cables-settings">
      <fieldset>
        <legend>{t('loads.inputs')}</legend>
        {central && (
          <>
            <NetworkField />
            <NumberField
              label={t('electroSettings.voltage')}
              value={p.voltageV}
              testId="supply-voltage"
              above={0}
              onCommit={(voltageV) => dispatch(updateProjectSettings({ voltageV }))}
            />
          </>
        )}
        <OptionalNumberField
          label={t('loads.mainBreaker')}
          value={p.mainBreakerA}
          testId="load-main-breaker"
          above={0}
          onCommit={(mainBreakerA) => {
            dispatch(updateProjectSettings({ mainBreakerA }));
          }}
        />
        {!central && (
          <OptionalNumberField
            label={t('loads.powerFactor')}
            value={cos}
            testId="load-cos"
            above={0}
            max={1}
            onCommit={(powerFactor) => {
              dispatch(setCableSizing({ powerFactor }));
            }}
          />
        )}
        <OptionalNumberField
          label={t('loads.reserve')}
          value={settings.reservePct}
          testId="load-reserve"
          min={0}
          max={100}
          onCommit={(reservePct) => {
            dispatch(setLoadSettings({ reservePct }));
          }}
        />
      </fieldset>
      <fieldset>
        <legend>{t('loads.factors')}</legend>
        {LOAD_GROUPS.map((g) => (
          <OptionalNumberField
            key={g}
            label={t(`loads.group.${g}`)}
            value={settings.demand[g] ?? null}
            testId={`load-demand-${g}`}
            min={0}
            max={1}
            onCommit={(v) => {
              const demand = { ...settings.demand };
              if (v === null) delete demand[g];
              else demand[g] = v;
              dispatch(setLoadSettings({ demand }));
            }}
          />
        ))}
        <TextField
          label={t('loads.source')}
          value={settings.source ?? ''}
          testId="load-source"
          onCommit={(v) => {
            if (v.trim().length <= 300) dispatch(setLoadSettings({ source: v.trim() || null }));
          }}
        />
      </fieldset>
    </div>
  );
}
