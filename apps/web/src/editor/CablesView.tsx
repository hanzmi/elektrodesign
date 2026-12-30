import {
  type CableRow,
  cablePath,
  isLowVoltageCable,
  zoneParams,
  legacyWallZones,
  setCableReserves,
  setAutoRoute,
  setRuleOverride,
  summarizeCables,
} from '@ed/electrical';
import { updatePlacementDefaults } from '@ed/geometry';
import { useCatalog } from '../catalog';
import { ruleParam } from '@ed/rules';
import { Fragment, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { drawRoute, filterCables, showInPlan, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { CableExport } from './CableExport';
import { CableFacts } from './CableFacts';
import { AlarmSettings } from './AlarmCheck';
import { RoutingSettings, TopologyField } from './AutoRoutePanel';
import { KnxSchemeEditor, KnxSchemeSelect } from './KnxSchemeEditor';
import { LoadSettingsFields } from './LoadBalance';
import { SupplyFields } from './Protection';
import { WiringSettings } from './ProposalPanel';
import { ProtectionDefaultsForm } from './ProtectionDefaultsForm';
import { RackSettings } from './RackSettings';
import { CableSizing, SizingSettings, VoltageSettings } from './CableSizing';
import { OptionalNumberField, SelectField, TextField } from './fields';
import './cables.css';
import { cableKey, metres, useCableTable, useRoutingOptions } from './routing';

const ZONE_KEYS = [
  ['topFromCeilingMm', 'zoneTop'],
  ['topWidthMm', 'zoneTopWidth'],
  ['bottomFromFloorMm', 'zoneBottom'],
  ['bottomWidthMm', 'zoneBottomWidth'],
  ['verticalFromEdgeMm', 'zoneVertical'],
  ['verticalWidthMm', 'zoneVerticalWidth'],
] as const;

const CABLE_PATHS = ['named', 'direct', 'manual', 'locked', 'missing'] as const;

export function CablesView() {
  const { t } = useTranslation();
  const { project: p, batch, dispatch, settings } = useProjectStore();
  const { profile } = useRoutingOptions();
  const full = useCableTable();
  // filtr profese z ribbonu (Elektro / Slaboproud, v2 S2)
  const all = full.rows.filter(
    (r) =>
      settings.discipline === 'all' ||
      (settings.discipline === 'lowVoltage') === isLowVoltageCable(r.kind),
  );
  const filter = useNavStore((s) => s.cables);
  const circuits = [...new Set(all.map((r) => r.circuit))];
  const paths = CABLE_PATHS.filter((x) => all.some((r) => cablePath(r) === x));
  // filtr, kterému po úpravě projektu nic neodpovídá, by tabulku nechal prázdnou bez vysvětlení
  const circuit = filter.circuit && circuits.includes(filter.circuit) ? filter.circuit : null;
  const path = filter.path && paths.includes(filter.path) ? filter.path : null;
  const rows = all.filter(
    (r) => (!circuit || r.circuit === circuit) && (!path || cablePath(r) === path),
  );
  const show = (r: CableRow) => {
    const d = p.devices[r.deviceId];
    // kabel bez trasy ve výkresu není, ukáže se jeho prvek
    showInPlan(
      r.lengthMm === null
        ? { kind: 'device', id: r.deviceId }
        : { kind: 'cable', id: r.deviceId, cable: r.kind },
      `${r.deviceId}#${r.kind}`,
      r.segments?.flatMap((x) => [x.from, x.to]).filter((q) => q.floorId === d?.floorId) ?? [],
    );
  };
  const table = summarizeCables(rows);
  const zone = (k: string) => {
    const v = ruleParam(profile, p.rulesOverrides, 'ZONE.WALL', k);
    return typeof v === 'number' ? v : null;
  };
  const zonesMissing = !zoneParams(profile, p.rulesOverrides);

  const tableSection = useRef<HTMLElement>(null);
  const sizingSection = useRef<HTMLDivElement>(null);
  // Při příchodu z Obvodů zůstane v popředí filtrovaná tabulka.
  const fromCircuit = useRef(circuit);
  useEffect(() => {
    if (fromCircuit.current) tableSection.current?.scrollIntoView();
  }, []);
  return (
    <div className="cables-view" data-testid="cables-view">
      <section className="electro-settings">
        <header>
          <div>
            <h2>{t('view.cables')}</h2>
            <p className="hint">{t('electroSettings.scope')}</p>
          </div>
          <button onClick={() => tableSection.current?.scrollIntoView()}>
            {t('cables.title')}
          </button>
          {settings.discipline !== 'lowVoltage' && (
            <button onClick={() => sizingSection.current?.scrollIntoView()}>
              {t('sizing.title')}
            </button>
          )}
        </header>
        <VoltageSettings />
        <div className="electro-groups">
          <details>
            <summary data-testid="settings-supply">{t('electroSettings.supply')}</summary>
            <LoadSettingsFields central />
            <SupplyFields />
          </details>
          <details>
            <summary data-testid="settings-placement">{t('electroSettings.placement')}</summary>
            <PlacementFields />
          </details>
          <details>
            <summary data-testid="settings-circuits">{t('electroSettings.circuits')}</summary>
            <div className="electro-fields">
              <TopologyField />
              <WiringSettings />
            </div>
          </details>
          <details>
            <summary data-testid="settings-protection">{t('protectionDefaults.title')}</summary>
            <ProtectionDefaultsForm />
          </details>
          <details>
            <summary data-testid="settings-routing">{t('electroSettings.routing')}</summary>
            <div className="electro-fields">
              <RoutingSettings />
            </div>
            <div className="cables-settings">
              <fieldset>
                <legend>{t('route.zoneParams')}</legend>
                {ZONE_KEYS.map(([k, label]) => (
                  <OptionalNumberField
                    key={k}
                    label={t(`route.${label}`)}
                    value={zone(k)}
                    onCommit={(v) =>
                      dispatch(setRuleOverride({ ruleId: 'ZONE.WALL', key: k, value: v }))
                    }
                  />
                ))}
                <p className="hint">{t('route.zoneScope')}</p>
                {ZONE_KEYS.every(([k]) => zone(k) === null) && (
                  <button
                    type="button"
                    onClick={() =>
                      batch(
                        ZONE_KEYS.map(([key]) =>
                          setRuleOverride({
                            ruleId: 'ZONE.WALL',
                            key,
                            value: legacyWallZones[key],
                          }),
                        ),
                        t('route.legacyZones'),
                      )
                    }
                  >
                    {t('route.legacyZones')}
                  </button>
                )}
                {zonesMissing && <p className="hint">{t('route.zonesMissing')}</p>}
              </fieldset>
            </div>
          </details>
          <details>
            <summary data-testid="settings-reserves">{t('electroSettings.reserves')}</summary>
            <div className="cables-settings">
              <fieldset>
                <legend>{t('cables.reserves')}</legend>
                <button
                  onClick={() =>
                    dispatch(
                      setCableReserves({
                        boxMm: 300,
                        panelMm: 1500,
                        ethernetMm: 500,
                        ceilingMm: 500,
                        purchasePct: 10,
                      }),
                    )
                  }
                >
                  {t('cables.preset')}
                </button>
                {(['ceilingMm', 'ethernetMm', 'purchasePct'] as const).map((key) => (
                  <OptionalNumberField
                    key={key}
                    label={t('cables.' + key)}
                    value={p.cableReserves[key] ?? null}
                    onCommit={(value) => dispatch(setCableReserves({ [key]: value }))}
                  />
                ))}
                <OptionalNumberField
                  label={t('cables.reserveBox')}
                  value={p.cableReserves.boxMm}
                  testId="reserve-box"
                  onCommit={(v) => dispatch(setCableReserves({ boxMm: v }))}
                />
                <OptionalNumberField
                  label={t('cables.reservePanel')}
                  value={p.cableReserves.panelMm}
                  testId="reserve-panel"
                  onCommit={(v) => dispatch(setCableReserves({ panelMm: v }))}
                />
              </fieldset>
              <fieldset>
                <legend>{t('cables.checks')}</legend>
                {(['linkLimitM', 'channelLimitM', 'patchLengthM'] as const).map((key) => (
                  <OptionalNumberField
                    key={key}
                    label={t('cables.' + key)}
                    value={p.autoRoute?.[key] ?? null}
                    onCommit={(value) => {
                      if (value !== null) dispatch(setAutoRoute({ [key]: value }));
                    }}
                  />
                ))}
                {full.totals.map(
                  ({ cableType }) =>
                    cableType && (
                      <OptionalNumberField
                        key={cableType}
                        label={t('cables.radius') + ' · ' + cableType}
                        value={p.autoRoute?.bendRadiiMm?.[cableType] ?? null}
                        onCommit={(value) => {
                          const bendRadiiMm = { ...p.autoRoute?.bendRadiiMm };
                          if (value === null) delete bendRadiiMm[cableType];
                          else bendRadiiMm[cableType] = value;
                          dispatch(setAutoRoute({ bendRadiiMm }));
                        }}
                      />
                    ),
                )}
              </fieldset>
            </div>
          </details>
          <SizingSettings />
          <details>
            <summary data-testid="settings-knx">{t('electroSettings.knx')}</summary>
            <KnxSchemeSelect />
            {p.groupAddressScheme === 'roles' && <KnxSchemeEditor />}
          </details>
          <details>
            <summary data-testid="settings-data">{t('electroSettings.data')}</summary>
            <RackSettings />
            <h3>{t('electroSettings.alarm')}</h3>
            <AlarmSettings />
          </details>
        </div>
        <div className="electro-links">
          <button onClick={() => useNavStore.setState({ dialog: 'earthing' })}>
            {t('earthing.title')}
          </button>
          <button onClick={() => useNavStore.setState({ dialog: 'energy' })}>
            {t('energy.title')}
          </button>
        </div>
      </section>
      <section ref={tableSection}>
        <div className="cables-head">
          <h3>{t('cables.title')}</h3>
          <CableExport />
        </div>
        {table.rows.some(
          (r) =>
            r.findings.includes('protectionRequired') ||
            r.findings.includes('legacyProtectionRequired'),
        ) && (
          <p className="hint warn">
            {t('route.protectionHint')}{' '}
            <a
              href="https://www.elektroprumysl.cz/elektroinstalace/zony-umisteni-vedeni-elektrickych-rozvodu-dle-csn-33-2130-ed-3"
              target="_blank"
              rel="noreferrer"
            >
              {t('route.protectionLink')}
            </a>
          </p>
        )}
        {all.length > 0 && (
          <div className="cables-filter">
            <SelectField
              label={t('cables.circuit')}
              value={circuit ?? ''}
              testId="cables-filter-circuit"
              options={[['', t('cables.all')], ...circuits.map((c): [string, string] => [c, c])]}
              onChange={(v) => filterCables({ circuit: v || null })}
            />
            <SelectField
              label={t('cables.path')}
              value={path ?? ''}
              testId="cables-filter-path"
              options={[
                ['', t('cables.all')],
                ...paths.map((x): [string, string] => [x, t(`cablePath.${x}`)]),
              ]}
              onChange={(v) => filterCables({ path: paths.find((x) => x === v) ?? null })}
            />
            <span className="meta" data-testid="cables-shown">
              {t('cables.shown', { n: rows.length, of: all.length })}
            </span>
          </div>
        )}
        {table.rows.length === 0 ? (
          <p className="hint">{t('cables.none')}</p>
        ) : (
          <div className="table-scroll">
            <table className="cables-table" data-testid="cables-table">
              <thead>
                <tr>
                  <th>{t('cables.id')}</th>
                  <th>{t('cables.type')}</th>
                  <th>{t('cables.from')}</th>
                  <th>{t('cables.to')}</th>
                  <th>{t('cables.circuit')}</th>
                  <th className="num">{t('cables.length')}</th>
                  <th>{t('cables.route')}</th>
                  <th>{t('cables.findings')}</th>
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r) => {
                  const key = cableKey(r.deviceId, r.kind, r.port);
                  const open = filter.open === key;
                  return (
                    <Fragment key={key}>
                      <tr
                        data-testid="cable-row"
                        data-entity={`${r.deviceId} ${r.deviceId}#${r.kind}`}
                        className={
                          r.findings.some(
                            (f) =>
                              f === 'noRoute' ||
                              f === 'overfull' ||
                              f === 'protectionRequired' ||
                              f === 'legacyProtectionRequired',
                          )
                            ? 'warn'
                            : ''
                        }
                      >
                        <td>
                          <strong>{r.id}</strong>
                          {r.locked && <span className="meta"> · {t('cables.locked')}</span>}
                          <div className="cable-actions">
                            <Action
                              small
                              kind="quiet"
                              aria-expanded={open}
                              data-testid="cable-detail"
                              onClick={() => filterCables({ open: open ? null : key })}
                            >
                              {t('cables.detail')}
                            </Action>
                            <Action
                              small
                              kind="quiet"
                              data-testid="cable-show"
                              onClick={() => show(r)}
                            >
                              {t('cables.showPlan')}
                            </Action>
                          </div>
                        </td>
                        <td>{r.cableType ?? <em>{t('cables.unknownType')}</em>}</td>
                        <td>{r.from}</td>
                        <td>{r.to}</td>
                        <td>{r.circuit}</td>
                        <td className="num" data-testid="cable-length">
                          {r.lengthMm === null ? '—' : metres(r.lengthMm)}
                          {r.purchaseMm != null && (
                            <div className="meta">
                              {t('cables.purchase')} {metres(r.purchaseMm)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`cable-path ${cablePath(r)}`}>
                            {t(`cablePath.${cablePath(r)}`)}
                          </span>{' '}
                          {[r.routes.join(' → '), r.layings.map((l) => t(`laying.${l}`)).join(', ')]
                            .filter(Boolean)
                            .join(' · ')}
                        </td>
                        <td className="findings">
                          {!!r.sleeveMm && (
                            <div>
                              <strong>
                                {t('model3.sleeves')} · {Math.round(r.sleeveMm)} mm
                              </strong>
                            </div>
                          )}
                          {r.findings
                            .filter((f) => f !== 'reservesMissing')
                            .map((f) => t(`cable.finding.${f}`))
                            .join(' ')}
                          {r.findings.includes('noRoute') && (
                            <button className="guide-route" onClick={() => drawRoute(r.deviceId)}>
                              {t('guide.route')}
                            </button>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={8}>
                            {r.review && (
                              <>
                                <p>
                                  {t('cables.projection', {
                                    h: r.review.horizontalMm ?? '—',
                                    v: r.review.verticalMm ?? '—',
                                  })}
                                </p>
                                {r.review.checks.map((check) => (
                                  <p
                                    key={check.rule}
                                    className={check.status === 'FAIL' ? 'warn' : 'hint'}
                                  >
                                    <strong>{check.status}</strong> · {check.reason}{' '}
                                    {check.value !== null ? Number(check.value.toFixed(2)) : '—'}{' '}
                                    {check.unit}{' '}
                                    {check.limit !== null
                                      ? ' / ' + check.limit + ' ' + check.unit
                                      : ''}{' '}
                                    · {check.source}. {check.action}
                                  </p>
                                ))}
                              </>
                            )}
                            <CableFacts row={r} rows={full.rows} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {table.rows.some((r) => r.findings.includes('reservesMissing')) && (
          <p className="hint">{t('cable.finding.reservesMissing')}</p>
        )}
      </section>
      {table.totals.length > 0 && (
        <section>
          <h3>{t('cables.totals')}</h3>
          <div className="table-scroll">
            <table className="cables-table" data-testid="cables-totals">
              <thead>
                <tr>
                  <th>{t('cables.type')}</th>
                  <th className="num">{t('cables.count')}</th>
                  <th className="num">{t('cables.sum')}</th>
                </tr>
              </thead>
              <tbody>
                {table.totals.map((r) => (
                  <tr key={r.cableType ?? ''}>
                    <td>{r.cableType ?? <em>{t('cables.unknownType')}</em>}</td>
                    <td className="num">{r.count}</td>
                    <td className="num">
                      {metres(r.lengthMm)}
                      {r.purchaseMm != null && (
                        <div className="meta">
                          {t('cables.purchase')} {metres(r.purchaseMm)}
                        </div>
                      )}
                      {r.missing > 0 && (
                        <span className="meta"> ({t('cables.missing', { n: r.missing })})</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {settings.discipline !== 'lowVoltage' && (
        <div ref={sizingSection}>
          <CableSizing />
        </div>
      )}
    </div>
  );
}

function PlacementFields() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { catalog } = useCatalog();
  const defaults = p.placementDefaults;
  const categories = [
    ...new Set(
      catalog.items
        .filter((i) => i.mounting === 'wall' && i.defaultHeightMm == null)
        .map((i) => i.category),
    ),
  ];
  return (
    <div className="cables-settings">
      <fieldset>
        <legend>{t('electroSettings.heights')}</legend>
        <p className="hint">{t('electroSettings.inherit')}</p>
        {categories.map((category) => (
          <OptionalNumberField
            key={category}
            testId={'placement-height-' + category}
            label={t('catalog.category.' + category) + ' (mm)'}
            min={0}
            value={defaults.heightsMm[category] ?? null}
            onCommit={(value) =>
              dispatch(updatePlacementDefaults({ heightsMm: { [category]: value } }))
            }
          />
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('electroSettings.boxes')}</legend>
        {(['boxType', 'drywallBoxType'] as const).map((key) => (
          <TextField
            key={key}
            label={t('electroSettings.' + key)}
            value={defaults[key] ?? ''}
            onCommit={(value) => dispatch(updatePlacementDefaults({ [key]: value.trim() || null }))}
          />
        ))}
      </fieldset>
    </div>
  );
}
