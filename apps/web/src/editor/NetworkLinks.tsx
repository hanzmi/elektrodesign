import { type Id, RACK_LINK_MEDIA, type RackDevice, type RackLinkMedium } from '@ed/core';
import {
  networkDiagram,
  portConnector,
  type PortIssue,
  rackLinkAt,
  removeRackLink,
  setRackLink,
  switchPortAt,
} from '@ed/lowvoltage';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openRackPorts } from '../navigate';
import { speedText } from '../bomView';
import { useCatalog } from '../catalog';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { OptionalNumberField } from './fields';
import { Action } from '../ui/controls';

export const issueText = (t: TFunction, x: PortIssue) =>
  x.code === 'slowSwitchPort'
    ? t('network.issue.slowSwitchPort', {
        device: speedText(x.deviceMbps),
        port: speedText(x.portMbps),
      })
    : t('network.issue.portPoeTooLow', {
        need: x.needW.toLocaleString('cs-CZ'),
        available: x.availableW.toLocaleString('cs-CZ'),
      });

/** Propojení routerů a switchů mezi sebou se schématem sítě. */
export function NetworkLinks() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const { nodes, links } = useMemo(
    () => networkDiagram(p, (c) => byCode.get(c) ?? null),
    [p, byCode],
  );
  const devices = nodes.map((n) => p.rackDevices[n.id]!);
  const [ends, setEnds] = useState<[string, string]>(['', '']);
  const [medium, setMedium] = useState<RackLinkMedium>('copper');
  if (devices.length < 2)
    return (
      <section className="knx-line">
        <p className="hint">{t('network.noLinks')}</p>
        {nodes.length > 0 && <NetworkDiagram nodes={nodes} links={links} />}
      </section>
    );

  const busy = (id: Id, port: number, own?: Id) => {
    const link = rackLinkAt(p, id, port);
    return (
      (link && link.id !== own) ||
      Object.values(p.portLinks).some((l) => l.switchDeviceId === id && l.switchPort === port)
    );
  };
  const free = (rd: RackDevice, m: RackLinkMedium, own?: Id) =>
    Array.from({ length: rd.ports }, (_, i) => i).filter(
      (i) => !busy(rd.id, i, own) && (m === 'copper' || switchPortAt(rd, i).sfp),
    );
  const name = (rd: RackDevice) => `${p.racks[rd.rackId]?.label}/${rd.label}`;
  const a = devices.find((d) => d.id === ends[0]) ?? devices[0]!;
  const b = devices.find((d) => d.id === ends[1] && d !== a) ?? devices.find((d) => d !== a)!;
  const ports = [free(a, medium)[0], free(b, medium)[0]] as const;
  const ready = ports[0] !== undefined && ports[1] !== undefined && !a.locked && !b.locked;
  const mediumOptions = RACK_LINK_MEDIA.map((m) => (
    <option key={m} value={m}>
      {t(`network.medium.${m}`)}
    </option>
  ));

  return (
    <section className="knx-line" data-testid="network">
      <h3>{t('network.title')}</h3>
      <p className="hint">{t('network.hint')}</p>
      <div className="knx-line-fields">
        {([a, b] as const).map((value, i) => (
          <label key={i}>
            {t(i ? 'network.to' : 'network.from')}
            <select
              data-testid={i ? 'network-to' : 'network-from'}
              value={value.id}
              onChange={(e) => setEnds(i ? [a.id, e.target.value] : [e.target.value, b.id])}
            >
              {devices
                .filter((d) => !i || d !== a)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {name(d)}
                  </option>
                ))}
            </select>
            {ports[i] === undefined && <span className="meta">{t('network.noPort')}</span>}
          </label>
        ))}
        <label>
          {t('network.kind')}
          <select
            data-testid="network-medium"
            value={medium}
            onChange={(e) => setMedium(e.target.value as RackLinkMedium)}
          >
            {mediumOptions}
          </select>
        </label>
        <button
          data-testid="network-add"
          disabled={!ready}
          onClick={() =>
            dispatch(
              setRackLink({
                a: { rackDeviceId: a.id, port: ports[0]! },
                b: { rackDeviceId: b.id, port: ports[1]! },
                medium,
              }),
            )
          }
        >
          {t('network.add')}
        </button>
      </div>
      {links.length > 0 && (
        <div className="table-scroll">
          <table className="ui-table">
            <thead>
              <tr>
                <th>{t('network.from')}</th>
                <th>{t('network.to')}</th>
                <th>{t('network.kind')}</th>
                <th>{t('network.speed')}</th>
                <th>{t('network.length')}</th>
                <th>{t('network.state')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {links.map((l) => {
                const link = p.rackLinks[l.id]!;
                const fixed = [l.a, l.b].some((e) => p.rackDevices[e.rackDeviceId]!.locked);
                const save = (change: Partial<Parameters<typeof setRackLink>[0]>) =>
                  dispatch(
                    setRackLink({ id: l.id, a: link.a, b: link.b, medium: l.medium, ...change }),
                  );
                return (
                  <tr key={l.id} data-testid="network-link">
                    {(['a', 'b'] as const).map((side) => {
                      const rd = p.rackDevices[l[side].rackDeviceId]!;
                      return (
                        <td key={side}>
                          {name(rd)}{' '}
                          <select
                            aria-label={t('network.portOf', { label: rd.label })}
                            disabled={l.locked || fixed}
                            value={link[side].port}
                            onChange={(e) =>
                              save({
                                [side]: { rackDeviceId: rd.id, port: Number(e.target.value) },
                              })
                            }
                          >
                            {free(rd, l.medium, l.id).map((i) => (
                              <option key={i} value={i}>
                                {i + 1} · {portConnector(switchPortAt(rd, i))}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    })}
                    <td>
                      <select
                        aria-label={t('network.kind')}
                        disabled={l.locked || fixed}
                        value={l.medium}
                        onChange={(e) => save({ medium: e.target.value as RackLinkMedium })}
                      >
                        {l.a.sfp && l.b.sfp ? (
                          mediumOptions
                        ) : (
                          <option value={l.medium}>{t(`network.medium.${l.medium}`)}</option>
                        )}
                      </select>
                    </td>
                    <td>{l.speedMbps ? speedText(l.speedMbps) : t('network.speedUnknown')}</td>
                    <td>
                      <fieldset className="plain" disabled={l.locked}>
                        <OptionalNumberField
                          label=""
                          value={l.lengthM}
                          testId="network-length"
                          onCommit={(lengthM) => save({ lengthM })}
                        />
                      </fieldset>
                    </td>
                    <td data-testid="network-state" className={l.issues.length ? 'warn' : ''}>
                      {l.issues.length
                        ? l.issues.map((x) => <div key={x}>{t(`network.issue.${x}`)}</div>)
                        : t('network.ok')}
                    </td>
                    <td>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={l.locked}
                          onChange={(e) => save({ locked: e.target.checked })}
                        />
                        {t('network.locked')}
                      </label>
                      <Action
                        kind="danger"
                        small
                        data-testid="network-remove"
                        disabled={l.locked || fixed}
                        onClick={() => dispatch(removeRackLink({ id: l.id }))}
                      >
                        {t('network.remove')}
                      </Action>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <NetworkDiagram nodes={nodes} links={links} />
    </section>
  );
}

const BOX_W = 250;
const GAP_X = 130;
const LINE = 16;

function NetworkDiagram({ nodes, links }: ReturnType<typeof networkDiagram>) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const bottom = new Map<number, number>();
  const boxes = new Map(
    nodes.map((n) => {
      const lines = n.ends.map((e) => ({
        text: `${e.port} · ${deviceCaption(p, e.deviceId, byCode, labels)}`,
        issue: e.issues.map((x) => issueText(t, x)).join(' '),
      }));
      const y = bottom.get(n.level) ?? 4;
      const h = 30 + lines.length * LINE + (n.connected ? 0 : LINE);
      bottom.set(n.level, y + h + 18);
      return [n.id, { n, lines, x: 4 + n.level * (BOX_W + GAP_X), y, h }] as const;
    }),
  );
  const width = Math.max(...[...boxes.values()].map((b) => b.x + BOX_W)) + 90;
  const height = Math.max(...bottom.values());
  return (
    <div className="network-diagram">
      <svg
        data-testid="network-diagram"
        width={width}
        height={height}
        role="group"
        aria-label={t('network.diagram')}
      >
        {links.map((l) => {
          let from = boxes.get(l.a.rackDeviceId)!;
          let to = boxes.get(l.b.rackDeviceId)!;
          if (from.x > to.x) [from, to] = [to, from];
          // porty na hlavičce, souběžné spoje pod sebou
          const twins = links.filter((x) =>
            [x.a, x.b].every((e) => [from.n.id, to.n.id].includes(e.rackDeviceId)),
          );
          const shift = 12 + twins.indexOf(l) * 9;
          const y1 = from.y + shift;
          const y2 = to.y + shift;
          const x1 = from.x + BOX_W;
          // na stejné úrovni oblouk vpravo
          const same = from.x === to.x;
          const x2 = same ? x1 : to.x;
          const bend = same ? x1 + 50 : (x1 + x2) / 2;
          return (
            <g key={l.id} className={`net-link net-${l.medium}${l.issues.length ? ' warn' : ''}`}>
              <path
                d={`M${x1},${y1} C${bend},${y1} ${bend},${y2} ${x2},${y2}`}
                data-testid="network-edge"
              />
              <text x={same ? x1 + 42 : bend} y={(y1 + y2) / 2 - 4} textAnchor="middle">
                {l.speedMbps ? speedText(l.speedMbps) : '?'}
              </text>
            </g>
          );
        })}
        {[...boxes.values()].map(({ n, lines, x, y, h }) => (
          <g
            key={n.id}
            className="net-node"
            data-testid="network-node"
            role="button"
            tabIndex={0}
            aria-label={n.rack + '/' + n.label + ' · ' + t('network.openPorts')}
            onClick={() => openRackPorts(n.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openRackPorts(n.id);
              }
            }}
          >
            <rect x={x} y={y} width={BOX_W} height={h} rx={4} />
            <text x={x + 8} y={y + 19} className="net-title">
              {n.rack}/{n.label} · {t(`rack.kind.${n.kind}`)}
            </text>
            {!n.connected && (
              <text x={x + 8} y={y + 19 + LINE} className="net-warn">
                {t('network.split')}
              </text>
            )}
            {lines.map((e, i) => (
              <text
                key={i}
                x={x + 8}
                y={y + 19 + LINE * (i + (n.connected ? 1 : 2))}
                className={e.issue ? 'net-warn' : ''}
              >
                {e.issue && <title>{e.issue}</title>}
                {(e.issue ? '⚠ ' : '') + (e.text.length > 38 ? e.text.slice(0, 37) + '…' : e.text)}
              </text>
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}
