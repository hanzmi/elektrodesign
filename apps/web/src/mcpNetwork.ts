import { createUlidGenerator, type Id, type Project } from '@ed/core';
import {
  cableTable,
  rackQuantities,
  summarizeCables,
  type ItemOf,
  type RoutingOptions,
} from '@ed/electrical';
import { roomFinder } from '@ed/geometry';
import {
  hasPoe,
  ipPlan,
  isActive,
  lvPorts,
  needsPoe,
  networkDiagram,
  poeReport,
  portConnector,
  portIssues,
  proposeCabling,
  rackCheck,
  rackLinkAt,
  switchPortAt,
} from '@ed/lowvoltage';
import type { Proposal } from './mcpData';
import { cableIssues } from '@ed/electrical';

type Page = { offset: number; limit: number };
export function page<T>(rows: T[], { offset, limit }: Page) {
  return { total: rows.length, offset, items: rows.slice(offset, offset + limit) };
}
export function racks(p: Project, args: Page & { rackId?: string | undefined }) {
  const rows = Object.values(p.racks)
    .filter((r) => !args.rackId || r.id === args.rackId)
    .map((r) => {
      const devices = Object.values(p.rackDevices)
        .filter((d) => d.rackId === r.id)
        .sort((a, b) => a.positionU - b.positionU);
      const used = devices.reduce((sum, d) => sum + d.heightU, 0);
      return { ...r, freeU: r.heightU - used, devices };
    });
  return { ...page(rows, args), settings: p.lowVoltage };
}
export function ports(
  p: Project,
  args: Page & {
    rackId?: string | undefined;
    rackDeviceId?: string | undefined;
    freeOnly?: boolean | undefined;
  },
) {
  const used = new Map<string, Project['portLinks'][Id]>();
  for (const link of Object.values(p.portLinks)) {
    used.set(link.rackDeviceId + ':' + link.rackPort, link);
    if (link.switchDeviceId) used.set(link.switchDeviceId + ':' + link.switchPort, link);
  }
  const rows = [];
  let total = 0;
  for (const d of Object.values(p.rackDevices)) {
    if (
      (args.rackId && d.rackId !== args.rackId) ||
      (args.rackDeviceId && d.id !== args.rackDeviceId)
    )
      continue;
    for (let i = 0; i < d.ports; i++) {
      const link = used.get(d.id + ':' + i);
      const rackLink = rackLinkAt(p, d.id, i);
      if (args.freeOnly && (link || rackLink)) continue;
      const info = isActive(d) ? switchPortAt(d, i) : null;
      if (total++ < args.offset || rows.length >= args.limit) continue;
      rows.push({
        rackId: d.rackId,
        rackDeviceId: d.id,
        label: d.label,
        kind: d.kind,
        ...(info ? { ...info, connector: portConnector(info) } : { port: i + 1 }),
        free: !link && !rackLink,
        rackLinkId: rackLink?.id ?? null,
        linkId: link?.id ?? null,
        deviceId: link?.deviceId ?? null,
        devicePort: link ? link.port + 1 : null,
        locked: d.locked || !!link?.locked || !!rackLink?.locked,
      });
    }
  }
  return { total, offset: args.offset, items: rows };
}
export function plan(p: Project, _itemOf: ItemOf, args: Page & { vlanId?: string | undefined }) {
  if (args.vlanId && !Object.hasOwn(p.vlans, args.vlanId))
    throw Error('Neznámá VLAN ' + args.vlanId);
  const { vlans, addresses } = ipPlan(p);
  return {
    vlans: vlans.filter((v) => !args.vlanId || v.id === args.vlanId),
    ...page(
      addresses.filter((a) => !args.vlanId || a.vlanId === args.vlanId),
      args,
    ),
  };
}
export function poe(p: Project, itemOf: ItemOf) {
  const reports = poeReport(p, itemOf);
  return Object.values(p.rackDevices)
    .filter((d) => d.kind === 'switch')
    .map((d) => {
      const row = reports.find((r) => r.switchId === d.id) ?? {
        switchId: d.id,
        label: d.label,
        demandW: 0,
        budgetW: hasPoe(d) ? d.poeBudgetW : 0,
        devices: 0,
        over: false,
      };
      return {
        ...row,
        rackId: d.rackId,
        poe: hasPoe(d),
        remainingW: row.budgetW === null || row.demandW === null ? null : row.budgetW - row.demandW,
      };
    });
}
export function network(
  p: Project,
  opts: RoutingOptions,
  args: Page & {
    deviceId?: string | undefined;
    rackId?: string | undefined;
    roomId?: string | undefined;
    unconnectedOnly?: boolean | undefined;
  },
  mode: 'list' | 'validate' | 'bom',
) {
  const find = roomFinder(p),
    links = Object.values(p.portLinks);
  const cables = cableTable(p, opts).rows.filter((c) => c.kind === 'data' || c.kind === 'coax');
  const key = (x: { deviceId: string; kind: string; port: number }) =>
    [x.deviceId, x.kind, x.port].join(':');
  const byLink = new Map(links.map((l) => [key(l), l])),
    byCable = new Map(cables.map((c) => [key(c), c]));
  const rows = [],
    issues = [];
  const counts = new Map<string, number>();
  let outletPorts = 0;
  let dataPorts = 0,
    coaxPorts = 0;
  for (const d of Object.values(p.devices)) {
    const item = opts.itemOf(d.catalogCode),
      n = lvPorts(item);
    if (!n.data && !n.coax) continue;
    const roomId = find(d.id);
    if ((args.deviceId && d.id !== args.deviceId) || (args.roomId && roomId !== args.roomId))
      continue;
    counts.set(d.catalogCode, (counts.get(d.catalogCode) ?? 0) + 1);
    if (item?.category === 'dataOutlet') outletPorts += n.data;
    dataPorts += n.data;
    coaxPorts += n.coax;
    for (const kind of ['data', 'coax'] as const)
      for (let i = 0; i < n[kind]; i++) {
        const ref = { deviceId: d.id, kind, port: i + 1 },
          k = key({ ...ref, port: i });
        const l = byLink.get(k),
          c = byCable.get(k),
          panel = l && p.rackDevices[l.rackDeviceId],
          rack = panel && p.racks[panel.rackId],
          sw = l?.switchDeviceId ? p.rackDevices[l.switchDeviceId] : null;
        if (args.rackId && rack?.id !== args.rackId) continue;
        if (args.unconnectedOnly && panel && (kind === 'coax' || sw)) continue;
        const switchSettings = sw && l?.switchPort != null ? switchPortAt(sw, l.switchPort) : null;
        const poeRequired = kind === 'data' && needsPoe(item);
        const source = {
          ...ref,
          label: d.label,
          name: item?.name,
          roomId,
          room: roomId ? p.rooms[roomId]?.name : null,
        };
        const warn = (code: string) => issues.push({ ...source, code });
        if (!panel) warn('missingRackLink');
        else if (kind === 'data' && !sw) warn('missingSwitchLink');
        else if (switchSettings?.sfp) warn('sfpCopperConflict');
        else if (poeRequired && !switchSettings?.poe) warn('missingPoE');
        if (switchSettings)
          for (const issue of portIssues(item, switchSettings))
            issues.push({
              ...source,
              ...issue,
              switchDeviceId: sw!.id,
              switchPort: switchSettings.port,
            });
        if (l && !c) warn('missingCable');
        if (c)
          for (const issue of cableIssues(c))
            if (issue.severity !== 'info') issues.push({ ...source, ...issue, cableId: c.id });
        rows.push({
          ...source,
          floorId: d.floorId,
          poeRequired,
          switchSettings,
          linkId: l?.id ?? null,
          locked: d.locked || !!l?.locked,
          rackId: rack?.id ?? null,
          rack: rack?.label ?? null,
          rackDeviceId: panel?.id ?? null,
          panel: panel?.label ?? null,
          rackPort: l ? l.rackPort + 1 : null,
          switchDeviceId: sw?.id ?? null,
          switch: sw?.label ?? null,
          switchPort: l?.switchPort != null ? l.switchPort + 1 : null,
          cable: c
            ? {
                id: c.id,
                type: c.cableType,
                lengthMm: c.lengthMm,
                status: c.status,
                routes: c.routes,
                findings: c.findings,
              }
            : null,
        });
      }
  }
  if (mode === 'list') return page(rows, args);
  if (mode === 'bom') {
    const network = rackQuantities(p);
    return {
      dataPorts,
      coaxPorts,
      linkedPorts: links.length,
      terminations: {
        outletRJ45: outletPorts,
        patchPanelRJ45: links.filter((l) => l.kind === 'data').length,
        otherDataEnds: dataPorts - outletPorts,
        coaxEnds: 2 * links.filter((l) => l.kind === 'coax').length,
      },
      note: 'Počty zakončení, nikoli kusy samostatných keystonů. Integrované konektory ani délky patchcordů nejsou v modelu rozlišené.',
      patchCords: network.patchCords.length,
      rackLinks: network.links.map(({ medium, speedMbps, lengthM, modules }) => ({
        medium,
        speedMbps,
        lengthM,
        modules: modules.map((m) => m.connector),
      })),
      cables: summarizeCables(cables).totals,
      devices: Array.from(counts, ([code, count]) => ({
        code,
        name: opts.itemOf(code)?.name,
        count,
      })),
      racks: Object.keys(p.racks).length,
      rackDevices: network.devices.map(({ rackId, kind, label, ports, modelCode }) => ({
        modelCode: modelCode ?? null,
        rackId,
        kind,
        label,
        ports,
      })),
    };
  }
  const occupied = new Map<string, Id>();
  for (const l of links) {
    const d = p.devices[l.deviceId];
    if (!d || lvPorts(opts.itemOf(d.catalogCode))[l.kind] <= l.port)
      issues.push({
        code: 'invalidDevicePort',
        linkId: l.id,
        deviceId: l.deviceId,
        port: l.port + 1,
      });
    for (const [id, index] of [
      [l.rackDeviceId, l.rackPort],
      [l.switchDeviceId, l.switchPort],
    ] as const) {
      if (!id) continue;
      const rd = p.rackDevices[id],
        key = id + ':' + index;
      if (!rd || index === null || index >= rd.ports)
        issues.push({ code: 'invalidRackPort', linkId: l.id, rackDeviceId: id });
      else if (occupied.has(key))
        issues.push({
          code: 'portConflict',
          linkId: l.id,
          otherLinkId: occupied.get(key),
          rackDeviceId: id,
          port: index + 1,
        });
      occupied.set(key, l.id);
    }
  }
  for (const id of Object.keys(p.racks) as Id[]) {
    const { depth, heat, ups, label } = rackCheck(p, id, opts.itemOf);
    for (const [code, x] of [
      ['rackDepth', depth],
      ['rackHeat', heat],
      ['upsOverload', ups],
    ] as const)
      if (x?.status === 'over') issues.push({ ...x, code, rackId: id, rack: label });
  }
  const { vlans, addresses } = ipPlan(p);
  for (const { id, vid, issues: found } of vlans)
    for (const code of found) issues.push({ code: 'vlan.' + code, vlanId: id, vid });
  for (const { id, ip, vid, deviceId, rackDeviceId, issues: found } of addresses)
    for (const code of found)
      issues.push({ code: 'address.' + code, addressId: id, ip, vid, deviceId, rackDeviceId });
  const diagram = networkDiagram(p, opts.itemOf);
  for (const l of diagram.links)
    for (const code of l.issues) issues.push({ code, rackLinkId: l.id, a: l.a, b: l.b });
  for (const n of diagram.nodes)
    if (!n.connected) issues.push({ code: 'networkSplit', rackDeviceId: n.id, label: n.label });
  for (const r of poe(p, opts.itemOf))
    if (r.devices && r.over !== false)
      issues.push({ ...r, code: r.over ? 'poeOverBudget' : 'poeUnknown' });
  const summary: Record<string, number> = {};
  for (const issue of issues) summary[issue.code] = (summary[issue.code] ?? 0) + 1;
  return { ...page(issues, args), summary };
}
export const topology = networkDiagram;

type RackLinkArgs = {
  id?: string | undefined;
  a: { rackDeviceId: string; port: number };
  b: { rackDeviceId: string; port: number };
};
/** Porty zvenku od 1, v modelu od 0. */
export function rackLink(_p: Project, _itemOf: ItemOf, args: RackLinkArgs) {
  const end = (e: RackLinkArgs['a']) => ({ ...e, port: e.port - 1 });
  return {
    operations: [
      {
        action: 'update',
        entity: 'command',
        data: {
          type: 'rackLink.set',
          payload: { ...args, a: end(args.a), b: end(args.b) },
        },
      },
    ],
  };
}

export function cabling(p: Project, itemOf: ItemOf): Proposal {
  const plan = proposeCabling(p, { itemOf, ids: createUlidGenerator() });
  const messages = {
    noRack: 'Chybí rack.',
    noRackForFloor: 'Chybí rack pro podlaží.',
    rackFull: 'V racku není dost místa.',
    dataCableTypeMissing: 'Chybí typ datového kabelu.',
    coaxCableTypeMissing: 'Chybí typ koaxiálního kabelu.',
  };
  const lines = plan.warnings.map(
    (w) => messages[w.code] + ' · ' + w.code + ' ' + JSON.stringify(w.params),
  );
  if (!plan.commands.length) throw Error(lines.join(', ') || 'Zapojení nevyžaduje změny.');
  for (const c of plan.changes) {
    if (c.kind === 'addRackDevice') {
      const rd = plan.preview.rackDevices[c.id]!;
      lines.push(
        'Přidat ' +
          plan.preview.racks[c.rackId]?.label +
          '/' +
          rd.label +
          ' · U' +
          rd.positionU +
          ' · portů ' +
          c.ports +
          (c.poe ? ' · PoE' : ''),
      );
    } else if (c.kind === 'switchPoe') lines.push('Aktivovat PoE · ' + c.label);
    else if (c.kind === 'unlink') lines.push('Odpojit ' + c.deviceId + ' · ' + (c.port + 1));
    else lines.push(portCaption(plan.preview, c));
  }
  return {
    project: p,
    proposalId: crypto.randomUUID(),
    commands: plan.commands,
    lines,
    automation: true,
  };
}
export function portLink(
  p: Project,
  itemOf: ItemOf,
  a: {
    deviceId: string;
    kind: 'data' | 'coax';
    port: number;
    rackDeviceId: string;
    rackPort: number;
    switchDeviceId?: string | undefined;
    switchPort?: number | undefined;
  },
) {
  const d = p.devices[a.deviceId as Id];
  if (!d || lvPorts(itemOf(d.catalogCode))[a.kind] < a.port)
    throw Error('Prvek ' + a.deviceId + ' nemá port ' + a.kind + ' ' + a.port);
  if (
    !!a.switchDeviceId !== (a.switchPort !== undefined) ||
    (a.switchDeviceId && a.kind === 'coax')
  )
    throw Error('Switch a jeho port zadej společně a pouze pro data.');
  return {
    operations: [
      {
        action: 'update',
        entity: 'command',
        data: {
          type: 'portLink.set',
          payload: {
            ...a,
            port: a.port - 1,
            rackPort: a.rackPort - 1,
            switchPort: a.switchPort ? a.switchPort - 1 : null,
            switchDeviceId: a.switchDeviceId ?? null,
            origin: 'manual',
          },
        },
      },
    ],
  };
}

export function portCaption(
  p: Project,
  c: {
    deviceId: Id;
    port: number;
    rackDeviceId: Id;
    rackPort: number;
    switchDeviceId: Id | null;
    switchPort: number | null;
  },
) {
  const panel = p.rackDevices[c.rackDeviceId]!;
  const rack = p.racks[panel.rackId]!;
  return (
    (p.devices[c.deviceId]?.label || c.deviceId) +
    ' · ' +
    (c.port + 1) +
    ' → ' +
    rack.label +
    '/' +
    panel.label +
    ' · ' +
    (c.rackPort + 1) +
    (c.switchDeviceId && c.switchPort !== null
      ? ' → ' + p.rackDevices[c.switchDeviceId]?.label + ' · ' + (c.switchPort + 1)
      : '')
  );
}
