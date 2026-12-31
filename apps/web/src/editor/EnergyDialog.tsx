import type { EnergyDay, EnergyLoad, EnergySettings } from '@ed/core';
import { type EnergyDayResult, energyReport, resolveEnergy, setEnergy } from '@ed/services';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ids, useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import { Action, Switcher } from '../ui/controls';
import { HourlyField } from './HourlyField';
import { MountedField, PanelFields, WiringSection, YearSection, useSurfaces } from './PvSections';
import { Window } from '../ui/window';

const fmt = (n: number | null, digits = 1) =>
  n === null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Fotovoltaika, baterie, řízená spotřeba a záloha v průběhu dne. */
export function EnergyDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [dayId, setDayId] = useState<string | null>(null);
  const e: EnergySettings = p.energy ?? {};
  // jen na desetinu stupně: výpočtu slunce stačí a přesné místo zůstane v soukromé kartě stavby
  const siteLatitude = p.site?.place ? Math.round(p.site.place.lat * 10) / 10 : null;
  const results = useMemo(() => energyReport(p), [p]);
  const placed = useMemo(() => resolveEnergy(p).fields, [p]);
  const surfaces = useSurfaces();
  const [tab, setTab] = useState<'day' | 'strings' | 'year'>('day');
  const save = (c: { [K in keyof EnergySettings]?: EnergySettings[K] | null }) =>
    dispatch(
      setEnergy({
        energy: Object.fromEntries(
          Object.entries({ ...e, ...c }).filter(([, v]) => v != null),
        ) as EnergySettings,
      }),
    );
  type Listed = {
    pv: NonNullable<EnergySettings['pv']>[number];
    loads: EnergyLoad;
    days: EnergyDay;
  };
  const change = <K extends keyof Listed>(key: K, id: string, c: Partial<Listed[K]> | null) => {
    const list = (e[key] ?? []) as Listed[K][];
    save({
      [key]: c
        ? list.map((x) => (x.id === id ? { ...x, ...c } : x))
        : list.filter((x) => x.id !== id),
    });
  };
  const remove = (key: keyof Listed, id: string) => (
    <Action kind="danger" onClick={() => change(key, id, null)}>
      {t('action.delete')}
    </Action>
  );
  const addDay = (name: string, month: number) =>
    save({
      days: [
        ...(e.days ?? []),
        { id: ids.next(), name, month, day: 21, skyPct: 100, startSocPct: 50 },
      ],
    });
  const addLoad = (kind: EnergyLoad['kind']) => {
    const base = { id: ids.next(), name: t(`energy.kind.${kind}`), backup: kind === 'profile' };
    save({
      loads: [
        ...(e.loads ?? []),
        kind === 'profile'
          ? { ...base, kind, hourlyKw: new Array<number>(24).fill(0) }
          : { ...base, kind, kwh: 0, minKw: 0, maxKw: 1, from: 0, to: 0, control: 'surplus' },
      ],
    });
  };
  const day = e.days?.find((d) => d.id === dayId) ?? e.days?.[0];
  const result = results.find((r) => r.id === day?.id);
  return (
    <Window className="services" label={t('energy.title')} kind="live" onClose={onClose}>
      <Switcher
        kind="tabs"
        label={t('energy.title')}
        value={tab}
        options={(['day', 'strings', 'year'] as const).map((v) => [v, t(`pv.tab.${v}`)] as const)}
        testId="energy-tab-"
        onChange={setTab}
      />
      {tab === 'strings' && <WiringSection energy={e} save={save} />}
      {tab === 'year' && <YearSection energy={e} save={save} />}
      {tab === 'day' && (
        <>
          <h4>{t('energy.site')}</h4>
          <div className="heat-fields">
            <OptionalNumberField
              label={t('energy.latitude')}
              value={e.latitude ?? null}
              testId="energy-latitude"
              onCommit={(latitude) => save({ latitude })}
            />
            {siteLatitude !== null && siteLatitude !== e.latitude && (
              <button type="button" onClick={() => save({ latitude: siteLatitude })}>
                {t('energy.fromSite', { lat: siteLatitude.toLocaleString('cs-CZ') })}
              </button>
            )}
            <OptionalNumberField
              label={t('energy.importKw')}
              value={e.importKw ?? null}
              testId="energy-import"
              onCommit={(importKw) => save({ importKw })}
            />
            <OptionalNumberField
              label={t('energy.exportKw')}
              value={e.exportKw ?? null}
              testId="energy-export"
              onCommit={(exportKw) => save({ exportKw })}
            />
            <OptionalNumberField
              label={t('energy.acKw')}
              value={e.inverter?.acKw ?? null}
              testId="energy-inverter"
              onCommit={(acKw) =>
                save({ inverter: acKw === null ? null : { ...e.inverter, acKw } })
              }
            />
            {e.inverter && (
              <NumberField
                label={t('energy.backupKw')}
                value={e.inverter.backupKw ?? 0}
                testId="energy-backup"
                onCommit={(backupKw) => save({ inverter: { ...e.inverter!, backupKw } })}
              />
            )}
            <OptionalNumberField
              label={t('pv.topAzimuthDeg')}
              max={360}
              value={e.topAzimuthDeg ?? null}
              testId="pv-topAzimuthDeg"
              onCommit={(topAzimuthDeg) => save({ topAzimuthDeg })}
            />
            <TextField
              label={t('heat.source')}
              value={e.source ?? ''}
              onCommit={(source) => save({ source: source || null })}
            />
          </div>

          <h4>{t('energy.pv')}</h4>
          <PanelFields energy={e} save={save} />
          {e.pv?.map((f, i) => (
            <div className="heat-fields energy-row" key={f.id}>
              <TextField
                label={t('services.name')}
                value={f.name}
                onCommit={(name) => change('pv', f.id, { name })}
              />
              {(f.mount
                ? (['lossPct'] as const)
                : (['kwp', 'tiltDeg', 'azimuthDeg', 'lossPct'] as const)
              ).map((k) => (
                <NumberField
                  key={k}
                  label={t(`energy.${k}`)}
                  value={f[k]}
                  testId={`energy-${k}`}
                  onCommit={(v) => change('pv', f.id, { [k]: v })}
                />
              ))}
              {remove('pv', f.id)}
              {f.mount && (
                <MountedField
                  field={f}
                  layout={placed[i]?.layout ?? null}
                  issues={placed[i]?.issues ?? []}
                  change={(c) => change('pv', f.id, c)}
                />
              )}
            </div>
          ))}
          <button
            data-testid="energy-add-pv"
            onClick={() =>
              save({
                pv: [
                  ...(e.pv ?? []),
                  { id: ids.next(), name: '', kwp: 1, tiltDeg: 35, azimuthDeg: 0, lossPct: 0 },
                ],
              })
            }
          >
            {t('energy.addPv')}
          </button>
          <Action
            data-testid="pv-add-mounted"
            reason={surfaces.length ? undefined : t('pv.needRoof')}
            onClick={() => {
              const taken = new Set(
                e.pv?.map((f) => f.mount && `${f.mount.roofId}:${f.mount.side}`),
              );
              const s = surfaces.find((x) => !taken.has(x.value)) ?? surfaces[0]!;
              save({
                pv: [
                  ...(e.pv ?? []),
                  {
                    id: ids.next(),
                    name: s.label,
                    kwp: 1,
                    tiltDeg: 0,
                    azimuthDeg: 0,
                    lossPct: 0,
                    mount: {
                      roofId: s.roofId,
                      side: s.side,
                      portrait: true,
                      marginMm: 0,
                      gapMm: 0,
                      without: [],
                    },
                  },
                ],
              });
            }}
          >
            {t('pv.addMounted')}
          </Action>
          <p className="hint">{t('energy.pvHint')}</p>

          <h4>{t('energy.battery')}</h4>
          {e.battery ? (
            <div className="heat-fields">
              {(
                ['usableKwh', 'chargeKw', 'dischargeKw', 'roundTripPct', 'reservePct'] as const
              ).map((k) => (
                <NumberField
                  key={k}
                  label={t(`energy.${k}`)}
                  value={e.battery![k]}
                  testId={`energy-${k}`}
                  onCommit={(v) => save({ battery: { ...e.battery!, [k]: v } })}
                />
              ))}
              <Action kind="danger" onClick={() => save({ battery: null })}>
                {t('action.delete')}
              </Action>
            </div>
          ) : (
            <button
              data-testid="energy-add-battery"
              onClick={() =>
                save({
                  battery: {
                    usableKwh: 1,
                    chargeKw: 0,
                    dischargeKw: 0,
                    roundTripPct: 100,
                    reservePct: 0,
                  },
                })
              }
            >
              {t('energy.addBattery')}
            </button>
          )}

          <h4>{t('energy.loads')}</h4>
          {e.loads?.map((l) => (
            <div
              className="heat-fields energy-row"
              key={l.id}
              data-testid={`energy-load-${l.kind}`}
            >
              <TextField
                label={t(`energy.kind.${l.kind}`)}
                value={l.name}
                onCommit={(name) => change('loads', l.id, { name })}
              />
              {l.kind === 'profile' ? (
                <HourlyField
                  label={t('energy.hourly')}
                  values={l.hourlyKw}
                  testId="energy-hourly"
                  onCommit={(hourlyKw) => hourlyKw && change('loads', l.id, { hourlyKw })}
                />
              ) : (
                <>
                  {(['kwh', 'minKw', 'maxKw', 'from', 'to'] as const).map((k) => (
                    <NumberField
                      key={k}
                      label={t(`energy.${k}`)}
                      value={l[k]}
                      testId={`energy-${k}`}
                      onCommit={(v) => change('loads', l.id, { [k]: v })}
                    />
                  ))}
                  <SelectField
                    label={t('energy.control')}
                    value={l.control}
                    options={(['surplus', 'direct'] as const).map((c) => [
                      c,
                      t(`energy.mode.${c}`),
                    ])}
                    onChange={(c) => change('loads', l.id, { control: c as 'surplus' | 'direct' })}
                  />
                </>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={l.backup}
                  onChange={(ev) => change('loads', l.id, { backup: ev.target.checked })}
                />
                {t('energy.backup')}
              </label>
              {remove('loads', l.id)}
            </div>
          ))}
          <div className="energy-buttons">
            {(['profile', 'appliance', 'ev'] as const).map((kind) => (
              <button key={kind} data-testid={`energy-add-${kind}`} onClick={() => addLoad(kind)}>
                {t(`energy.add.${kind}`)}
              </button>
            ))}
          </div>

          <h4>{t('energy.days')}</h4>
          <div className="energy-buttons">
            {e.days?.map((d) => (
              <button
                key={d.id}
                aria-pressed={d.id === day?.id}
                className={d.id === day?.id ? 'active' : ''}
                onClick={() => setDayId(d.id)}
              >
                {d.name}
              </button>
            ))}
            <button data-testid="energy-add-summer" onClick={() => addDay(t('energy.summer'), 6)}>
              {t('energy.addSummer')}
            </button>
            <button data-testid="energy-add-winter" onClick={() => addDay(t('energy.winter'), 12)}>
              {t('energy.addWinter')}
            </button>
          </div>
          {day && (
            <div className="heat-fields energy-row" data-testid="energy-day">
              <TextField
                label={t('services.name')}
                value={day.name}
                onCommit={(name) => change('days', day.id, { name })}
              />
              {(['month', 'day', 'skyPct'] as const).map((k) => (
                <NumberField
                  key={k}
                  label={t(`energy.${k}`)}
                  value={day[k]}
                  testId={`energy-${k}`}
                  onCommit={(v) => change('days', day.id, { [k]: v })}
                />
              ))}
              <NumberField
                label={t('energy.startSoc')}
                value={day.startSocPct ?? 0}
                testId="energy-startSoc"
                onCommit={(startSocPct) => change('days', day.id, { startSocPct })}
              />
              <HourlyField
                label={t('energy.pvOwn')}
                values={day.pvKw ?? null}
                testId="energy-pvOwn"
                onCommit={(pvKw) => {
                  const rest = { ...day };
                  delete rest.pvKw;
                  save({
                    days: e.days!.map((d) =>
                      d.id === day.id ? { ...rest, ...(pvKw ? { pvKw } : {}) } : d,
                    ),
                  });
                }}
              />
              <label className="check">
                <input
                  type="checkbox"
                  data-testid="energy-outage"
                  checked={!!day.outage}
                  onChange={(ev) => {
                    const rest = { ...day };
                    delete rest.outage;
                    save({
                      days: e.days!.map((d) =>
                        d.id === day.id
                          ? {
                              ...rest,
                              ...(ev.target.checked ? { outage: { from: 18, to: 22 } } : {}),
                            }
                          : d,
                      ),
                    });
                  }}
                />
                {t('energy.outage')}
              </label>
              {day.outage &&
                (['from', 'to'] as const).map((k) => (
                  <NumberField
                    key={k}
                    label={t(`energy.${k}`)}
                    value={day.outage![k]}
                    onCommit={(v) => change('days', day.id, { outage: { ...day.outage!, [k]: v } })}
                  />
                ))}
              {remove('days', day.id)}
            </div>
          )}
          {result && <DayResult result={result} settings={e} />}
          <p className="hint">{t('energy.scope')}</p>
        </>
      )}
    </Window>
  );
}

function DayResult({ result: r, settings }: { result: EnergyDayResult; settings: EnergySettings }) {
  const { t } = useTranslation();
  const [w, h, pad] = [860, 220, 30];
  const top = Math.max(0.1, ...r.steps.flatMap((s) => [s.pvKw, s.loadKw, s.gridKw]));
  const low = Math.min(0, ...r.steps.map((s) => s.gridKw));
  const x = (i: number) => pad + ((w - pad) * i) / r.steps.length;
  const y = (v: number) => 8 + ((h - 26) * (top - v)) / (top - low);
  const path = (pick: (s: EnergyDayResult['steps'][number]) => number) =>
    r.steps.map((s, i) => `${i ? 'L' : 'M'}${x(i)},${y(pick(s))}H${x(i + 1)}`).join('');
  const series = [
    ['pv', '#c98500', path((s) => s.pvKw)],
    ['load', '#1c5cab', path((s) => s.loadKw)],
    ['grid', '#8a3ffc', path((s) => s.gridKw)],
  ] as const;
  const rows: [string, number | null, string][] = [
    ['pvKwh', r.pvKwh, 'kWh'],
    ['loadKwh', r.loadKwh, 'kWh'],
    ['importKwh', r.importKwh, 'kWh'],
    ['exportKwh', r.exportKwh, 'kWh'],
    ['curtailedKwh', r.curtailedKwh, 'kWh'],
    ['lossKwh', r.lossKwh, 'kWh'],
    ['socChange', r.socEndKwh - r.socStartKwh, 'kWh'],
    ['peakImportKw', r.peakImportKw, 'kW'],
    ['selfUsePct', r.selfUsePct, '%'],
    ['selfSufficiencyPct', r.selfSufficiencyPct, '%'],
    ['unservedKwh', r.unservedKwh, 'kWh'],
  ];
  return (
    <>
      {r.issues.length > 0 && (
        <ul data-testid="energy-issues">
          {r.issues.map((x) => (
            <li key={x} className="error" data-testid={`energy-${x}`}>
              {t(`energy.issue.${x}`)}
            </li>
          ))}
        </ul>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={t('energy.chart', { name: r.name })}
        className="energy-chart"
      >
        {[top, 0, ...(low < 0 ? [low] : [])].map((v) => (
          <g key={v}>
            <line x1={pad} x2={w} y1={y(v)} y2={y(v)} stroke="#d0d5dd" />
            <text x={pad - 4} y={y(v) + 4} textAnchor="end" fontSize="11">
              {fmt(v)}
            </text>
          </g>
        ))}
        {[0, 6, 12, 18, 24].map((v) => (
          <text
            key={v}
            x={x((v / 24) * r.steps.length)}
            y={h - 2}
            textAnchor={v === 24 ? 'end' : 'middle'}
            fontSize="11"
          >
            {v}
          </text>
        ))}
        {series.map(([key, color, d]) => (
          <path key={key} d={d} fill="none" stroke={color} strokeWidth={2} />
        ))}
      </svg>
      <p className="energy-legend">
        {series.map(([key, color]) => (
          <span key={key}>
            <i style={{ background: color }} />
            {t(`energy.series.${key}`)}
          </span>
        ))}
      </p>
      <table data-testid="energy-result">
        <tbody>
          {rows.map(([key, value, unit]) => (
            <tr key={key}>
              <td>{t(`energy.result.${key}`)}</td>
              <td data-testid={`energy-${key}`}>
                {fmt(value)} {unit}
              </td>
            </tr>
          ))}
          {r.loads
            .filter((l) => settings.loads?.find((x) => x.id === l.id)?.kind !== 'profile')
            .map((l) => (
              <tr key={l.id}>
                <td>{settings.loads?.find((x) => x.id === l.id)?.name}</td>
                <td>{t('energy.delivered', { kwh: fmt(l.kwh), missing: fmt(l.missingKwh) })}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </>
  );
}
