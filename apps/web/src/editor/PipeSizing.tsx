import {
  type Id,
  type PipeMedium,
  type PipeSizing,
  SIZING_GROUPS,
  type SizingGroup,
} from '@ed/core';
import { setRouteDiscipline } from '@ed/geometry';
import {
  type PathLoss,
  type RouteSizing,
  type ServiceReport,
  isAir,
  pipeSizing,
  setServiceSettings,
  sizingGroup,
} from '@ed/services';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatSizes, parseSizes } from '../serviceText';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number | null, digits = 1) =>
  n === null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
type NumberInput = Exclude<keyof PipeSizing, 'sizes' | 'source' | 'local'>;
/** Číselné podklady skupiny; závlaha bere tlak přípojky z vody. */
const FIELDS: Record<SizingGroup, readonly NumberInput[]> = {
  water: ['maxMs', 'roughnessMm', 'localFactor', 'supply', 'outlet', 'device'],
  irrigation: ['maxMs', 'roughnessMm', 'localFactor', 'outlet', 'device'],
  air: ['maxMs', 'roughnessMm', 'localFactor', 'supply', 'outlet'],
};

/** Vzduch má jiné tlaky než voda a závlaha ventil místo ohřívače. */
const fieldText = (group: SizingGroup, key: string) =>
  group === 'air' && (key === 'supply' || key === 'outlet')
    ? `${key}Air`
    : group === 'irrigation' && key === 'device'
      ? 'deviceValve'
      : key;

/** Dimenzování potrubí vody a vzduchu: podklady, návrh průměrů a tlakové ztráty cest. */
export function PipeSizingPanel(props: {
  report: ServiceReport;
  unitName: (id: Id) => string;
  onRoute: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const store = useProjectStore();
  const p = store.project;
  const { report } = props;
  const { routes, paths, fans } = useMemo(() => pipeSizing(p, report), [p, report]);
  /** Ruční volba řádku; jinak se vezmou jen trasy bez průměru. */
  const [picked, setPicked] = useState<ReadonlyMap<Id, boolean>>(new Map());
  const [badSizes, setBadSizes] = useState<SizingGroup | null>(null);

  const used = new Set(report.edges.map((e) => sizingGroup(e.medium)));
  if (used.has('irrigation')) used.add('water');
  const groups = SIZING_GROUPS.filter((g) => used.has(g));
  const sizing = p.serviceSettings?.sizing ?? {};
  const save = (group: SizingGroup, key: keyof PipeSizing, value: unknown) => {
    const next: Record<string, unknown> = { ...sizing[group], [key]: value };
    if (value === null || value === '') delete next[key];
    store.dispatch(setServiceSettings({ sizing: { [group]: next } }));
  };

  /** Místní odpory z tvarovek potřebují poloměr kolena místo násobku. */
  const fields = (group: SizingGroup) =>
    FIELDS[group].map((key) =>
      key === 'localFactor' && sizing[group]?.local === 'fittings' ? 'bendRatio' : key,
    );
  const usable = (r: RouteSizing) => !!r.proposed && !r.locked && r.state !== 'ok';
  const chosen = routes.filter(
    (r) => usable(r) && (picked.get(r.routeId) ?? r.state === 'missing'),
  );
  const apply = () => {
    store.batch(
      chosen.map((r) =>
        setRouteDiscipline({
          id: r.routeId,
          diameterMm: r.proposed!.outerMm,
          boreMm: r.proposed!.boreMm,
        }),
      ),
      t('pipeSizing.apply', { n: chosen.length }),
    );
    setPicked(new Map());
  };
  const flowUnit = (m: PipeMedium) => (isAir(m) ? 'm³/h' : 'l/min');
  const size = (outer: number | null, bore: number | null) =>
    outer === null && bore === null
      ? '—'
      : outer === bore
        ? `⌀ ${fmt(bore)}`
        : `⌀ ${outer === null ? '?' : fmt(outer)} / ${bore === null ? '?' : fmt(bore)}`;
  const missing = (list: readonly string[]) =>
    list.length > 0 && (
      <span className="hint">
        {t('pipeSizing.missing', { list: list.map((x) => t(`pipeSizing.input.${x}`)).join(', ') })}
      </span>
    );

  const breakdown = (x: PathLoss, unit: 'kPa' | 'Pa') =>
    x.local.length > 0 && (
      <span className="hint" data-testid="sizing-local">
        {x.local
          .map((y) =>
            t('pipeSizing.localRow', {
              name: t(`pipeSizing.localPart.${y.kind}`),
              n: y.count,
              loss: fmt(unit === 'kPa' ? y.pa / 1000 : y.pa, unit === 'kPa' ? 2 : 1),
              unit,
            }),
          )
          .join(' · ')}
      </span>
    );

  if (!groups.length) return <p>{t('pipeSizing.none')}</p>;
  const water = paths.filter((x) => !isAir(x.medium));
  const air = paths.filter((x) => x.medium === 'supplyAir' || x.medium === 'extractAir');
  return (
    <div className="pipe-sizing">
      <h4>{t('pipeSizing.inputs')}</h4>
      <p className="hint">{t('pipeSizing.inputsHint')}</p>
      {used.has('water') && (
        <SelectField
          label={t('pipeSizing.demand')}
          testId="sizing-demand"
          value={p.serviceSettings?.waterDemand ?? 'sum'}
          options={(['sum', 'root'] as const).map((x) => [x, t(`pipeSizing.demandKind.${x}`)])}
          onChange={(v) =>
            store.dispatch(setServiceSettings({ waterDemand: v === 'root' ? 'root' : null }))
          }
        />
      )}
      {groups.map((group) => (
        <fieldset key={group} data-testid={`sizing-inputs-${group}`}>
          <legend>{t(`pipeSizing.group.${group}`)}</legend>
          <div className="heat-fields">
            <TextField
              label={t('pipeSizing.sizes')}
              testId={`sizing-${group}-sizes`}
              placeholder={group === 'air' ? '100; 125' : '16/12; 20/15,4'}
              value={formatSizes(sizing[group]?.sizes ?? [])}
              onCommit={(text) => {
                const sizes = parseSizes(text);
                setBadSizes(sizes ? null : group);
                if (sizes) save(group, 'sizes', sizes.length ? sizes : null);
              }}
            />
            <SelectField
              label={t('pipeSizing.local')}
              testId={`sizing-${group}-local`}
              value={sizing[group]?.local ?? 'factor'}
              options={(['factor', 'fittings'] as const).map((x) => [
                x,
                t(`pipeSizing.localKind.${x}`),
              ])}
              onChange={(v) => save(group, 'local', v === 'fittings' ? v : null)}
            />
            {fields(group).map((key) => (
              <OptionalNumberField
                key={key}
                label={t(`pipeSizing.field.${fieldText(group, key)}`)}
                testId={`sizing-${group}-${key}`}
                value={sizing[group]?.[key] ?? null}
                onCommit={(v) => save(group, key, v)}
              />
            ))}
            <TextField
              label={t('pipeSizing.source')}
              testId={`sizing-${group}-source`}
              value={sizing[group]?.source ?? ''}
              onCommit={(v) => save(group, 'source', v.trim())}
            />
          </div>
          {badSizes === group && (
            <p role="alert" data-testid="sizing-bad">
              {t('pipeSizing.badSizes')}
            </p>
          )}
        </fieldset>
      ))}

      <h4>{t('pipeSizing.routes')}</h4>
      <table data-testid="sizing-routes">
        <thead>
          <tr>
            <th>{t('services.route')}</th>
            <th>{t('services.mediumTitle')}</th>
            <th>{t('services.flowTitle')}</th>
            <th>{t('pipeSizing.current')}</th>
            <th>{t('services.velocity')}</th>
            <th>{t('pipeSizing.proposed')}</th>
            <th>{t('services.velocity')}</th>
            <th>{t('pipeSizing.result')}</th>
          </tr>
        </thead>
        <tbody>
          {routes.map((r) => (
            <tr key={r.routeId} data-testid="sizing-route" data-state={r.state}>
              <td>
                <input
                  type="checkbox"
                  aria-label={t('pipeSizing.use', { route: p.routes[r.routeId]!.label })}
                  disabled={!usable(r)}
                  checked={chosen.includes(r)}
                  onChange={(e) => setPicked(new Map(picked).set(r.routeId, e.target.checked))}
                />{' '}
                <button className="linklike" onClick={() => props.onRoute(r.routeId)}>
                  {p.routes[r.routeId]!.label}
                </button>
              </td>
              <td>{t(`services.medium.${r.medium}`)}</td>
              <td>{r.design === null ? '—' : `${fmt(r.design)} ${flowUnit(r.medium)}`}</td>
              <td>{size(r.current.outerMm, r.current.boreMm)}</td>
              <td>{fmt(r.velocity, 2)}</td>
              <td>{r.proposed ? size(r.proposed.outerMm, r.proposed.boreMm) : '—'}</td>
              <td>{fmt(r.proposedMs, 2)}</td>
              <td>
                {t(`pipeSizing.state.${r.state}`)}
                {r.locked && ` · ${t('services.locked')}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <Action kind="primary" data-testid="sizing-apply" disabled={!chosen.length} onClick={apply}>
          {t('pipeSizing.apply', { n: chosen.length })}
        </Action>
      </p>

      {water.length > 0 && (
        <>
          <h4>{t('pipeSizing.waterLosses')}</h4>
          <table data-testid="sizing-water">
            <thead>
              <tr>
                <th>{t('pipeSizing.outletUnit')}</th>
                <th>{t('services.mediumTitle')}</th>
                <th>{t('services.length')}</th>
                <th>{t('pipeSizing.pipeLoss')} (kPa)</th>
                <th>{t('pipeSizing.localLoss')} (kPa)</th>
                <th>{t('pipeSizing.height')} (kPa)</th>
                <th>{t('pipeSizing.spare')} (kPa)</th>
              </tr>
            </thead>
            <tbody>
              {[...water]
                .sort((a, b) => (a.sparePa ?? Infinity) - (b.sparePa ?? Infinity))
                .map((x) => (
                  <tr
                    key={`${x.unitId}:${x.medium}`}
                    className={(x.sparePa ?? 0) < 0 ? 'over' : ''}
                  >
                    <td>
                      {props.unitName(x.unitId)} {missing(x.missing)} {breakdown(x, 'kPa')}
                    </td>
                    <td>{t(`services.medium.${x.medium}`)}</td>
                    <td>{fmt(x.lengthMm / 1000)}</td>
                    <td>{fmt(x.pipePa === null ? null : x.pipePa / 1000)}</td>
                    <td>{fmt(x.localPa === null ? null : x.localPa / 1000)}</td>
                    <td>{fmt(x.heightPa / 1000)}</td>
                    <td>
                      {fmt(x.sparePa === null ? null : x.sparePa / 1000)}
                      {(x.sparePa ?? 0) < 0 && ` · ${t('pipeSizing.short')}`}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}

      {air.length > 0 && (
        <>
          <h4>{t('pipeSizing.airLosses')}</h4>
          <table data-testid="sizing-air">
            <thead>
              <tr>
                <th>{t('pipeSizing.vent')}</th>
                <th>{t('services.mediumTitle')}</th>
                <th>{t('services.length')}</th>
                <th>{t('pipeSizing.pipeLoss')} (Pa)</th>
                <th>{t('pipeSizing.localLoss')} (Pa)</th>
                <th>{t('pipeSizing.throttle')} (Pa)</th>
              </tr>
            </thead>
            <tbody>
              {air.map((x) => (
                <tr key={`${x.unitId}:${x.medium}`}>
                  <td>
                    {props.unitName(x.unitId)} {missing(x.missing)} {breakdown(x, 'Pa')}
                  </td>
                  <td>{t(`services.medium.${x.medium}`)}</td>
                  <td>{fmt(x.lengthMm / 1000)}</td>
                  <td>{fmt(x.pipePa)}</td>
                  <td>{fmt(x.localPa)}</td>
                  <td>{fmt(x.throttlePa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul data-testid="sizing-fans">
            {fans.map((f) => (
              <li key={`${f.unitId}:${f.side}`} className={(f.sparePa ?? 0) < 0 ? 'over' : ''}>
                <span>
                  <strong>
                    {props.unitName(f.unitId)} · {t(`pipeSizing.side.${f.side}`)}
                  </strong>
                  : {t('pipeSizing.fan', { loss: fmt(f.lossPa), spare: fmt(f.sparePa) })}
                  {(f.sparePa ?? 0) < 0 && ` ${t('pipeSizing.fanShort')}`}
                  {f.noOutside && ` ${t('pipeSizing.noOutside')}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="hint">{t('pipeSizing.scope')}</p>
    </div>
  );
}
