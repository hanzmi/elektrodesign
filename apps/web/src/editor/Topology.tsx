import type { Id, Panel, PanelDevice } from '@ed/core';
import {
  channelName,
  childrenIndex,
  circuitAt,
  linkStatus,
  occupancy,
  outputUsage,
  panelOccupancy,
  panelTree,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { categoryIn, ledChannelsIn, useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { deviceCaption } from '../proposalText';

/**
 * Topologie (vzor UniFi Topology): rozvaděče podle napájení → chrániče → přístroje → vývody
 * a kanály → řetězy prvků. Klik na prvek ho vybere v půdorysu.
 */
export function Topology() {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const panels = Object.values(p.panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  const roots = panels.filter((x) => !x.fedFrom || !p.panels[x.fedFrom]);
  const itemOfDevice = (id: Id) => byCode.get(p.devices[id]?.catalogCode ?? '') ?? null;
  const loose = Object.values(p.devices).filter((d) => {
    if (panels.some((x) => x.deviceId === d.id)) return false;
    return linkStatus(p, d.id, itemOfDevice) !== 'connected';
  });
  return (
    <div className="topology" data-testid="topology">
      {panels.length === 0 && <p className="hint">{t('topology.empty')}</p>}
      <ul className="topo-tree">
        {roots.map((x) => (
          <PanelNode key={x.id} panel={x} all={panels} />
        ))}
      </ul>
      {loose.length > 0 && (
        <section>
          <h4>{t('topology.loose', { count: loose.length })}</h4>
          <ul className="topo-tree" data-testid="topology-loose">
            {loose.map((d) => (
              <DeviceLeaf key={d.id} id={d.id} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function pdSummary(t: TFunction, pd: PanelDevice): string {
  const parts = [t(`panelDevice.kind.${pd.kind}`)];
  if (pd.ratedCurrentA) parts.push(`${pd.characteristic ?? ''}${pd.ratedCurrentA} A`);
  if (pd.residualMa) parts.push(`${pd.residualMa} mA`);
  if (pd.kind === 'knxActuator' && pd.channels)
    parts.push(
      `${pd.channels}× ${pd.channelType ? t(`panelDevice.channelType.${pd.channelType}`) : ''}`.trim(),
    );
  return parts.join(' · ');
}

function PanelNode(props: { panel: Panel; all: Panel[] }) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const occ = panelOccupancy(p, props.panel.id, categoryIn(p, byCode), ledChannelsIn(p, byCode));
  const children = props.all.filter((x) => x.fedFrom === props.panel.id);
  return (
    <li className="topo-panel">
      <div className="topo-row">
        <strong>{t('topology.panel', { label: props.panel.label || '?' })}</strong>
        <span className="meta">{t('link.occupancy', { used: occ.used, total: occ.total })}</span>
      </div>
      <ul>
        {panelTree(p, props.panel.id).map((g, i) =>
          g.rcd ? (
            <li key={g.rcd.id}>
              <div className="topo-row">
                <strong>{g.rcd.label}</strong> <span className="meta">{pdSummary(t, g.rcd)}</span>
              </div>
              <ul>
                {g.devices.map((pd) => (
                  <PanelDeviceNode key={pd.id} pd={pd} />
                ))}
              </ul>
            </li>
          ) : (
            g.devices.map((pd) => <PanelDeviceNode key={`${i}-${pd.id}`} pd={pd} />)
          ),
        )}
        {children.map((x) => (
          <PanelNode key={x.id} panel={x} all={props.all} />
        ))}
      </ul>
    </li>
  );
}

function PanelDeviceNode(props: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const index = childrenIndex(p);
  const { byCode } = useCatalog();
  const categoryOf = categoryIn(p, byCode);
  const usage = outputUsage(p, props.pd.id, categoryOf, ledChannelsIn(p, byCode));
  const occ = occupancy(p, props.pd.id, categoryOf, ledChannelsIn(p, byCode));
  const phase = circuitAt(p, props.pd.id, 1)?.phase ?? null;
  return (
    <li>
      <div className="topo-row">
        <strong>{props.pd.label}</strong>
        <span className="meta">{pdSummary(t, props.pd)}</span>
        {phase && (
          <span className="pd-phase" title={t('topology.phase', { phase })}>
            {phase}
          </span>
        )}
        {occ.total > 1 && <span className="pd-occ">{`${occ.used}/${occ.total}`}</span>}
      </div>
      <ul>
        {usage.map((u) => (
          <li key={u.channel}>
            {usage.length > 1 && (
              <div className="topo-row">
                <span className="pd-port">{u.name}</span>
                {u.direct.length === 0 && (
                  <span className="meta">
                    {u.pair !== null
                      ? t('link.pairOf', { name: channelName(u.pair) })
                      : u.led !== null
                        ? t('link.ledOf', { name: channelName(u.led) })
                        : t('link.free')}
                  </span>
                )}
                {u.controllers.map((c) => (
                  <DeviceButton key={c} id={c} prefix="⇠ " />
                ))}
              </div>
            )}
            <ul>
              {u.direct.map((id) => (
                <Chain key={id} id={id} index={index} seen={new Set()} />
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </li>
  );
}

function Chain(props: { id: Id; index: Map<string, Id[]>; seen: Set<Id> }) {
  if (props.seen.has(props.id)) return null;
  props.seen.add(props.id);
  const next = props.index.get(props.id) ?? [];
  return (
    <li>
      <DeviceButton id={props.id} />
      {next.length > 0 && (
        <ul>
          {next.map((c) => (
            <Chain key={c} id={c} index={props.index} seen={props.seen} />
          ))}
        </ul>
      )}
    </li>
  );
}

function DeviceLeaf(props: { id: Id }) {
  return (
    <li>
      <DeviceButton id={props.id} />
    </li>
  );
}

function DeviceButton(props: { id: Id; prefix?: string }) {
  const { project: p, select, setFloor, setMainView } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const d = p.devices[props.id];
  if (!d) return null;
  const floor = p.floors[d.floorId];
  return (
    <button
      className="linklike"
      data-testid="topology-device"
      data-entity={d.id}
      onClick={() => {
        setFloor(d.floorId);
        setMainView('plan');
        select({ kind: 'device', id: d.id });
      }}
    >
      {props.prefix}
      {deviceCaption(p, d.id, byCode, labels)}
      {floor && <span className="meta"> · {floor.name}</span>}
    </button>
  );
}
