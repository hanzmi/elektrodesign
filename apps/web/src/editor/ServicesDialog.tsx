import type { Id, PipeUse } from '@ed/core';
import {
  type ServiceIssue,
  airBalance,
  irrigationZones,
  isAir,
  serviceQuantities,
  serviceReport,
  setServiceSettings,
} from '@ed/services';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { quantityName } from '../serviceText';
import { useNavStore } from '../navigate';
import { useModules } from '../professions';
import { useProjectStore } from '../store';
import { PipeRoutesPanel } from './PipeRoutes';
import { PipeSizingPanel } from './PipeSizing';
import { OptionalNumberField } from './fields';
import './services.css';
import { Window } from '../ui/window';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Kontrola potrubních rozvodů: nálezy, bilance vzduchu, průtoky a spády, závlaha a soupis. */
export function ServicesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const store = useProjectStore();
  const [tab, setTab] = useState<'check' | 'routes' | 'sizing'>('check');
  const p = store.project;
  const disabled = useModules((s) => s.disabled);
  const hidden = disabled.includes('plan') || disabled.includes('water');
  const radonHidden = disabled.includes('plan') || disabled.includes('ventilation');
  const toParts = (use: PipeUse) => {
    onClose();
    useNavStore.setState({ foundationPart: { kind: 'pipe', id: null, stage: null, use } });
    store.setMainView('foundation');
  };
  const { report, balance, zones, quantities } = useMemo(() => {
    const report = serviceReport(p);
    return {
      report,
      balance: airBalance(p),
      zones: irrigationZones(p, report),
      quantities: serviceQuantities(p, report),
    };
  }, [p]);
  const jump = (at: { floorId: Id; x: number; y: number; unitId?: Id; edgeId?: Id }) => {
    store.setMainView('plan');
    store.setFloor(at.floorId);
    store.setTool('select');
    store.updateSettings({ showRoutes: true });
    if (at.unitId) store.select({ kind: 'unit', id: at.unitId });
    else if (at.edgeId) store.select({ kind: 'routeEdge', id: at.edgeId });
    store.requestFocus([{ x: at.x, y: at.y }]);
    onClose();
  };
  const unitName = (id: Id) => p.units[id]!.name || t(`services.kind.${p.units[id]!.kind}`);
  const values = (x: ServiceIssue) => {
    if (x.value === undefined) return '';
    const unit =
      x.code === 'highVelocity'
        ? 'm/s'
        : x.code === 'portBelow'
          ? 'mm'
          : x.code === 'lowSlope' || x.code === 'backfall'
            ? '%'
            : x.medium && isAir(x.medium)
              ? 'm³/h'
              : 'l/min';
    const limit = x.limit === undefined ? '' : ` (${t('services.limit')} ${fmt(x.limit)} ${unit})`;
    return `: ${fmt(x.value)} ${unit}${limit}`;
  };
  const jumpEdge = (edgeId: Id) => {
    const n = p.routeNodes[p.routeEdges[edgeId]!.a]!;
    jump({ floorId: n.floorId, x: n.x, y: n.y, edgeId });
  };
  const roomName = (id: Id | null) => {
    const r = id && p.rooms[id];
    return r ? `${r.number} ${r.name}`.trim() : t('services.noRoom');
  };
  return (
    <Window className="services" label={t('services.title')} kind="live" onClose={onClose}>
      <div className="energy-buttons">
        {(['check', 'routes', 'sizing'] as const).map((x) => (
          <button
            key={x}
            aria-pressed={tab === x}
            className={tab === x ? 'active' : ''}
            data-testid={`services-tab-${x}`}
            onClick={() => setTab(x)}
          >
            {t(`services.tab.${x}`)}
          </button>
        ))}
        {!radonHidden && (
          <button
            data-testid="services-radon"
            title={t('services.radonPartsHint')}
            onClick={() => toParts('radon')}
          >
            {t('services.radonParts')}
          </button>
        )}
        {!hidden && (
          <button
            data-testid="services-parts"
            title={t('services.fromPartsHint')}
            onClick={() => toParts('sewage')}
          >
            {t('services.fromParts')}
          </button>
        )}
      </div>
      {tab === 'routes' ? (
        <PipeRoutesPanel unitName={unitName} />
      ) : tab === 'sizing' ? (
        <PipeSizingPanel
          report={report}
          unitName={unitName}
          onRoute={(id) => jumpEdge(report.edges.find((e) => e.routeId === id)!.edgeId)}
        />
      ) : (
        <>
          <h4>{t('services.issues', { n: report.issues.length })}</h4>
          {report.issues.length ? (
            <ul data-testid="services-issues">
              {report.issues.map((x, i) => (
                <li key={i} data-testid={`service-${x.code}`}>
                  <span>
                    <strong>{t(`services.issue.${x.code}`)}</strong>
                    {values(x)} · {p.floors[x.floorId]?.name}
                    {x.medium && ` · ${t(`services.medium.${x.medium}`)}`}
                    {x.unitId && ` · ${unitName(x.unitId)}`}
                    {(x.routeId ?? (x.edgeId && p.routeEdges[x.edgeId]?.routeId)) &&
                      ` · ${p.routes[x.routeId ?? p.routeEdges[x.edgeId!]!.routeId]!.label}`}
                  </span>
                  <button onClick={() => jump(x)} data-testid="service-jump">
                    {t('space.jump')}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('services.noIssues')}</p>
          )}
          <OptionalNumberField
            label={t('services.minSlope')}
            value={p.serviceSettings?.minSlopePct ?? null}
            testId="services-slope"
            onCommit={(minSlopePct) => store.dispatch(setServiceSettings({ minSlopePct }))}
          />
          <p className="hint">{t('services.minSlopeHint')}</p>

          {(balance.rooms.length > 0 || balance.missing > 0) && (
            <>
              <h4>{t('services.balance')}</h4>
              <table data-testid="services-balance">
                <thead>
                  <tr>
                    <th>{t('services.room')}</th>
                    <th>{t('services.supply')}</th>
                    <th>{t('services.extract')}</th>
                  </tr>
                </thead>
                <tbody>
                  {balance.rooms.map((r) => (
                    <tr key={r.roomId ?? ''}>
                      <td>{roomName(r.roomId)}</td>
                      <td>{fmt(r.supply)}</td>
                      <td>{fmt(r.extract)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>{t('services.total')}</td>
                    <td>{fmt(balance.supply)}</td>
                    <td>{fmt(balance.extract)}</td>
                  </tr>
                </tfoot>
              </table>
              <p data-testid="services-difference">
                {t('services.difference', { flow: fmt(balance.difference) })}
                {balance.missing > 0 && ` ${t('services.missing', { n: balance.missing })}`}
              </p>
            </>
          )}

          {zones.length > 0 && (
            <>
              <h4>{t('services.zones')}</h4>
              <ul data-testid="services-zones">
                {zones.map((z) => (
                  <li key={z.unitId}>
                    <span>
                      {t('services.zone', {
                        name: unitName(z.unitId),
                        n: z.emitters,
                        flow: z.flow === null ? '?' : fmt(z.flow),
                        available: z.available === null ? '?' : fmt(z.available),
                      })}{' '}
                      {z.controlDeviceId
                        ? t('services.controlledBy', {
                            name:
                              p.devices[z.controlDeviceId]?.label ||
                              p.devices[z.controlDeviceId]?.catalogCode,
                          })
                        : t('services.noControl')}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {report.edges.length > 0 && (
            <>
              <h4>{t('services.pipes')}</h4>
              <table data-testid="services-pipes">
                <thead>
                  <tr>
                    <th>{t('services.route')}</th>
                    <th>{t('services.mediumTitle')}</th>
                    <th>{t('services.length')}</th>
                    <th>{t('services.flowTitle')}</th>
                    <th>{t('services.velocity')}</th>
                    <th>{t('services.slope')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.edges.map((e) => (
                    <tr key={e.edgeId}>
                      <td>
                        <button className="linklike" onClick={() => jumpEdge(e.edgeId)}>
                          {p.routes[e.routeId]!.label}
                        </button>
                      </td>
                      <td>{t(`services.medium.${e.medium}`)}</td>
                      <td>{fmt(e.lengthMm / 1000)}</td>
                      <td>
                        {e.flow === null
                          ? '—'
                          : `${fmt(e.flow)} ${isAir(e.medium) ? 'm³/h' : 'l/min'}`}
                      </td>
                      <td>{e.velocity === null ? '—' : fmt(e.velocity)}</td>
                      <td>{e.slopePct === null ? '—' : fmt(e.slopePct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {quantities.length > 0 && (
            <>
              <h4>{t('services.quantities')}</h4>
              <table data-testid="services-quantities">
                <tbody>
                  {quantities.map((q) => (
                    <tr key={q.key}>
                      <td>{quantityName(q, t)}</td>
                      <td>
                        {fmt(q.qty)} {q.item === 'pipe' ? 'm' : 'ks'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="hint">{t('services.scope')}</p>
        </>
      )}
    </Window>
  );
}
