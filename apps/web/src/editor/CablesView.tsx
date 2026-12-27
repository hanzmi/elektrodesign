import { zoneParams, legacyWallZones, setCableReserves, setRuleOverride } from '@ed/electrical';
import { resolveDevice } from '@ed/geometry';
import { ruleParam } from '@ed/rules';
import { useTranslation } from 'react-i18next';
import { cableWorkbook } from '../bom-export';
import { useCatalog } from '../catalog';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { CableSizing } from './CableSizing';
import { OptionalNumberField } from './fields';
import { metres, useCableTable, useRoutingOptions } from './routing';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ZONE_KEYS = [
  ['topFromCeilingMm', 'zoneTop'],
  ['topWidthMm', 'zoneTopWidth'],
  ['bottomFromFloorMm', 'zoneBottom'],
  ['bottomWidthMm', 'zoneBottomWidth'],
  ['verticalFromEdgeMm', 'zoneVertical'],
  ['verticalWidthMm', 'zoneVerticalWidth'],
] as const;

/** Záložka Kabely (M4 C10): rezervy, instalační zóny, kabelová tabulka, součty a export. */
export function CablesView() {
  const { t } = useTranslation();
  const {
    project: p,
    batch,
    dispatch,
    select,
    setFloor,
    setMainView,
    setTool,
    requestFocus,
    updateSettings,
    settings,
  } = useProjectStore();
  const { catalog } = useCatalog();
  const { profile } = useRoutingOptions();
  const full = useCableTable();
  // filtr profese z ribbonu (Elektro / Slaboproud, v2 S2)
  const lv = (k: string) => k === 'data' || k === 'coax';
  const rows = full.rows.filter(
    (r) => settings.discipline === 'all' || (settings.discipline === 'lowVoltage') === lv(r.kind),
  );
  const table = { ...full, rows };
  const zone = (k: string) => {
    const v = ruleParam(profile, p.rulesOverrides, 'ZONE.WALL', k);
    return typeof v === 'number' ? v : null;
  };
  const zonesMissing = !zoneParams(profile, p.rulesOverrides);
  return (
    <div className="cables-view" data-testid="cables-view">
      <section>
        <div className="cables-head">
          <h3>{t('cables.title')}</h3>
          <button
            data-testid="cables-export"
            disabled={table.rows.length === 0}
            onClick={() => {
              const bytes = cableWorkbook(p, catalog, t);
              if (bytes) downloadBytes(bytes, 'kabelova-tabulka.xlsx', XLSX_MIME);
            }}
          >
            {t('cables.export')}
          </button>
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
        {table.rows.length === 0 ? (
          <p className="hint">{t('cables.none')}</p>
        ) : (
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
              {table.rows.map((r) => (
                <tr
                  key={`${r.deviceId}#${r.kind}#${r.port}`}
                  data-testid="cable-row"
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
                    {r.locked && <span className="meta"> · {t('cables.locked')}</span>}
                  </td>
                  <td>{r.cableType ?? <em>{t('cables.unknownType')}</em>}</td>
                  <td>{r.from}</td>
                  <td>{r.to}</td>
                  <td>{r.circuit}</td>
                  <td className="num" data-testid="cable-length">
                    {r.lengthMm === null ? '—' : metres(r.lengthMm)}
                  </td>
                  <td>
                    {[
                      r.status === 'direct' ? t('laying.direct') : r.routes.join(' → '),
                      r.layings.map((l) => t(`laying.${l}`)).join(', '),
                    ]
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
                      <button
                        className="guide-route"
                        onClick={() => {
                          const d = p.devices[r.deviceId];
                          if (!d) return;
                          setFloor(d.floorId);
                          setMainView('plan');
                          updateSettings({ routeTargetId: null });
                          setTool('route');
                          const pos = resolveDevice(p, d)?.pose;
                          if (pos) requestFocus([{ x: pos.x, y: pos.y }]);
                        }}
                      >
                        {t('guide.route')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {table.rows.some((r) => r.findings.includes('reservesMissing')) && (
          <p className="hint">{t('cable.finding.reservesMissing')}</p>
        )}
      </section>

      {table.totals.length > 0 && (
        <section>
          <h3>{t('cables.totals')}</h3>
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
                    {r.missing > 0 && (
                      <span className="meta"> ({t('cables.missing', { n: r.missing })})</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {settings.discipline !== 'lowVoltage' && <CableSizing />}
      <section className="cables-settings">
        <fieldset>
          <legend>{t('cables.reserves')}</legend>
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
          <legend>{t('route.zoneParams')}</legend>
          {ZONE_KEYS.map(([k, label]) => (
            <OptionalNumberField
              key={k}
              label={t(`route.${label}`)}
              value={zone(k)}
              onCommit={(v) => dispatch(setRuleOverride({ ruleId: 'ZONE.WALL', key: k, value: v }))}
            />
          ))}
          <p className="hint">{t('route.zoneScope')}</p>
          {ZONE_KEYS.every(([k]) => zone(k) === null) && (
            <button
              type="button"
              onClick={() =>
                batch(
                  ZONE_KEYS.map(([key]) =>
                    setRuleOverride({ ruleId: 'ZONE.WALL', key, value: legacyWallZones[key] }),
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
      </section>
    </div>
  );
}
