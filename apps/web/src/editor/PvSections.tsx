import type { EnergySettings, PvField, PvMount, PvPanel, PvString, PvTracker } from '@ed/core';
import { type PvLayout, type PvLayoutIssue, pvSurfaces } from '@ed/geometry';
import { energyYear, pvWiring } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ids, useProjectStore } from '../store';
import { Action, Notice } from '../ui/controls';
import { HourlyField } from './HourlyField';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number | null, digits = 1) =>
  n === null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
type Save = (c: { [K in keyof EnergySettings]?: EnergySettings[K] | null }) => void;
interface Props {
  energy: EnergySettings;
  save: Save;
}
/** Vynechá prázdné hodnoty; ve vstupu energie nezadaný údaj chybí. */
const filled = <T extends object>(o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) as T;

const SIZE = ['wp', 'widthMm', 'heightMm'] as const;
const DATA = ['vocV', 'vmpV', 'iscA', 'impA', 'vocPct', 'pmaxPct', 'iscPct', 'maxSystemV'] as const;

/** Panel z katalogového listu; elektrické údaje jsou potřeba jen pro stringy. */
export function PanelFields({ energy, save, wiring }: Props & { wiring?: boolean }) {
  const { t } = useTranslation();
  const panel = energy.panel;
  if (!panel)
    return (
      <button data-testid="pv-add-panel" onClick={() => save({ panel: { name: '' } })}>
        {t('pv.addPanel')}
      </button>
    );
  const set = (c: { [K in keyof PvPanel]?: PvPanel[K] | null }) =>
    save({ panel: filled<PvPanel>({ ...panel, ...c }) });
  return (
    <div className="heat-fields" data-testid="pv-panel">
      {!wiring && (
        <TextField
          label={t('pv.panelName')}
          value={panel.name}
          testId="pv-name"
          onCommit={(name) => set({ name })}
        />
      )}
      {!wiring &&
        SIZE.map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`pv.panel.${k}`)}
            min={k === 'wp' ? 0 : 100}
            value={panel[k] ?? null}
            testId={`pv-${k}`}
            onCommit={(v) => set({ [k]: v })}
          />
        ))}
      {wiring &&
        DATA.map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`pv.panel.${k}`)}
            value={panel[k] ?? null}
            min={k.endsWith('Pct') ? -5 : 0}
            testId={`pv-${k}`}
            onCommit={(v) => set({ [k]: v })}
          />
        ))}
      {!wiring && (
        <Action kind="danger" onClick={() => save({ panel: null })}>
          {t('action.delete')}
        </Action>
      )}
    </div>
  );
}

/** Plochy střechy s natočením; `value` je `roofId:side`. */
export function useSurfaces() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  return useMemo(
    () =>
      pvSurfaces(p).map((s) => {
        const { gx, gy } = s.faces[0]!.plane;
        const key =
          Math.abs(gx) > Math.abs(gy) ? (gx > 0 ? 'left' : 'right') : gy > 0 ? 'top' : 'bottom';
        return {
          roofId: s.roofId,
          side: s.side,
          value: `${s.roofId}:${s.side}`,
          label: `${s.faces[0]!.name} · ${t(`pv.falls.${key}`)}`,
        };
      }),
    [p, t],
  );
}

/** Pole panelů na ploše střechy: rozložení, náhled a vynechané panely. */
export function MountedField({
  field,
  layout,
  issues,
  change,
}: {
  field: PvField;
  layout: PvLayout | null;
  issues: readonly PvLayoutIssue[];
  change: (c: Partial<PvField>) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const surfaces = useSurfaces();
  const mount = field.mount!;
  const set = (c: Partial<PvMount>) => change({ mount: { ...mount, ...c } });
  const resize = (c: Partial<PvMount>) =>
    set({
      ...c,
      without: layout
        ? [...layout.slots.filter((s) => !s.used).map((s) => s.anchor), ...layout.unmatched]
        : mount.without,
    });
  const at = `${mount.roofId}:${mount.side}`;
  const faces =
    pvSurfaces(p).find((s) => s.roofId === mount.roofId && s.side === mount.side)?.faces ?? [];
  const points = faces.flatMap((f) => f.polygon);
  const [xs, ys] = [points.map((q) => q.x), points.map((q) => q.y)];
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
  const poly = (c: readonly { x: number; y: number }[]) => c.map((q) => `${q.x},${q.y}`).join(' ');
  const flip = (key: string) => {
    if (!layout) return;
    const without = layout.slots
      .filter((s) => (s.key === key ? s.used : !s.used))
      .map((s) => s.anchor);
    set({ without: [...without, ...layout.unmatched] });
  };
  return (
    <>
      <SelectField
        label={t('pv.surface')}
        value={surfaces.some((s) => s.value === at) ? at : ''}
        options={[
          ...(surfaces.some((s) => s.value === at)
            ? []
            : [['', t('pv.noSurface')] as [string, string]]),
          ...surfaces.map((s): [string, string] => [s.value, s.label]),
        ]}
        testId="pv-surface"
        onChange={(v) => {
          const s = surfaces.find((x) => x.value === v);
          if (!s) return;
          const old = surfaces.find((x) => x.value === at)?.label;
          change({
            mount: { ...mount, roofId: s.roofId, side: s.side, without: [] },
            // vlastní název zůstane, převzatý jde s plochou
            ...(field.name === old && { name: s.label }),
          });
        }}
      />
      <SelectField
        label={t('pv.orientation')}
        value={mount.portrait ? 'portrait' : 'landscape'}
        options={(['portrait', 'landscape'] as const).map((v) => [v, t(`pv.${v}`)])}
        testId="pv-orientation"
        onChange={(v) => resize({ portrait: v === 'portrait' })}
      />
      <NumberField
        label={t('pv.marginMm')}
        min={0}
        value={mount.marginMm}
        testId="pv-marginMm"
        onCommit={(marginMm) => resize({ marginMm })}
      />
      <NumberField
        label={t('pv.gapMm')}
        min={0}
        value={mount.gapMm}
        testId="pv-gapMm"
        onCommit={(gapMm) => resize({ gapMm })}
      />
      <div className="pv-preview">
        {issues.map((x) => (
          <Notice key={x} kind="warning" data-testid={`pv-${x}`}>
            {t(`pv.issue.${x}`)}
          </Notice>
        ))}
        {layout && (
          <>
            {layout.unmatched.length > 0 && (
              <Action
                small
                onClick={() =>
                  set({ without: mount.without.filter((k) => !layout.unmatched.includes(k)) })
                }
              >
                {t('pv.discardUnmatched', { n: layout.unmatched.length })}
              </Action>
            )}
            <p data-testid="pv-count">
              {t('pv.placed', {
                count: layout.count,
                kwp: fmt(layout.kwp, 2),
                tilt: fmt(layout.tiltDeg),
                azimuth: layout.azimuthDeg === null ? '—' : fmt(layout.azimuthDeg, 0) + '°',
              })}
            </p>
            <svg
              viewBox={`${x0 - w * 0.01} ${y0 - h * 0.01} ${w * 1.02} ${h * 1.02}`}
              role="group"
              aria-label={t('pv.preview')}
            >
              {faces.map((f) => (
                <polygon key={f.id} className="pv-face" points={poly(f.polygon)} />
              ))}
              {layout.slots.map((s) => {
                const [, row, column] = s.key.split(':').map(Number);
                return (
                  <polygon
                    key={s.key}
                    className={s.used ? 'pv-slot used' : 'pv-slot'}
                    points={poly(s.corners)}
                    role="checkbox"
                    tabIndex={0}
                    aria-checked={s.used}
                    aria-label={t('pv.slot', { row: row! + 1, column })}
                    onClick={() => flip(s.key)}
                    onKeyDown={(e) => {
                      if (e.key !== ' ' && e.key !== 'Enter') return;
                      e.preventDefault();
                      flip(s.key);
                    }}
                  />
                );
              })}
            </svg>
            <p className="hint">{t('pv.previewHint')}</p>
            {mount.without.length > 0 && (
              <Action small onClick={() => set({ without: [] })}>
                {t('pv.all')}
              </Action>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Zapojení do stringů: údaje z katalogových listů a kontrola napětí a proudů. */
export function WiringSection({ energy: e, save }: Props) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const wiring = useMemo(() => pvWiring(p), [p]);
  const trackers = e.inverter?.trackers ?? [];
  const setTrackers = (list: PvTracker[]) =>
    save({
      inverter: filled({
        ...e.inverter!,
        trackers: list.length ? list : null,
      }) as typeof e.inverter,
    });
  const setTracker = (id: string, c: { [K in keyof PvTracker]?: PvTracker[K] | null }) =>
    setTrackers(trackers.map((x) => (x.id === id ? filled<PvTracker>({ ...x, ...c }) : x)));
  const strings = e.strings ?? [];
  const setString = (id: string, c: Partial<PvString>) =>
    save({ strings: strings.map((s) => (s.id === id ? { ...s, ...c } : s)) });
  const fieldName = (id: string) => e.pv?.find((f) => f.id === id)?.name || t('energy.pv');
  return (
    <>
      <h4>{t('pv.sheet')}</h4>
      {e.panel ? <PanelFields energy={e} save={save} wiring /> : <p>{t('pv.needPanel')}</p>}
      <div className="heat-fields">
        {(['cellMinC', 'cellMaxC'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`pv.${k}`)}
            min={-60}
            max={120}
            value={e[k] ?? null}
            testId={`pv-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
      </div>
      <p className="hint">{t('pv.sheetHint')}</p>

      <h4>{t('pv.inverter')}</h4>
      {!e.inverter ? (
        <p>{t('pv.needInverter')}</p>
      ) : (
        <>
          <div className="heat-fields">
            <OptionalNumberField
              label={t('pv.maxDcV')}
              value={e.inverter.maxDcV ?? null}
              testId="pv-maxDcV"
              onCommit={(v) =>
                save({ inverter: filled({ ...e.inverter!, maxDcV: v }) as typeof e.inverter })
              }
            />
          </div>
          {trackers.map((x) => {
            const r = wiring.trackers.find((w) => w.tracker.id === x.id);
            return (
              <div className="heat-fields energy-row" key={x.id} data-testid="pv-tracker">
                <TextField
                  label={t('services.name')}
                  value={x.name}
                  onCommit={(name) => setTracker(x.id, { name })}
                />
                {(['minV', 'maxV', 'maxA', 'maxIscA'] as const).map((k) => (
                  <OptionalNumberField
                    key={k}
                    label={t(`pv.tracker.${k}`)}
                    value={x[k] ?? null}
                    testId={`pv-${k}`}
                    onCommit={(v) => setTracker(x.id, { [k]: v })}
                  />
                ))}
                <Action
                  kind="danger"
                  onClick={() => setTrackers(trackers.filter((y) => y.id !== x.id))}
                >
                  {t('action.delete')}
                </Action>
                {!!r?.strings && (
                  <div className="pv-check">
                    <p>{t('pv.currents', { imp: fmt(r.impA), isc: fmt(r.iscA) })}</p>
                    {r.issues.map((i) => (
                      <Notice
                        key={i}
                        kind={i.startsWith('missing') ? 'warning' : 'error'}
                        data-testid={`pv-${i}`}
                      >
                        {t(`pv.trackerIssue.${i}`)}
                      </Notice>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <button
            data-testid="pv-add-tracker"
            onClick={() =>
              setTrackers([...trackers, { id: ids.next(), name: `MPPT ${trackers.length + 1}` }])
            }
          >
            {t('pv.addTracker')}
          </button>
        </>
      )}

      <h4>{t('pv.strings')}</h4>
      {wiring.strings.map((r) => {
        const s = r.string;
        return (
          <div className="heat-fields energy-row" key={s.id} data-testid="pv-string">
            <TextField
              label={t('services.name')}
              value={s.name}
              onCommit={(name) => setString(s.id, { name })}
            />
            <SelectField
              label={t('pv.field')}
              value={s.fieldId ?? ''}
              options={[
                ['', t('pv.unset')],
                ...(e.pv ?? []).map((f): [string, string] => [f.id, fieldName(f.id)]),
              ]}
              testId="pv-string-field"
              onChange={(v) => setString(s.id, { fieldId: v || null })}
            />
            <SelectField
              label={t('pv.input')}
              value={s.trackerId ?? ''}
              options={[
                ['', t('pv.unset')],
                ...trackers.map((x): [string, string] => [x.id, x.name]),
              ]}
              testId="pv-string-tracker"
              onChange={(v) => setString(s.id, { trackerId: v || null })}
            />
            {(['count', 'parallel'] as const).map((k) => (
              <NumberField
                key={k}
                label={t(`pv.${k}`)}
                min={1}
                integer
                value={s[k]}
                testId={`pv-${k}-input`}
                onCommit={(v) => setString(s.id, { [k]: v })}
              />
            ))}
            <Action
              kind="danger"
              onClick={() => save({ strings: strings.filter((x) => x.id !== s.id) })}
            >
              {t('action.delete')}
            </Action>
            <div className="pv-check">
              <p data-testid="pv-volts">
                {t('pv.volts', {
                  voc: fmt(r.vocMaxV, 0),
                  max: fmt(r.vmpMaxV, 0),
                  min: fmt(r.vmpMinV, 0),
                })}
                {r.allowed &&
                  ' ' +
                    (r.allowed.min > r.allowed.max
                      ? t('pv.allowedNone')
                      : t('pv.allowed', r.allowed))}
              </p>
              {r.issues.map((i) => (
                <Notice
                  key={i}
                  kind={i.startsWith('missing') || i.startsWith('no') ? 'warning' : 'error'}
                  data-testid={`pv-${i}`}
                >
                  {t(`pv.stringIssue.${i}`)}
                </Notice>
              ))}
            </div>
          </div>
        );
      })}
      <button
        data-testid="pv-add-string"
        onClick={() =>
          save({
            strings: [
              ...strings,
              {
                id: ids.next(),
                name: `String ${strings.length + 1}`,
                fieldId: e.pv?.[0]?.id ?? null,
                trackerId: trackers[strings.length % (trackers.length || 1)]?.id ?? null,
                count: 1,
                parallel: 1,
              },
            ],
          })
        }
      >
        {t('pv.addString')}
      </button>
      {wiring.fields
        .filter((f) => f.placed !== f.wired)
        .map((f) => (
          <Notice key={f.id} kind="warning" data-testid="pv-unwired">
            {t('pv.wired', { name: fieldName(f.id), placed: f.placed, wired: f.wired })}
          </Notice>
        ))}
      <p className="hint">{t('pv.wiringHint')}</p>
    </>
  );
}

const MONTHS = 12;
/** Rok po měsících, ceny elektřiny a prostá návratnost. */
export function YearSection({ energy: e, save }: Props) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const r = useMemo(() => energyYear(p), [p]);
  const year = e.year ?? {};
  const set = (c: { [K in keyof typeof year]?: (typeof year)[K] | null }) => {
    const next = filled<typeof year>({ ...year, ...c });
    save({ year: Object.keys(next).length ? next : null });
  };
  const monthName = (m: number) =>
    new Date(2001, m - 1, 1).toLocaleString('cs-CZ', { month: 'long' });
  const usable = r && !r.issues.some((i) => i === 'noYield' || i === 'noShape' || i === 'noLoads');
  const kc = (n: number | null) => (n === null ? '—' : `${fmt(n, 0)} Kč`);
  return (
    <>
      <h4>{t('pv.year')}</h4>
      <div className="heat-fields">
        <HourlyField
          label={t('pv.pvKwh')}
          count={MONTHS}
          values={year.pvKwh ?? null}
          testId="pv-year-yield"
          onCommit={(pvKwh) => set({ pvKwh })}
        />
        <HourlyField
          label={t('pv.loadPct')}
          count={MONTHS}
          values={year.loadPct ?? null}
          testId="pv-year-load"
          onCommit={(loadPct) => set({ loadPct })}
        />
      </div>
      <p className="hint">{t('pv.yearHint')}</p>
      <h4>{t('pv.prices')}</h4>
      <div className="heat-fields">
        <HourlyField
          label={t('pv.buyKc')}
          single
          values={year.buyKc ?? null}
          testId="pv-buy"
          onCommit={(buyKc) => set({ buyKc })}
        />
        <OptionalNumberField
          label={t('pv.sellKc')}
          min={-1000}
          value={year.sellKc ?? null}
          testId="pv-sell"
          onCommit={(sellKc) => set({ sellKc })}
        />
        {(['investKc', 'yearlyKc'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`pv.${k}`)}
            value={year[k] ?? null}
            testId={`pv-${k}`}
            onCommit={(v) => set({ [k]: v })}
          />
        ))}
      </div>
      {r && r.issues.length > 0 && (
        <Notice kind="info" data-testid="pv-year-issues">
          {t('pv.missing', { list: r.issues.map((i) => t(`pv.yearIssue.${i}`)).join(', ') })}
        </Notice>
      )}
      {r && usable && (
        <>
          <dl className="pv-totals">
            {(
              [
                ['saving', kc(r.savingKc)],
                [
                  'payback',
                  r.paybackYears === null ? '—' : t('pv.years', { n: fmt(r.paybackYears) }),
                ],
                ['selfUse', `${fmt(r.selfUsePct, 0)} %`],
                ['selfSufficiency', `${fmt(r.selfSufficiencyPct, 0)} %`],
              ] as const
            ).map(([key, value]) => (
              <div key={key}>
                <dt>{t(`pv.total.${key}`)}</dt>
                <dd data-testid={`pv-${key}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="pv-table">
            <table className="ui-table" data-testid="pv-months">
              <thead>
                <tr>
                  <th>{t('pv.month')}</th>
                  <th>{t('pv.column.pv')}</th>
                  <th>{t('pv.column.load')}</th>
                  <th>{t('pv.column.import')}</th>
                  <th>{t('pv.column.export')}</th>
                  <th>{t('pv.column.unused')}</th>
                  <th>{t('pv.column.cost')}</th>
                  <th>{t('pv.column.without')}</th>
                </tr>
              </thead>
              <tbody>
                {[...r.months, { month: 0, ...r.total }].map((m) => (
                  <tr key={m.month} className={m.month ? '' : 'total'}>
                    <td>{m.month ? monthName(m.month) : t('pv.sum')}</td>
                    <td>{fmt(m.pvKwh, 0)}</td>
                    <td>{fmt(m.loadKwh, 0)}</td>
                    <td>{fmt(m.importKwh, 0)}</td>
                    <td>{fmt(m.exportKwh, 0)}</td>
                    <td>{fmt(m.curtailedKwh + m.clippedKwh, 0)}</td>
                    <td>{fmt(m.costKc, 0)}</td>
                    <td>{fmt(m.costWithoutKc, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hint">{t('pv.yearScope')}</p>
    </>
  );
}
