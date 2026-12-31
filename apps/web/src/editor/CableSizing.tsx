import { LedDropField } from './LedSection';
import {
  type AmpacityRow,
  CABLE_INSULATIONS,
  CONDUCTOR_MATERIALS,
  DEFAULT_CABLE_SIZING,
  ROUTE_LAYINGS,
  cableSizingPatch,
  temperatureFactor,
} from '@ed/core';
import {
  type CableSizingRow,
  NORM_CONDUCTIVITY,
  type SizingGap,
  type SizingStatus,
  cableSizing,
  cableSizingSettings,
  setCableSizing,
  setRuleOverride,
} from '@ed/electrical';
import { ruleParam } from '@ed/rules';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CABLE_SIZING } from '../navigate';
import { CableRemedyPanel } from './CableRemedy';
import { sizingGaps } from '../sizingText';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { useCableTable, useRoutingOptions } from './routing';
import { toNumber } from '../ui/number';

const num = (v: number | null, digits = 1) =>
  v === null
    ? '—'
    : v.toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: digits });
const parse = toNumber;

/** Řádky tabulky jako text: jde vložit celý sloupec z tabulkového procesoru. */
function TableText(props: {
  label: string;
  hint: string;
  value: string;
  testId: string;
  onSave: (lines: string[][]) => boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  return (
    <div className="sizing-text">
      <label>
        {props.label}
        <textarea
          rows={5}
          data-testid={props.testId}
          value={draft ?? props.value}
          onChange={(e) => {
            setBad(false);
            setDraft(e.target.value);
          }}
        />
      </label>
      <p className="hint">{props.hint}</p>
      {bad && <p role="alert">{t('sizing.badTable')}</p>}
      <button
        disabled={draft === null}
        data-testid={`${props.testId}-save`}
        onClick={() => {
          const lines = (draft ?? '')
            .split('\n')
            .filter((l) => l.trim())
            .map((l) => l.split(/[;\t]/).map((c) => c.trim()));
          if (props.onSave(lines)) setDraft(null);
          else setBad(true);
        }}
      >
        {t('sizing.saveTable')}
      </button>
    </div>
  );
}

/** Dimenzování v Obvodech: výsledky po kabelech; vstupy výpočtu jsou v Nastavení elektro. */
export function CableSizing() {
  const { t } = useTranslation();
  const { project: p, setFloor, setMainView, select } = useProjectStore();
  const { itemOf, profile } = useRoutingOptions();
  const { rows: cables } = useCableTable();
  const report = useMemo(
    () => cableSizing(p, { itemOf, profile, cables }),
    [p, itemOf, profile, cables],
  );
  const set = cableSizingSettings(p);
  const badge = (status: SizingStatus | null, missing: SizingGap[], upstream: string[] = []) =>
    status === null ? (
      t('sizing.atStrip')
    ) : (
      <>
        <strong className={`sizing-${status}`}>{t(`sizing.status.${status}`)}</strong>
        {missing.length > 0 && (
          <div className="meta">
            {t('sizing.missing')} {sizingGaps(t, missing, upstream)}
          </div>
        )}
      </>
    );
  const inputs = (r: CableSizingRow) =>
    [
      t('sizing.in.cable', {
        l: num(r.lengthM, 2),
        s: num(r.sectionMm2, 2),
        m: r.material ?? '—',
        i: r.insulation ?? '—',
      }),
      r.conductivity !== null && t('sizing.in.conductivity', { g: num(r.conductivity, 4) }),
      r.voltageV !== null &&
        (r.phases
          ? t('sizing.in.voltage', { phases: r.phases, u: num(r.voltageV) })
          : t('sizing.in.voltageDc', { u: num(r.voltageV) })),
      r.basis === 'power' && t('sizing.in.power', { p: num(r.powerW) }),
      r.basis === 'breaker' && t('sizing.in.breaker', { a: num(r.inA) }),
      r.basis === 'breaker' &&
        t(r.powerFactor === null ? 'sizing.in.cosDefault' : 'sizing.in.cos', {
          c: num(r.powerFactor, 2),
        }),
      r.drop.segmentV !== null && t('sizing.in.drop', { v: num(r.drop.segmentV, 3) }),
      r.drop.feederPct !== null && t('sizing.in.feeder', { pct: num(r.drop.feederPct, 2) }),
      r.load.izA !== null &&
        t('sizing.in.iz', {
          laying: t(`laying.${r.load.laying}`),
          method: r.load.method,
          table: num(r.load.tableA, 2),
          kt: num(r.load.temperatureFactor, 3),
          kg: num(r.load.groupingFactor, 3),
          n: r.load.circuits,
          iz: num(r.load.izA, 2),
        }),
    ].filter((x): x is string => typeof x === 'string');

  return (
    <section data-testid="sizing">
      <header className="cables-head" data-entity={CABLE_SIZING}>
        <h3>{t('sizing.title')}</h3>
      </header>
      <p className="hint">{t('sizing.intro')}</p>
      <CableRemedyPanel report={report} cables={cables} />
      {report.rows.length === 0 ? (
        <p className="hint">{t('cables.none')}</p>
      ) : (
        <div className="table-scroll">
          <table className="cables-table" data-testid="sizing-table">
            <thead>
              <tr>
                <th>{t('cables.id')}</th>
                <th>{t('cables.type')}</th>
                <th className="num">{t('sizing.segment')}</th>
                <th className="num">{t('sizing.total')}</th>
                <th>{t('sizing.drop')}</th>
                <th className="num">{t('sizing.currents')}</th>
                <th>{t('sizing.load')}</th>
                <th>{t('sizing.inputs')}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr
                  key={r.deviceId}
                  data-testid="sizing-row"
                  data-drop={r.drop.status ?? ''}
                  data-load={r.load.status}
                  className={r.drop.status === 'over' || r.load.status === 'over' ? 'warn' : ''}
                >
                  <td>
                    <button
                      className="linklike"
                      onClick={() => {
                        const d = p.devices[r.deviceId];
                        if (!d) return;
                        setFloor(d.floorId);
                        setMainView('plan');
                        select({ kind: 'device', id: d.id });
                      }}
                    >
                      {r.id}
                    </button>
                    <div className="meta">{t(`sizing.kind.${r.kind}`)}</div>
                  </td>
                  <td>
                    {r.cableType ?? <em>{t('cables.unknownType')}</em>}
                    {r.candidate && (
                      <div className="meta">
                        {t('sizing.candidate', {
                          section: num(r.candidate.sectionMm2, 3),
                          iz: num(r.candidate.izA, 2),
                          drop: num(r.candidate.totalDropPct, 2),
                        })}
                      </div>
                    )}
                  </td>
                  <td className="num">{num(r.drop.segmentPct, 2)}</td>
                  <td className="num">{num(r.drop.totalPct, 2)}</td>
                  <td>{badge(r.drop.status, r.drop.missing, r.drop.upstream)}</td>
                  <td className="num">
                    {num(r.ibA)} / {r.kind === 'led' ? '–' : num(r.inA)} / {num(r.load.izA)}
                  </td>
                  <td>{badge(r.load.status, r.load.missing)}</td>
                  <td>
                    <details>
                      <summary>{t('sizing.show')}</summary>
                      <ul className="sizing-inputs">
                        {inputs(r).map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="sizing-method">
        <summary>{t('sizing.method')}</summary>
        <ul className="sizing-inputs">
          {(['drop', 'path', 'feeder', 'load', 'iz', 'led', 'scope'] as const).map((k) => (
            <li key={k}>{t(`sizing.methodology.${k}`)}</li>
          ))}
        </ul>
        <p className="hint">
          {t('sizing.dropSource', { source: report.source })} {t('sizing.limitSource')}{' '}
          {t('sizing.izSource', { source: set.source ?? t('sizing.noSource') })}
        </p>
      </details>
    </section>
  );
}

export function VoltageSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { profile } = useRoutingOptions();
  const limit = (key: string) => {
    const v = ruleParam(profile, p.rulesOverrides, 'CABLE.VOLTAGE_DROP', key);
    return typeof v === 'number' ? v : null;
  };
  return (
    <div className="cables-settings">
      <fieldset className="voltage-limits">
        <legend>{t('electroSettings.drop')}</legend>
        {(
          [
            ['maxDropPctLighting', 'sizing.maxDropLighting', 'sizing-max-drop-lighting'],
            ['maxDropPct', 'sizing.maxDrop', 'sizing-max-drop'],
          ] as const
        ).map(([key, label, testId]) => (
          <OptionalNumberField
            key={key}
            label={t(label)}
            value={limit(key)}
            testId={testId}
            above={0}
            below={100}
            onCommit={(value) => {
              dispatch(setRuleOverride({ ruleId: 'CABLE.VOLTAGE_DROP', key, value }));
            }}
          />
        ))}
        <LedDropField project />
      </fieldset>
    </div>
  );
}

export function SizingSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const set = cableSizingSettings(p);
  const tableFactor = (i: (typeof CABLE_INSULATIONS)[number]) =>
    set.temperature.ambientC === null ? null : temperatureFactor(set.temperature.ambientC, i);
  const save = (changes: Parameters<typeof setCableSizing>[0]) => {
    // rozsahy hlídá schéma příkazu, neplatná hodnota se neuloží
    if (!cableSizingPatch.safeParse(changes).success) return false;
    dispatch(setCableSizing(changes));
    return true;
  };
  return (
    <details className="cables-settings-wrap">
      <summary data-testid="sizing-settings">{t('sizing.settings')}</summary>
      <p className="hint">{t('sizing.settingsHint')}</p>
      <button
        data-testid="sizing-reset"
        disabled={!p.cableSizing?.ampacity && !p.cableSizing?.grouping && !p.cableSizing?.methods}
        onClick={() => {
          const { ampacity, grouping, methods, source } = DEFAULT_CABLE_SIZING;
          save({ ampacity, grouping, methods, source });
        }}
      >
        {t('sizing.reset')}
      </button>
      <div className="cables-settings">
        <fieldset>
          <legend>{t('sizing.calc')}</legend>
          <OptionalNumberField
            label={t('sizing.powerFactor')}
            value={set.powerFactor}
            testId="sizing-cos"
            onCommit={(powerFactor) => save({ powerFactor })}
          />
          <SelectField
            label={t('sizing.unknownLoad')}
            value={set.unknownLoad}
            testId="sizing-unknown-load"
            options={(['none', 'breaker'] as const).map((k) => [k, t(`sizing.unknown.${k}`)])}
            onChange={(v) => save({ unknownLoad: v === 'breaker' ? 'breaker' : 'none' })}
          />
          <OptionalNumberField
            label={t('sizing.offRoute')}
            value={set.offRouteCircuits}
            testId="sizing-off-route"
            onCommit={(offRouteCircuits) => save({ offRouteCircuits })}
          />
          {CONDUCTOR_MATERIALS.map((m) => (
            <OptionalNumberField
              key={m}
              label={t('sizing.conductivity', { m, g: num(NORM_CONDUCTIVITY[m], 4) })}
              value={set.conductivity[m]}
              onCommit={(v) => save({ conductivity: { ...set.conductivity, [m]: v } })}
            />
          ))}
          <OptionalNumberField
            label={t('sizing.ambient')}
            value={set.temperature.ambientC}
            onCommit={(ambientC) => save({ temperature: { ...set.temperature, ambientC } })}
          />
          {CABLE_INSULATIONS.map((i) => (
            <OptionalNumberField
              key={i}
              label={t('sizing.temperatureFactor', { i, k: num(tableFactor(i), 2) })}
              value={set.temperature[i]}
              testId={`sizing-kt-${i}`}
              onCommit={(v) => save({ temperature: { ...set.temperature, [i]: v } })}
            />
          ))}
          <TextField
            label={t('sizing.source')}
            value={set.source ?? ''}
            testId="sizing-source"
            onCommit={(v) => save({ source: v.trim() || null })}
          />
        </fieldset>
        <fieldset>
          <legend>{t('sizing.methods')}</legend>
          {ROUTE_LAYINGS.map((l) => (
            <TextField
              key={l}
              label={t(`laying.${l}`)}
              value={set.methods[l] ?? ''}
              testId={`sizing-method-${l}`}
              onCommit={(v) => {
                const methods = { ...set.methods };
                if (v.trim()) methods[l] = v.trim();
                else delete methods[l];
                save({ methods });
              }}
            />
          ))}
        </fieldset>
        <fieldset>
          <legend>{t('sizing.tables')}</legend>
          <TableText
            label={t('sizing.ampacity')}
            hint={t('sizing.ampacityHint')}
            testId="sizing-ampacity"
            value={set.ampacity
              .map((r) =>
                [
                  r.method,
                  r.material,
                  r.insulation,
                  r.loadedCores,
                  num(r.sectionMm2, 3),
                  num(r.izA, 3),
                ].join('; '),
              )
              .join('\n')}
            onSave={(lines) =>
              lines.every((l) => l.length === 6) &&
              save({
                ampacity: lines.map(([method, material, insulation, cores, section, iz]) => ({
                  method: method!,
                  material: material as AmpacityRow['material'],
                  insulation: insulation as AmpacityRow['insulation'],
                  loadedCores: parse(cores),
                  sectionMm2: parse(section),
                  izA: parse(iz),
                })),
              })
            }
          />
          <TableText
            label={t('sizing.grouping')}
            hint={t('sizing.groupingHint')}
            testId="sizing-grouping"
            value={set.grouping.map((g) => `${g.circuits}; ${num(g.factor, 3)}`).join('\n')}
            onSave={(lines) =>
              lines.every((l) => l.length === 2) &&
              save({
                grouping: lines.map(([n, k]) => ({ circuits: parse(n), factor: parse(k) })),
              })
            }
          />
        </fieldset>
      </div>
    </details>
  );
}
