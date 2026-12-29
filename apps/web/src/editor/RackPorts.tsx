import type { Id, RackDevice } from '@ed/core';
import {
  linkPort,
  lvPorts,
  needsPoe,
  POE_CLASSES,
  type PortBlock,
  type PortCapability,
  portCapability,
  portConnector,
  portDifferences,
  portIssues,
  type PortSetting,
  switchPortAt,
  switchPortBlock,
  unlinkPort,
  updateRackDevice,
} from '@ed/lowvoltage';
import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { speedText } from '../bomView';
import { useCatalog } from '../catalog';
import { selectRack, showDeviceInPlan, useNavStore } from '../navigate';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { issueText } from './NetworkLinks';
import { linkedPorts } from './RackFront';
import { cableKey, metres, useCables } from './routing';

const SPEEDS = [10, 100, 1000, 2500, 5000, 10000, 25000, 40000, 50000, 100000];

/** Vybraný port posune do zorného pole tabulky. */
function usePortRow(port: number | null) {
  const table = useRef<HTMLTableElement>(null);
  useEffect(() => {
    if (port !== null)
      table.current?.querySelector('[data-port-on]')?.scrollIntoView({ block: 'nearest' });
  }, [port]);
  return table;
}

const watts = (w: number) => `${w.toLocaleString('cs-CZ')} W`;

/** Co port umí podle výrobce. */
function capabilityText(t: TFunction, can: PortCapability | null): string {
  if (!can) return t('rack.can.unknown');
  return [
    can.connector,
    can.speedMbps ? speedText(can.speedMbps) : null,
    can.sfp
      ? null
      : can.poe === null
        ? t('rack.can.poeSomewhere')
        : can.poe
          ? `PoE${can.poeW ? ` ${watts(can.poeW)}` : ''}`
          : t('rack.can.noPoe'),
  ]
    .filter(Boolean)
    .join(' · ');
}

function freeText(t: TFunction, port: PortSetting): string {
  if (port.sfp) return t('rack.free.sfp');
  if (!port.poe) return t('rack.free.noPoe');
  return port.poeW ? t('rack.free.poeW', { w: watts(port.poeW) }) : t('rack.free.poe');
}

/** Porty switche nebo routeru: co umí, jak jsou nastavené a kam vedou. */
export function SwitchPorts({ id }: { id: Id }) {
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const { t } = useTranslation();
  const labels = useCircuitLabels();
  const selected = useNavStore((s) => (s.rack.device === id ? s.rack.port : null));
  const table = usePortRow(selected);
  const sw = p.rackDevices[id]!;
  const place = (rd: RackDevice) => `${p.racks[rd.rackId]?.label}/${rd.label}`;
  const links = new Map(
    Object.values(p.portLinks)
      .filter((l) => l.switchDeviceId === id)
      .map((l) => [l.switchPort, l]),
  );
  const blockText = (b: PortBlock) =>
    b.code === 'device'
      ? t('rack.block.device', { label: deviceCaption(p, b.deviceId, byCode, labels) })
      : b.code === 'rackDevice'
        ? t('rack.block.device', { label: place(p.rackDevices[b.rackDeviceId]!) })
        : t(`rack.block.${b.code}`);
  return (
    <div className="switch-ports">
      <table ref={table} className="knx-ga" data-testid="switch-ports">
        <caption>
          {sw.label} · {sw.modelCode ?? t(`rack.kind.${sw.kind}`)} ·{' '}
          {t('rack.freePorts', { free: sw.ports - linkedPorts(p, id).size, total: sw.ports })}
          {!sw.modelCode && <p className="meta">{t('rack.can.pickModel')}</p>}
        </caption>
        <thead>
          <tr>
            <th rowSpan={2}>{t('rack.port')}</th>
            <th rowSpan={2}>{t('rack.can.title')}</th>
            <th colSpan={3}>{t('rack.set')}</th>
            <th rowSpan={2}>{t('rack.target')}</th>
            <th rowSpan={2}>{t('rack.via')}</th>
            <th rowSpan={2}>{t('rack.moveTo')}</th>
          </tr>
          <tr>
            <th>{t('rack.connector')}</th>
            <th>PoE</th>
            <th>{t('rack.speed')}</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: sw.ports }, (_, i) => {
            const port = i + 1;
            const info = switchPortAt(sw, i);
            const link = links.get(i);
            const d = link && p.devices[link.deviceId];
            const item = d ? (byCode.get(d.catalogCode) ?? null) : null;
            const block = switchPortBlock(p, sw, i, null);
            const peer = block?.code === 'rackDevice' ? block : null;
            const can = portCapability(p, sw, i);
            const over = portDifferences(can, info);
            const panel = link && p.rackDevices[link.rackDeviceId];
            const change = (v: Partial<PortSetting>) =>
              dispatch(updateRackDevice({ id, switchPort: { port, ...v } }));
            return (
              <tr
                key={port}
                data-testid="switch-port-row"
                data-port={port}
                data-entity={link?.deviceId}
                data-port-on={selected === i || undefined}
              >
                <td>
                  <button
                    className="linklike"
                    aria-label={t('rack.selectPort', { n: port })}
                    aria-pressed={selected === i}
                    data-testid="switch-port-pick"
                    onClick={() => selectRack(id, i)}
                  >
                    {port}
                  </button>
                </td>
                <td className="meta" data-testid="switch-port-can">
                  {capabilityText(t, can)}
                </td>
                <td>
                  <select
                    disabled={sw.locked || !!link || !!peer}
                    title={link || peer ? t('rack.unplugFirst') : undefined}
                    aria-label={t('rack.connectorOf', { n: port })}
                    value={info.sfp ? 'SFP' : 'RJ45'}
                    onChange={(e) => change({ sfp: e.target.value === 'SFP' })}
                  >
                    <option>RJ45</option>
                    <option value="SFP">{info.sfp ? portConnector(info) : 'SFP'}</option>
                  </select>
                </td>
                <td className="port-poe">
                  <input
                    type="checkbox"
                    aria-label={t('rack.poeOf', { n: port })}
                    title={info.sfp ? t('rack.sfpNoPoe') : undefined}
                    disabled={sw.locked || info.sfp}
                    checked={info.poe}
                    onChange={(e) => change({ poe: e.target.checked })}
                  />
                  {info.poe && (
                    <select
                      disabled={sw.locked}
                      aria-label={t('rack.poeWOf', { n: port })}
                      value={info.poeW ?? ''}
                      onChange={(e) => change({ poeW: Number(e.target.value) || null })}
                    >
                      <option value="">? W</option>
                      {info.poeW && !POE_CLASSES.some((c) => c.portW === info.poeW) && (
                        <option value={info.poeW}>{watts(info.poeW)}</option>
                      )}
                      {POE_CLASSES.map((c) => (
                        <option key={c.portW} value={c.portW}>
                          {c.name} · {watts(c.portW)}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td>
                  <select
                    disabled={sw.locked}
                    aria-label={t('rack.speedOf', { n: port })}
                    value={info.speedMbps ?? ''}
                    onChange={(e) => change({ speedMbps: Number(e.target.value) || null })}
                  >
                    <option value="">{t('network.speedUnknown')}</option>
                    {[...new Set([...SPEEDS, ...(info.speedMbps ? [info.speedMbps] : [])])].map(
                      (n) => (
                        <option key={n} value={n}>
                          {speedText(n)}
                        </option>
                      ),
                    )}
                  </select>
                </td>
                <td data-testid="switch-port-target">
                  {link && d ? (
                    <button
                      className="linklike"
                      title={t('network.showInPlan')}
                      data-testid="switch-port-device"
                      onClick={() => showDeviceInPlan(d.id, d.id)}
                    >
                      {deviceCaption(p, d.id, byCode, labels)}
                      {lvPorts(item)[link.kind] > 1 &&
                        ` · ${t('rack.devicePort', { n: link.port + 1 })}`}
                    </button>
                  ) : peer ? (
                    <button
                      className="linklike"
                      data-testid="switch-port-peer"
                      onClick={() => selectRack(peer.rackDeviceId, peer.port)}
                    >
                      {place(p.rackDevices[peer.rackDeviceId]!)} ·{' '}
                      {t('network.port', { n: peer.port + 1 })}
                    </button>
                  ) : (
                    <span className="meta">{freeText(t, info)}</span>
                  )}
                  {over.map((x) => (
                    <div key={x} className="rack-findings" data-testid="switch-port-over">
                      {t(`rack.over.${x}`, { can: capabilityText(t, can) })}
                    </div>
                  ))}
                  {(d ? portIssues(item, info) : []).map((x) => (
                    <div key={x.code} className="rack-findings">
                      {issueText(t, x)}
                    </div>
                  ))}
                  {needsPoe(item) && !info.poe && (
                    <div className="rack-findings">{t('network.issue.missingPoE')}</div>
                  )}
                </td>
                <td>
                  {link && panel && (
                    <button
                      className="linklike"
                      data-testid="switch-port-panel"
                      onClick={() => selectRack(panel.id, link.rackPort)}
                    >
                      {panel.label}.{String(link.rackPort + 1).padStart(2, '0')}
                    </button>
                  )}
                </td>
                <td>
                  {link && (
                    <select
                      disabled={sw.locked || d?.locked}
                      aria-label={t('rack.moveFrom', { n: port })}
                      value={i}
                      onChange={(e) => {
                        const to = Number(e.target.value);
                        dispatch(
                          linkPort({
                            deviceId: link.deviceId,
                            port: link.port,
                            kind: link.kind,
                            rackDeviceId: link.rackDeviceId,
                            rackPort: link.rackPort,
                            switchDeviceId: id,
                            switchPort: to,
                          }),
                        );
                        selectRack(id, to);
                      }}
                    >
                      {Array.from({ length: sw.ports }, (_, k) => {
                        const why = switchPortBlock(p, sw, k, item, link.id);
                        return (
                          <option key={k} value={k} disabled={k !== i && !!why}>
                            {k + 1}
                            {why ? ` · ${blockText(why)}` : switchPortAt(sw, k).poe ? ' · PoE' : ''}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Porty patch panelu / rozbočovače: port → prvek, port switche, kabel (délka a nálezy). */
export function PortTable(props: { rackDeviceId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const cables = useCables();
  const d = p.rackDevices[props.rackDeviceId];
  const port = useNavStore((s) => (s.rack.device === props.rackDeviceId ? s.rack.port : null));
  const table = usePortRow(port);
  if (!d || d.ports === 0) return null;
  const rack = p.racks[d.rackId]!;
  const byPort = new Map(
    Object.values(p.portLinks)
      .filter((l) => l.rackDeviceId === d.id)
      .map((l) => [l.rackPort, l]),
  );
  return (
    <table ref={table} className="knx-ga rack-ports" data-testid="rack-ports">
      <caption>
        {rack.label}/{d.label} · {t(`rack.kind.${d.kind}`)} ·{' '}
        {t('rack.freePorts', { free: d.ports - byPort.size, total: d.ports })}
      </caption>
      <thead>
        <tr>
          <th>{t('rack.port')}</th>
          <th>{t('rack.portDevice')}</th>
          {d.kind === 'patchPanel' && <th>{t('rack.switchPort')}</th>}
          <th>{t('rack.cable')}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: d.ports }, (_, i) => {
          const l = byPort.get(i);
          if (!l) return null;
          const sw = l.switchDeviceId ? p.rackDevices[l.switchDeviceId] : undefined;
          const c = cables.byKey.get(cableKey(l.deviceId, l.kind, l.port));
          const findings = (c?.findings ?? []).filter((f) => f !== 'reservesMissing');
          return (
            <tr
              key={i}
              data-testid="rack-port-row"
              data-entity={l.deviceId}
              data-port-on={port === i || undefined}
              className={l.origin === 'manual' ? 'manual' : ''}
            >
              <td>
                <select
                  aria-label={t('rack.port')}
                  data-testid="rack-port-select"
                  value={i}
                  onChange={(e) =>
                    dispatch(
                      linkPort({
                        deviceId: l.deviceId,
                        kind: l.kind,
                        port: l.port,
                        rackDeviceId: d.id,
                        rackPort: Number(e.target.value),
                        switchDeviceId: l.switchDeviceId,
                        switchPort: l.switchPort,
                      }),
                    )
                  }
                >
                  {Array.from({ length: d.ports }, (_, k) => k)
                    .filter((k) => k === i || !byPort.has(k))
                    .map((k) => (
                      <option key={k} value={k}>
                        {String(k + 1).padStart(2, '0')}
                      </option>
                    ))}
                </select>
              </td>
              <td>
                <button
                  className="linklike"
                  title={t('network.showInPlan')}
                  data-testid="rack-port-device"
                  onClick={() => showDeviceInPlan(l.deviceId, l.deviceId)}
                >
                  {deviceCaption(p, l.deviceId, byCode, labels)}
                </button>
                {(() => {
                  const n = byCode.get(p.devices[l.deviceId]?.catalogCode ?? '');
                  const count =
                    l.kind === 'data' ? n?.lowVoltage?.dataPorts : n?.lowVoltage?.coaxPorts;
                  return (count ?? 1) > 1 ? ` · ${t('rack.devicePort', { n: l.port + 1 })}` : '';
                })()}
              </td>
              {d.kind === 'patchPanel' && (
                <td>
                  {sw && l.switchPort !== null ? (
                    <button
                      className="linklike"
                      data-testid="rack-port-switch"
                      onClick={() => selectRack(sw.id, l.switchPort)}
                    >
                      {`${sw.label}.${l.switchPort + 1}`}
                    </button>
                  ) : (
                    '–'
                  )}
                </td>
              )}
              <td>
                {c?.lengthMm != null ? metres(c.lengthMm) : t('cable.status.noRoute')}
                {findings.length > 0 && (
                  <details className="rack-findings" data-testid="rack-port-findings">
                    <summary>⚠ {t('rack.findings', { count: findings.length })}</summary>
                    <ul>
                      {findings.map((f) => (
                        <li key={f}>{t(`cable.finding.${f}`)}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </td>
              <td>
                {l.locked && <span className="meta">{t('rack.manual')} </span>}
                <button
                  className="linklike"
                  data-testid="rack-port-unlink"
                  onClick={() =>
                    dispatch(unlinkPort({ deviceId: l.deviceId, kind: l.kind, port: l.port }))
                  }
                >
                  {t('rack.unlink')}
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
