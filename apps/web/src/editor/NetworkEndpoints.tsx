import type { Id } from '@ed/core';
import { roomFinder } from '@ed/geometry';
import {
  disciplineOf,
  type EndpointIssue,
  isActive,
  networkEndpoints,
  rackSpace,
} from '@ed/lowvoltage';
import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import {
  ENDPOINT_STATES,
  filterEndpoints,
  goTo,
  selectRack,
  showDeviceInPlan,
  useNavStore,
} from '../navigate';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { useCircuitLabels } from './circuit-labels';
import { issueText } from './NetworkLinks';
import { linkedPorts } from './RackFront';
import { cableKey, metres, useCables } from './routing';
import './rack.css';

const endpointText = (t: TFunction, x: EndpointIssue) =>
  x.code === 'slowSwitchPort' || x.code === 'portPoeTooLow'
    ? issueText(t, x)
    : t(`network.issue.${x.code}`);

function useEndpoints() {
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  return useMemo(() => networkEndpoints(p, (c) => byCode.get(c) ?? null), [p, byCode]);
}

/** Co v síti je a kde to na stránce najít. */
export function NetworkOverview() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const ends = useEndpoints();
  const kinds = new Map<string, number>();
  for (const d of Object.values(p.devices)) {
    const c = byCode.get(d.catalogCode)?.category;
    if (c && disciplineOf(c) === 'lowVoltage') kinds.set(c, (kinds.get(c) ?? 0) + 1);
  }
  const racks = Object.values(p.racks);
  const active = Object.values(p.rackDevices).filter((d) => isActive(d) && d.ports > 0);
  if (!kinds.size && !racks.length) return null;
  const jumps = [
    ['net-racks', racks.length > 0],
    ['net-endpoints', ends.length > 0],
    ['net-links', active.length > 1],
    ['net-vlan', true],
    ['net-wifi', kinds.has('wifiAp')],
  ] as const;
  const spaces = racks.map((r) => ({ r, space: rackSpace(p, r.id) }));
  return (
    <section className="knx-line net-overview" data-testid="net-overview">
      <dl>
        <div>
          <dt>{t('network.overview.devices')}</dt>
          <dd>
            {[...kinds].map(([c, n]) => `${t(`catalog.category.${c}`)} ${n}`).join(' · ') || '–'}
          </dd>
        </div>
        {spaces.length > 0 && (
          <div>
            <dt>{t('network.overview.racks')}</dt>
            <dd>
              {spaces
                .map(({ r, space }) =>
                  t('network.overview.rack', {
                    label: r.label,
                    used: space.usedU,
                    total: space.heightU,
                  }),
                )
                .join(' · ')}
            </dd>
          </div>
        )}
        {ends.length > 0 && (
          <div>
            <dt>{t('network.overview.ends')}</dt>
            <dd>
              {t('network.overview.linked', {
                n: ends.filter((e) => e.link).length,
                total: ends.length,
              })}
            </dd>
          </div>
        )}
        {active.length > 0 && (
          <div>
            <dt>{t('network.overview.ports')}</dt>
            <dd>
              {active
                .map(
                  (d) =>
                    `${d.label} ${t('rack.freePorts', {
                      free: d.ports - linkedPorts(p, d.id).size,
                      total: d.ports,
                    })}`,
                )
                .join(' · ')}
            </dd>
          </div>
        )}
      </dl>
      <nav className="net-jumps" aria-label={t('network.overview.jump')}>
        {jumps
          .filter(([, shown]) => shown)
          .map(([id]) => (
            <Action
              key={id}
              small
              kind="quiet"
              data-testid={`jump-${id}`}
              onClick={() => document.getElementById(id)?.scrollIntoView({ block: 'start' })}
            >
              {t(`network.jump.${id}`)}
            </Action>
          ))}
      </nav>
    </section>
  );
}

/** Každá zásuvka, kamera a AP: místnost, kabel, patch panel a port switche na jednom řádku. */
export function NetworkEndpoints() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const cables = useCables();
  const { device, port, query, state } = useNavStore((s) => s.rack);
  const ends = useEndpoints();
  const rows = useMemo(() => {
    const roomOf = roomFinder(p);
    const rooms = new Map<Id, string>();
    return ends.map((e) => {
      if (!rooms.has(e.deviceId)) {
        const id = roomOf(e.deviceId);
        rooms.set(e.deviceId, (id && p.rooms[id]?.name) || '');
      }
      const at = (id: Id | null | undefined, n: number | null | undefined) => {
        const rd = id ? p.rackDevices[id] : undefined;
        return rd && n != null
          ? {
              id: rd.id,
              port: n,
              text: `${rd.label}.${isActive(rd) ? n + 1 : String(n + 1).padStart(2, '0')}`,
            }
          : null;
      };
      return {
        ...e,
        name:
          deviceCaption(p, e.deviceId, byCode, labels) +
          (e.of > 1 ? ` · ${t('rack.devicePort', { n: e.port + 1 })}` : ''),
        room: rooms.get(e.deviceId)!,
        panel: at(e.link?.rackDeviceId, e.link?.rackPort),
        sw: at(e.link?.switchDeviceId, e.link?.switchPort),
      };
    });
  }, [p, ends, byCode, labels, t]);
  if (!rows.length) return null;
  const words = query.trim().toLocaleLowerCase('cs').split(/\s+/);
  const shown = rows.filter(
    (r) =>
      (state === 'all' || (state === 'unlinked' ? !r.link : r.issues.length > 0)) &&
      words.every((w) =>
        [r.name, r.room, r.panel?.text, r.sw?.text].join(' ').toLocaleLowerCase('cs').includes(w),
      ),
  );
  const link = (to: { id: Id; port: number; text: string } | null, testId: string) =>
    to ? (
      <button
        className="linklike"
        data-testid={testId}
        aria-pressed={device === to.id && port === to.port}
        onClick={() => selectRack(to.id, to.port)}
      >
        {to.text}
      </button>
    ) : (
      '–'
    );
  return (
    <section className="knx-line" id="net-endpoints" data-testid="net-endpoints">
      <h3>{t('network.ends.title')}</h3>
      <div className="net-filter">
        <label>
          {t('network.ends.search')}
          <input
            type="search"
            data-testid="endpoint-search"
            value={query}
            placeholder={t('network.ends.searchHint')}
            onChange={(e) => filterEndpoints({ query: e.target.value })}
          />
        </label>
        <Switcher
          label={t('network.ends.state')}
          testId="endpoint-state-"
          value={state}
          options={ENDPOINT_STATES.map((x) => [x, t(`network.ends.states.${x}`)])}
          onChange={(x) => filterEndpoints({ state: x })}
        />
        <span className="meta" role="status">
          {t('network.ends.shown', { n: shown.length, total: rows.length })}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="hint">{t('network.ends.none')}</p>
      ) : (
        <div className="net-ends">
          <table className="ui-table">
            <thead>
              <tr>
                <th>{t('rack.portDevice')}</th>
                <th>{t('network.ends.room')}</th>
                <th>{t('rack.cable')}</th>
                <th>{t('network.ends.panel')}</th>
                <th>{t('rack.switchPort')}</th>
                <th>{t('network.ends.link')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const here = [r.panel, r.sw].some((x) => x && x.id === device && x.port === port);
                const row = `${r.deviceId}@${r.kind}${r.port}`;
                const c = cables.byKey.get(cableKey(r.deviceId, r.kind, r.port));
                return (
                  <tr
                    key={row}
                    data-testid="endpoint"
                    data-entity={row}
                    data-port-on={here || undefined}
                  >
                    <td>
                      <button
                        className="linklike"
                        title={t('network.showInPlan')}
                        data-testid="endpoint-plan"
                        onClick={() => showDeviceInPlan(r.deviceId, row)}
                      >
                        {r.name}
                      </button>
                    </td>
                    <td>{r.room || '–'}</td>
                    <td>
                      {c ? (
                        <button
                          className="linklike"
                          data-testid="endpoint-cable"
                          title={t('related.cables')}
                          onClick={() => goTo('cables', `${r.deviceId}#${r.kind}`, { every: true })}
                        >
                          {c.lengthMm != null ? metres(c.lengthMm) : t('cable.status.noRoute')}
                        </button>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td>{link(r.panel, 'endpoint-panel')}</td>
                    <td>{r.kind === 'coax' ? '–' : link(r.sw, 'endpoint-switch')}</td>
                    <td className={r.issues.length ? 'warn' : ''}>
                      {r.issues.length
                        ? r.issues.map((x) => <div key={x.code}>{endpointText(t, x)}</div>)
                        : t('network.ends.linked')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
