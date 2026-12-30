import { type CableRow, cablePath, isLowVoltageCable, summarizeCables } from '@ed/electrical';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { CABLE_TABLE, drawRoute, filterCables, showInPlan, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { CableExport } from './CableExport';
import { CableFacts } from './CableFacts';
import { SelectField } from './fields';
import './cables.css';
import { cableKey, metres, useCableTable } from './routing';

const CABLE_PATHS = ['named', 'direct', 'manual', 'locked', 'missing'] as const;

/** Kabelová tabulka a součty podle typu; je v Obvodech pod rozvaděči. */
export function CableTable() {
  const { t } = useTranslation();
  const { project: p, settings } = useProjectStore();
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
  return (
    <>
      <section>
        <header className="cables-head" data-entity={CABLE_TABLE}>
          <h3>{t('cables.title')}</h3>
          <CableExport />
        </header>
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
    </>
  );
}
