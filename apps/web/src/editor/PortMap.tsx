import type { Id, PortLink, RackDevice } from '@ed/core';
import { roomFinder } from '@ed/geometry';
import {
  isActive,
  linkPort,
  portConnector,
  switchPortAt,
  switchPortBlock,
  updateRackDevice,
} from '@ed/lowvoltage';
import { useState, useRef, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { speedText } from '../bomView';
import { useCatalog } from '../catalog';
import {
  goTo,
  openRackPorts,
  selectRack,
  showDeviceInPlan,
  showNetworkTab,
  useNavStore,
} from '../navigate';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { useCircuitLabels } from './circuit-labels';
import { endpointText, useEndpoints } from './NetworkEndpoints';
import { linkedPorts } from './RackFront';
import { PortTable, SPEEDS, SwitchPorts } from './RackPorts';
import { cableKey, metres, useCables } from './routing';

const at = (l: PortLink, id: Id, port: number | null) =>
  port !== null &&
  ((l.rackDeviceId === id && l.rackPort === port) ||
    (l.switchDeviceId === id && l.switchPort === port));
const label = (d: RackDevice, i: number) => d.label + '.' + String(i + 1).padStart(2, '0');

/** Ruční propojení používá stejné příkazy a kontroly jako tabulka portů. */
export function PortMap() {
  const { project: p, dispatch } = useProjectStore();
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const cables = useCables();
  const ends = useEndpoints();
  const nav = useNavStore((s) => s.rack);
  const [target, setTarget] = useState<Id | null>(null);
  const [pending, setPending] = useState<Id | null>(null);
  const [drag, setDrag] = useState<Id | null>(null);
  const devices = Object.values(p.rackDevices)
    .filter(
      (d) => d.ports > 0 && (isActive(d) || d.kind === 'patchPanel' || d.kind === 'tvSplitter'),
    )
    .sort(
      (a, b) =>
        p.racks[a.rackId]!.label.localeCompare(p.racks[b.rackId]!.label, 'cs', { numeric: true }) ||
        a.positionU - b.positionU,
    );
  const selected = devices.find((d) => d.id === nav.device) ?? devices[0];
  if (!selected)
    return (
      <section className="knx-line">
        <p>{t('network.noPorts')}</p>
        <Action onClick={() => showNetworkTab('rack')}>{t('network.startRack')}</Action>
      </section>
    );
  const name = (d: RackDevice) => p.racks[d.rackId]!.label + '/' + d.label;
  const caption = (e: (typeof ends)[number]) =>
    deviceCaption(p, e.deviceId, byCode, labels) +
    (e.of > 1 ? ' · ' + t('rack.devicePort', { n: e.port + 1 }) : '');
  const port =
    nav.device === selected.id && nav.port !== null && nav.port < selected.ports ? nav.port : null;
  const end = ends.find((e) => e.link && at(e.link, selected.id, port));
  const link = end?.link;
  const room = end && roomFinder(p)(end.deviceId);
  const cable = end && cables.byKey.get(cableKey(end.deviceId, end.kind, end.port));
  const panels = devices.filter((d) => d.rackId === selected.rackId && d.kind === 'patchPanel');
  const switches = devices.filter((d) => d.rackId === selected.rackId && d.kind === 'switch');
  const panel = !isActive(selected)
    ? selected
    : selected.kind === 'switch'
      ? (panels.find((d) => d.id === link?.rackDeviceId) ?? panels[0])
      : undefined;
  const active = isActive(selected)
    ? selected
    : panel?.kind === 'patchPanel'
      ? (switches.find((d) => d.id === target) ??
        switches.find((d) => d.id === link?.switchDeviceId) ??
        switches[0])
      : undefined;
  const editable = (l: PortLink) =>
    !p.devices[l.deviceId]?.locked &&
    !p.rackDevices[l.rackDeviceId]?.locked &&
    !(l.switchDeviceId && p.rackDevices[l.switchDeviceId]?.locked);
  const source = drag ? p.portLinks[drag] : pending && link?.id === pending ? link : undefined;
  const block = (l: PortLink, d: RackDevice, i: number) => {
    if (
      !editable(l) ||
      d.locked ||
      d.kind !== 'switch' ||
      p.rackDevices[l.rackDeviceId]?.rackId !== d.rackId
    )
      return t('network.map.unavailable');
    const device = p.devices[l.deviceId];
    const b = switchPortBlock(p, d, i, device ? (byCode.get(device.catalogCode) ?? null) : null);
    if (!b) return '';
    return b.code === 'device' || b.code === 'rackDevice'
      ? t('network.map.used')
      : t('rack.block.' + b.code);
  };
  const pick = (id: Id, i: number | null) => {
    setTarget(null);
    setPending(null);
    setDrag(null);
    openRackPorts(id, i);
  };
  const patch = (l: PortLink, d: RackDevice | null, i: number | null) => {
    if (!editable(l) || (d && (i === null || block(l, d, i)))) return;
    dispatch(
      linkPort({
        deviceId: l.deviceId,
        port: l.port,
        kind: l.kind,
        rackDeviceId: l.rackDeviceId,
        rackPort: l.rackPort,
        switchDeviceId: d?.id ?? null,
        switchPort: i,
      }),
    );
    pick(d?.id ?? l.rackDeviceId, i ?? l.rackPort);
  };
  const grid = (d: RackDevice) => {
    const used = linkedPorts(p, d.id);
    const sw = d.kind === 'switch';
    return (
      <div className="port-bank" key={d.id} data-below={(!!panel && sw) || undefined}>
        <div className="port-bank-name">
          <strong>{d.label}</strong> · {d.modelCode ?? t('rack.kind.' + d.kind)} ·{' '}
          {t('rack.freePorts', { free: d.ports - used.size, total: d.ports })}
          {sw && switches.length > 1 && panel === selected && (
            <select
              aria-label={t('network.map.active')}
              value={d.id}
              onChange={(e) => setTarget(e.target.value as Id)}
            >
              {switches.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="port-grid">
          {Array.from({ length: d.ports }, (_, i) => {
            const here = ends.find((e) => e.link && at(e.link, d.id, i));
            const l = here?.link;
            const info = isActive(d) ? switchPortAt(d, i) : null;
            const blocked = source && sw ? block(source, d, i) : '';
            const on = selected === d && i === port;
            const canDrag = !!(l && d.kind === 'patchPanel' && editable(l) && active);
            const state = here
              ? caption(here)
              : used.has(i)
                ? t('network.map.used')
                : t('network.map.free');
            const desc = [
              label(d, i),
              state,
              info && portConnector(info),
              info?.speedMbps && speedText(info.speedMbps),
              info?.poe && 'PoE',
              blocked,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <button
                key={i}
                data-testid={'map-' + d.kind + '-' + (i + 1)}
                data-used={used.has(i) || undefined}
                data-path={(l && l === link) || undefined}
                aria-pressed={on}
                aria-label={desc}
                title={desc}
                disabled={!!blocked}
                data-available={(source && sw && !blocked) || undefined}
                draggable={canDrag}
                onDragStart={(e) => {
                  if (canDrag && l) {
                    e.dataTransfer.setData('application/x-stavonaut-port', l.id);
                    setDrag(l.id);
                  }
                }}
                onDragEnd={() => setDrag(null)}
                onDragOver={(e) => {
                  if (drag && sw && !blocked) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (
                    drag &&
                    source &&
                    sw &&
                    e.dataTransfer.getData('application/x-stavonaut-port') === source.id
                  )
                    patch(source, d, i);
                  setDrag(null);
                }}
                onClick={() => (source && sw ? patch(source, d, i) : pick(d.id, i))}
              >
                <b>{i + 1}</b>
                <small>
                  {info?.sfp ? portConnector(info) : info?.poe ? 'PoE' : used.has(i) ? '●' : '–'}
                </small>
              </button>
            );
          })}
        </div>
      </div>
    );
  };
  const free = ends.filter(
    (e) =>
      !e.link &&
      e.kind === (selected.kind === 'tvSplitter' ? 'coax' : 'data') &&
      !p.devices[e.deviceId]?.locked,
  );
  const peer =
    port !== null && isActive(selected) ? switchPortBlock(p, selected, port, null) : null;
  return (
    <>
      <section className="knx-line port-map">
        <div className="port-tools">
          <select
            aria-label={t('network.overview.ports')}
            value={selected.id}
            data-testid="map-device"
            onChange={(e) => pick(e.target.value as Id, null)}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {name(d)} · {d.modelCode ?? t('rack.kind.' + d.kind)}
              </option>
            ))}
          </select>
          <Action small onClick={() => selectRack(selected.id)}>
            {t('network.tabs.rack')}
          </Action>
          {port !== null && (isActive(selected) || link) && (
            <Action
              small
              onClick={() =>
                document
                  .querySelector('.rack-view tr[data-port-on]')
                  ?.scrollIntoView({ block: 'center' })
              }
            >
              {t('network.map.details')}
            </Action>
          )}
        </div>
        <div className="patch-banks">
          {panel && grid(panel)}
          {active && grid(active)}
          {link && link.switchDeviceId && link.switchDeviceId === active?.id && (
            <PatchCord key={link.id + '/' + link.rackPort + '/' + link.switchPort} />
          )}
        </div>
        <div
          className="port-tools"
          aria-live="polite"
          data-testid="map-path"
          data-entity={end?.deviceId}
        >
          {end && link && (
            <>
              <button
                className="linklike"
                onClick={() => showDeviceInPlan(end.deviceId, end.deviceId)}
              >
                {room && p.rooms[room]?.name + ' · '}
                {caption(end)}
              </button>
              {cable && (
                <button
                  className="linklike"
                  onClick={() => goTo('circuits', end.deviceId + '#' + end.kind, { every: true })}
                >
                  {cable.lengthMm != null ? metres(cable.lengthMm) : t('cable.status.noRoute')}
                </button>
              )}
              → <b>{label(p.rackDevices[link.rackDeviceId]!, link.rackPort)}</b>
              {link.switchDeviceId && link.switchPort !== null && (
                <>
                  {' '}
                  → <b>{label(p.rackDevices[link.switchDeviceId]!, link.switchPort)}</b>
                </>
              )}
              {link.kind === 'data' && editable(link) && (
                <>
                  {source ? (
                    <Action small onClick={() => setPending(null)}>
                      {t('network.map.cancel')}
                    </Action>
                  ) : active ? (
                    <Action small data-testid="map-patch" onClick={() => pickSource(link)}>
                      {t(link.switchDeviceId ? 'network.map.patch' : 'network.map.connect')}
                    </Action>
                  ) : (
                    t('network.map.chooseSwitch')
                  )}
                  {link.switchDeviceId && !source && (
                    <Action small data-testid="map-unpatch" onClick={() => patch(link, null, null)}>
                      {t('network.map.unpatch')}
                    </Action>
                  )}
                </>
              )}
              {end.issues.map((x) => (
                <span key={x.code} className="warn">
                  {endpointText(t, x)}
                </span>
              ))}
            </>
          )}
          {!end && port !== null && (
            <>
              <b>{label(selected, port)}</b>
              {peer?.code === 'rackDevice' ? (
                <button className="linklike" onClick={() => pick(peer.rackDeviceId, peer.port)}>
                  {' '}
                  → {name(p.rackDevices[peer.rackDeviceId]!)} · {peer.port + 1}
                </button>
              ) : (
                t('network.map.free')
              )}
              {!isActive(selected) && !selected.locked && free.length > 0 && (
                <select
                  aria-label={t('network.map.device')}
                  data-testid="map-endpoint"
                  value=""
                  onChange={(e) => {
                    const item = free[Number(e.target.value)];
                    if (item)
                      dispatch(
                        linkPort({
                          deviceId: item.deviceId,
                          kind: item.kind,
                          port: item.port,
                          rackDeviceId: selected.id,
                          rackPort: port,
                        }),
                      );
                  }}
                >
                  <option disabled value="">
                    {t('network.map.device')}
                  </option>
                  {free.map((e, i) => (
                    <option key={i} value={i}>
                      {caption(e)}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
        </div>
        <p className="hint">
          {source
            ? t('network.map.choose', {
                from: label(p.rackDevices[source.rackDeviceId]!, source.rackPort),
              })
            : t('network.map.select')}
        </p>
      </section>
      {isActive(selected) ? (
        <>
          <BulkPorts key={selected.id + ':' + selected.ports} device={selected} />
          <SwitchPorts id={selected.id} />
        </>
      ) : (
        <PortTable rackDeviceId={selected.id} />
      )}
    </>
  );
  function pickSource(l: PortLink) {
    selectRack(l.rackDeviceId, l.rackPort);
    setPending(l.id);
  }
}

// Propojka se při změně šířky přizpůsobí zalomení řad. Vede mezerou mezi porty.
function PatchCord() {
  const ref = useRef<SVGSVGElement>(null);
  const [line, setLine] = useState('');
  useLayoutEffect(() => {
    const svg = ref.current!;
    const banks = svg.parentElement!;
    const layout = () => {
      const [first, second] = banks.querySelectorAll<HTMLElement>('button[data-path]');
      if (!first || !second) {
        setLine('');
        return;
      }
      const box = svg.getBoundingClientRect();
      const a = first.getBoundingClientRect(),
        b = second.getBoundingClientRect();
      const y = second.parentElement!.getBoundingClientRect().top - box.top - 5;
      const ax = a.right - box.left + 2,
        ay = a.bottom - box.top - 8;
      const bx = b.right - box.left + 2,
        by = b.top - box.top + 8;
      setLine(
        'M ' + (ax - 6) + ' ' + ay + ' H ' + ax + ' V ' + y + ' H ' + bx + ' V ' + by + ' h -6',
      );
    };
    layout();
    const resize = new ResizeObserver(layout);
    resize.observe(banks);
    return () => resize.disconnect();
  }, []);
  return (
    <svg className="patch-cord" ref={ref} aria-hidden="true">
      <path
        d={line}
        fill="none"
        stroke="var(--ui-accent-strong)"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BulkPorts({ device: d }: { device: RackDevice }) {
  const { t } = useTranslation();
  const batch = useProjectStore((s) => s.batch);
  const [from, setFrom] = useState(1),
    [to, setTo] = useState(d.ports);
  const [speed, setSpeed] = useState(''),
    [poe, setPoe] = useState('');
  const ports = Array.from({ length: d.ports }, (_, i) => i + 1);
  const options = ports.map((i) => <option key={i}>{i}</option>);
  const commands = ports.flatMap((port) => {
    if (port < from || port > to || d.locked) return [];
    const current = switchPortAt(d, port - 1);
    const power = poe !== '' && !current.sfp && current.poe !== (poe === 'on');
    const rate = speed !== '' && current.speedMbps !== Number(speed);
    return power || rate
      ? [
          updateRackDevice({
            id: d.id,
            switchPort: {
              port,
              ...(power && { poe: poe === 'on' }),
              ...(rate && { speedMbps: Number(speed) }),
            },
          }),
        ]
      : [];
  });
  return (
    <details className="knx-line net-options">
      <summary data-testid="map-bulk">{t('network.map.bulk')}</summary>
      <div className="port-tools">
        <label>
          {t('network.map.from')}{' '}
          <select
            value={from}
            onChange={(e) => {
              const n = Number(e.target.value);
              setFrom(n);
              setTo(Math.max(n, to));
            }}
          >
            {options}
          </select>
        </label>
        <label>
          {t('network.map.to')}{' '}
          <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
            {options.slice(from - 1)}
          </select>
        </label>
        <label>
          {t('rack.speed')}{' '}
          <select value={speed} onChange={(e) => setSpeed(e.target.value)}>
            <option value="">{t('network.map.keep')}</option>
            {SPEEDS.map((n) => (
              <option key={n} value={n}>
                {speedText(n)}
              </option>
            ))}
          </select>
        </label>
        <label>
          PoE{' '}
          <select data-testid="map-power" value={poe} onChange={(e) => setPoe(e.target.value)}>
            <option value="">{t('network.map.keep')}</option>
            <option value="on">{t('network.map.on')}</option>
            <option value="off">{t('network.map.off')}</option>
          </select>
        </label>
        <button
          disabled={!commands.length}
          data-testid="map-apply"
          onClick={() => batch(commands, t('network.map.bulk'))}
        >
          {t('network.map.apply')} ({commands.length})
        </button>
      </div>
      <p className="hint">{t('network.map.skip')}</p>
    </details>
  );
}
