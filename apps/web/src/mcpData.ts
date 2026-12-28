import { findingText, cableIssues, remedy } from './findingText';
import type { BomTrade } from '@ed/electrical';
import type { Comparison } from './mcpCompare';
import { withRooms } from './mcpRouting';
import { z } from 'zod';
import {
  execute,
  createUlidGenerator,
  bridgeLead,
  connectionOfDevice,
  type Id,
  type Project,
  type Command,
} from '@ed/core';
import { resolveDevice, updateAssembly, updateDevice } from '@ed/geometry';
import {
  roomFinder,
  traceToPanel,
  terminalLabel,
  channelBreaker,
  routingHeight,
  circuitLabels,
  circuitAt,
  connectDevice,
  connectToPanelDeviceRule,
  updatePanelDevice,
  setCableType,
  cableOf,
  circuitTable,
  cableTable,
  collectFindings,
  isPowered,
  type RoutingOptions,
} from '@ed/electrical';

const change = z.strictObject({
  id: z.string(),
  heightMm: z.int().nonnegative().optional(),
  label: z.string().trim().max(120).optional(),
  cableEntry: z.enum(['floorConduit', 'ceilingConduit']).optional(),
});
export type Proposal = {
  automation?: boolean;
  perform?: () => void | Promise<void>;
  generated?: Id[];
  undoOf?: string;
  impact?: unknown;
  /** Nálezy, délky a náklady před návrhem a po něm. */
  comparison?: Comparison;
  trades?: BomTrade[];
  proposalId: string;
  project: Project;
  commands: Command[];
  lines: string[];
  /** Položky, které jde před potvrzením jednotlivě vyřadit, a příkazy zbylých. */
  items?: { key: string; text: string }[];
  select?: (excluded: ReadonlySet<string>) => { commands: Command[]; count: number };
};
export function proposal(project: Project, args: unknown): Proposal {
  const { changes } = z.strictObject({ changes: z.array(z.unknown()).min(1).max(50) }).parse(args);
  const lines: string[] = [],
    commands: Command[] = [],
    errors: string[] = [];
  const seen = new Set<string>();
  const frames = new Map<
    Id,
    { heightMm?: number; cableEntry?: 'floorConduit' | 'ceilingConduit' }
  >();
  const entry = (v?: string | null) =>
    v === 'floorConduit' ? 'podlahou' : v === 'ceilingConduit' ? 'stropem' : 'automaticky';
  for (const [i, row] of changes.entries()) {
    const parsed = change.safeParse(row);
    if (!parsed.success) {
      errors.push(
        String((row as { id?: unknown })?.id ?? '#' + (i + 1)) +
          ': ' +
          parsed.error.issues.map((x) => x.path.join('.') + ' ' + x.message).join(', '),
      );
      continue;
    }
    const { id, heightMm, label, cableEntry } = parsed.data;
    const d = project.devices[id as Id];
    if (!Object.hasOwn(project.devices, id) || !d) {
      errors.push(id + ': prvek nenalezen');
      continue;
    }
    if (d.locked) {
      errors.push(id + ': zamčený prvek');
      continue;
    }
    if (seen.has(id)) {
      errors.push(id + ': duplicitní zadání');
      continue;
    }
    seen.add(id);
    if (heightMm === undefined && label === undefined && !cableEntry) {
      errors.push(id + ': chybí změna');
      continue;
    }
    const frame =
      d.placement.kind === 'assembly' ? project.assemblies[d.placement.assemblyId] : null;
    if (d.placement.kind === 'assembly' && !frame) {
      errors.push(id + ': chybí rámeček');
      continue;
    }
    if (frame && (heightMm !== undefined || cableEntry)) {
      const blocked = frame.members.filter(
        (m) => !project.devices[m] || project.devices[m]!.locked,
      );
      if (frame.locked || blocked.length) {
        errors.push(
          id +
            ': rámeček ' +
            frame.id +
            (frame.locked
              ? ' je zamčený'
              : ' má zamčené nebo chybějící členy ' + blocked.join(', ')),
        );
        continue;
      }
      const f = frames.get(frame.id) ?? {};
      if (
        (heightMm !== undefined && f.heightMm !== undefined && heightMm !== f.heightMm) ||
        (cableEntry && f.cableEntry && cableEntry !== f.cableEntry)
      ) {
        errors.push(
          id +
            ': rozdílná výška nebo přívod v rámečku ' +
            frame.id +
            ' se členy ' +
            frame.members.join(', '),
        );
        continue;
      }
      if (heightMm !== undefined) f.heightMm = heightMm;
      if (cableEntry) f.cableEntry = cableEntry;
      frames.set(frame.id, f);
    }
    const parts: string[] = [];
    if (!frame && heightMm !== undefined)
      parts.push('výška ' + (d.heightMm ?? 'výchozí') + ' → ' + heightMm + ' mm');
    if (!frame && cableEntry)
      parts.push('přívod ' + entry(d.cableEntry) + ' → ' + entry(cableEntry));
    if (label !== undefined)
      parts.push('označení ' + JSON.stringify(d.label) + ' → ' + JSON.stringify(label));
    if (parts.length) {
      lines.push(
        [project.floors[d.floorId]?.name, d.catalogCode, d.label, id, parts.join(', ')].join(' · '),
      );
      commands.push(
        updateDevice({
          id: d.id,
          ...(!frame && heightMm !== undefined ? { heightMm } : {}),
          ...(!frame && cableEntry ? { cableEntry } : {}),
          ...(label !== undefined ? { label } : {}),
        }),
      );
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  for (const [id, f] of frames) {
    const a = project.assemblies[id]!;
    const parts: string[] = [];
    if (f.heightMm !== undefined) {
      commands.push(updateAssembly({ id, heightMm: f.heightMm }));
      parts.push('výška středu ' + (a.heightMm ?? 'výchozí') + ' → ' + f.heightMm + ' mm');
    }
    if (f.cableEntry) {
      for (const m of a.placement.kind === 'wall' ? [a.members[0]!] : a.members)
        commands.push(updateDevice({ id: m, cableEntry: f.cableEntry }));
      parts.push(
        'přívod ' +
          [...new Set(a.members.map((m) => entry(project.devices[m]?.cableEntry)))].join('/') +
          ' → ' +
          entry(f.cableEntry),
      );
    }
    lines.push(
      'Celý rámeček ' +
        id +
        ' · ' +
        parts.join(', ') +
        ' · ' +
        a.members
          .map((m) => (project.devices[m]?.label || project.devices[m]?.catalogCode) + ' ' + m)
          .join(', '),
    );
  }
  return { project, commands, lines, proposalId: crypto.randomUUID() };
}

export function detail(
  p: Project,
  name: string,
  args: unknown,
  opts: RoutingOptions,
  full = false,
) {
  const identify = (id: Id) => {
    const d = p.devices[id],
      t = d ? traceToPanel(p, id).terminal : null;
    return {
      name: d ? (opts.itemOf(d.catalogCode)?.name ?? d.catalogCode) : null,
      circuit: t ? terminalLabel(p, t) : null,
    };
  };
  const page = z.int().nonnegative().default(0);
  if (name === 'list_devices') {
    const { search, offset, floorId, roomId } = z
      .strictObject({
        search: z.string().default(''),
        offset: page,
        floorId: z.string().optional(),
        roomId: z.string().optional(),
      })
      .parse(args);
    const find = roomFinder(p);
    const devices = Object.values(p.devices)
      .filter((d) => !floorId || d.floorId === floorId)
      .map((d) => {
        const { id, floorId, label, catalogCode, locked, placement, cableEntry } = d;
        const key = find(id),
          room = key ? p.rooms[key] : null;
        const height = routingHeight(p, d, resolveDevice(p, d)?.heightMm ?? null, opts);
        const frame = placement.kind === 'assembly' ? p.assemblies[placement.assemblyId] : null;
        return {
          id,
          floorId,
          label,
          catalogCode,
          ...identify(id),
          ...height,
          heightMm: height.heightUnknown ? null : height.heightMm,
          cableEntry,
          locked,
          placement,
          connectionId: connectionOfDevice(p, id)?.id ?? null,
          connection: connectionOfDevice(p, id)?.to ?? null,
          room: room ? { id: room.id, name: room.name, number: room.number } : null,
          assembly: frame
            ? {
                id: frame.id,
                heightMm: frame.heightMm,
                orientation: frame.orientation,
                members: frame.members,
                locked: frame.locked,
              }
            : null,
        };
      })
      .filter(
        (d) =>
          (!roomId || d.room?.id === roomId) &&
          [d.id, d.name, d.circuit, d.label, d.catalogCode, d.room?.name, d.room?.number]
            .join(' ')
            .toLowerCase()
            .includes(search.toLowerCase()),
      );
    return { total: devices.length, offset, devices: devices.slice(offset, offset + 50) };
  }
  const {
    offset,
    circuit,
    panelId,
    deviceId,
    cableId,
    severity,
    code: filterCode,
  } = z
    .strictObject({
      offset: page,
      circuit: z.string().optional(),
      panelId: z.string().optional(),
      deviceId: z.string().optional(),
      cableId: z.string().optional(),
      severity: z.enum(['error', 'warning', 'info']).optional(),
      code: z.string().optional(),
    })
    .parse(args);
  if (name === 'list_routes') {
    const routes = Object.values(p.routes);
    return {
      total: routes.length,
      offset,
      routes: routes.slice(offset, offset + 50).map(({ id, label, discipline, diameterMm }) => ({
        id,
        label,
        discipline,
        diameterMm,
        edges: Object.values(p.routeEdges)
          .filter((e) => e.routeId === id)
          .map(({ id, laying, a, b }) => ({
            id,
            laying,
            a,
            b,
            floorId: p.routeNodes[a]?.floorId,
            toFloorId: p.routeNodes[b]?.floorId,
          })),
      })),
    };
  }
  const cables = cableTable(p, opts);
  if (name === 'list_cables') {
    const rows = cables.rows.filter(
      (c) =>
        (!cableId || cableId === c.id) &&
        (!deviceId || deviceId === c.deviceId) &&
        (!circuit || circuit === c.circuit),
    );
    return {
      offset,
      total: rows.length,
      cables: rows.slice(offset, offset + 10).map(withRooms(p)),
      ...(!deviceId && !circuit && !cableId ? { projectTotals: cables.totals } : {}),
    };
  }
  const circuits = Object.values(p.panels).flatMap((panel) =>
    circuitTable(p, panel.id, {
      itemOf: opts.itemOf,
      voltageV: opts.profile.defaults.voltageV,
      cables: cables.rows,
    }).map((row) => {
      const pd = p.panelDevices[row.panelDeviceId]!;
      const rating = pd.kind === 'breaker' || pd.kind === 'rcbo' ? pd.ratedCurrentA : null;
      return {
        ...row,
        circuitId: circuitAt(p, row.panelDeviceId, row.channel)?.id ?? null,
        devices: row.deviceIds.map((id) => ({ id, ...identify(id) })),
        supplyBreakerId:
          pd.kind === 'knxActuator' ? (channelBreaker(p, pd, row.channel)?.id ?? null) : null,
        panelId: panel.id,
        panel: panel.label,
        ratedCurrentA: rating,
        overloaded: rating && row.ibA !== null ? row.ibA > rating : null,
      };
    }),
  );
  if (name === 'list_circuits') {
    const rows = circuits.filter(
      (r) =>
        (!panelId || r.panelId === panelId) &&
        (!deviceId || r.deviceIds.includes(deviceId as Id)) &&
        (!circuit || r.circuit === circuit),
    );
    return {
      total: rows.length,
      offset,
      circuits: rows.slice(offset, offset + 50),
      panels: Object.values(p.panels)
        .filter((x) => !panelId || panelId === x.id)
        .map((x) => ({
          id: x.id,
          label: x.label,
          fedFrom: x.fedFrom,
          feedDeviceId: x.feedDeviceId,
          deviceId: x.deviceId,
          devices: Object.values(p.panelDevices)
            .filter((d) => d.panelId === x.id)
            .map(
              ({ id, kind, label, characteristic, ratedCurrentA, residualMa, rcdId, locked }) => ({
                id,
                kind,
                label,
                characteristic,
                ratedCurrentA,
                residualMa,
                rcdId,
                locked,
              }),
            ),
        })),
    };
  }
  if (name !== 'validate_project') throw Error('Neznámý nástroj');
  const connected = new Set(circuits.flatMap((c) => c.deviceIds));
  const results: { severity: string; code: string; [key: string]: unknown }[] = [];
  for (const c of cables.rows) {
    if (cableId && c.id !== cableId) continue;
    for (const { code, severity } of cableIssues(c))
      results.push({
        code,
        cableId: c.id,
        deviceId: c.deviceId,
        kind: c.kind,
        port: c.port,
        circuit: c.circuit,
        status: c.status,
        severity,
      });
  }
  const report = () => {
    const filtered = results.filter(
      (f) => (!severity || severity === f.severity) && (!filterCode || filterCode === f.code),
    );
    const counts = (key: 'severity' | 'code') =>
      Object.fromEntries(
        [...new Set(filtered.map((f) => f[key]))].map((k) => [
          k,
          filtered.filter((f) => f[key] === k).length,
        ]),
      );
    return {
      offset,
      total: filtered.length,
      byCode: counts('code'),
      bySeverity: counts('severity'),
      findings: filtered.slice(offset, full ? undefined : offset + 50).map((f) => {
        const id = f['deviceId'] as Id | undefined;
        return {
          ...(id ? identify(id) : {}),
          ...f,
          recommendation: remedy(f.code) || undefined,
          description: findingText(
            f.code,
            { rule: f['ruleId'], ...((f['params'] ?? f) as Record<string, unknown>) },
            !!f['cableId'],
          ),
        };
      }),
    };
  };
  if (cableId) return { ...report(), matched: cables.rows.some((c) => c.id === cableId) };
  results.push(
    // přetížené obvody hlásí tabulka obvodů níže i s proudy
    ...collectFindings(p, { ...opts, cables: cables.rows })
      .filter((f) => f.code !== 'overloaded')
      .map((f) => ({
        ...f,
        ...(f.entity.kind === 'device'
          ? { deviceId: f.entity.id }
          : f.entity.kind === 'panelDevice'
            ? { panelDeviceId: f.entity.id }
            : {}),
      })),
  );
  for (const d of Object.values(p.devices)) {
    if (routingHeight(p, d, resolveDevice(p, d)?.heightMm ?? null, opts).heightUnknown)
      results.push({ code: 'missingHeight', deviceId: d.id, severity: 'warning' });
    if (isPowered(opts.itemOf(d.catalogCode)) && !connected.has(d.id))
      results.push({ code: 'missingCircuit', deviceId: d.id, severity: 'warning' });
  }
  for (const c of circuits)
    if (c.overloaded)
      results.push({
        code: 'overloaded',
        circuit: c.circuit,
        panelDeviceId: c.panelDeviceId,
        ibA: c.ibA,
        ratedCurrentA: c.ratedCurrentA,
        severity: 'error',
      });
  results.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
  return {
    ...report(),
    missingRatedCurrent: results
      .filter((f) => f.code === 'noRating')
      .map((f) => {
        const pd = p.panelDevices[f['panelDeviceId'] as Id]!;
        return p.panels[pd.panelId]!.label + '/' + pd.label;
      }),
    unknownLoad: circuits.filter((c) => c.powerMissing > 0).map((c) => c.circuit),
  };
}

const wiringRow = z.strictObject({
  id: z.string(),
  targetBreakerId: z.string().optional(),
  cableType: z.string().trim().min(1).max(100).optional(),
  ratedCurrentA: z.number().positive().optional(),
  characteristic: z.enum(['B', 'C', 'D']).optional(),
  rcdId: z.string().optional(),
  residualMa: z.number().positive().optional(),
});
export function wiringProposal(project: Project, args: unknown, opts: RoutingOptions): Proposal {
  const { changes } = z.strictObject({ changes: z.array(z.unknown()).min(1).max(50) }).parse(args);
  const lines: string[] = [],
    commands: Command[] = [];
  const ctx = { ids: createUlidGenerator(), actor: 'user' as const };
  let p = project;
  const seen = new Set<string>();
  const labels = (state: Project) =>
    circuitLabels(state, (id) => opts.itemOf(state.devices[id]!.catalogCode)?.category ?? null);
  const before = labels(p);
  const apply = (cmd: Command) => {
    p = execute(p, cmd, ctx).state;
    commands.push(cmd);
  };
  for (const [i, row] of changes.entries()) {
    const parsed = wiringRow.safeParse(row);
    if (!parsed.success)
      throw Error(
        String((row as { id?: unknown })?.id ?? '#' + (i + 1)) + ': ' + parsed.error.message,
      );
    const { id, targetBreakerId, cableType, ratedCurrentA, characteristic, rcdId, residualMa } =
      parsed.data;
    const deviceEdit = targetBreakerId !== undefined || cableType !== undefined;
    const protectionEdit = [ratedCurrentA, characteristic, rcdId, residualMa].some(
      (v) => v !== undefined,
    );
    try {
      if (deviceEdit === protectionEdit)
        throw Error('Zadej buď změnu připojení prvku, nebo parametry jištění.');
      const key = id as Id;
      if (deviceEdit) {
        if (!Object.hasOwn(p.devices, key)) throw Error('Prvek nenalezen.');
        const lead = bridgeLead(p, key);
        const d = p.devices[lead]!;
        if (seen.has(lead)) throw Error('Opakovaný přívod ' + lead);
        seen.add(lead);
        const cable = cableOf(p, lead, 'power');
        if (d.placement.kind === 'assembly' && p.assemblies[d.placement.assemblyId]?.locked)
          throw Error('Zamčený rámeček ' + d.placement.assemblyId);
        const old = connectionOfDevice(p, lead);
        if (p.devices[key]?.locked || d.locked || old?.locked || cable?.locked || cable?.frozen)
          throw Error('Zamčený prvek, připojení nebo kabel.');
        const item = opts.itemOf(d.catalogCode);
        if (!isPowered(item)) throw Error('Chybí silový port.');
        if (targetBreakerId !== undefined) {
          const pd = p.panelDevices[targetBreakerId as Id];
          if (
            !pd ||
            !['breaker', 'rcbo'].includes(pd.kind) ||
            pd.locked ||
            p.panels[pd.panelId]?.locked
          )
            throw Error('Neplatný nebo zamčený vývod ' + targetBreakerId);
          if (old?.traveller || cable?.bends.length || cable?.viaRoutes.length)
            throw Error('Ruční vedení nebo schodišťové zapojení uprav v editoru.');
          const rule = connectToPanelDeviceRule(item, pd);
          if (!rule.ok) throw Error('Nepovolené připojení: ' + rule.reason);
          apply(
            connectDevice({
              deviceId: lead,
              to: { kind: 'panelDevice', panelDeviceId: pd.id, channel: 1 },
            }),
          );
          lines.push(
            lead +
              ' · přímé připojení na ' +
              p.panels[pd.panelId]!.label +
              '/' +
              pd.label +
              ' (' +
              pd.id +
              ')',
          );
        }
        if (cableType) {
          if (!connectionOfDevice(p, lead)) throw Error('Nejdřív připoj prvek k obvodu.');
          apply(setCableType({ deviceId: lead, kind: 'power', cableType }));
          lines.push(lead + ' · kabel ' + (cable?.cableType ?? 'dle katalogu') + ' → ' + cableType);
        }
      } else {
        if (seen.has(key)) throw Error('Opakované zadání.');
        seen.add(key);
        const pd = p.panelDevices[key];
        if (!pd || !['breaker', 'rcbo', 'rcd'].includes(pd.kind))
          throw Error('Nenalezen jistič nebo chránič.');
        if (pd.locked || p.panels[pd.panelId]?.locked)
          throw Error('Zamčený přístroj nebo rozvaděč.');
        if (
          (characteristic && pd.kind === 'rcd') ||
          (residualMa !== undefined && pd.kind === 'breaker') ||
          (rcdId !== undefined && pd.kind !== 'breaker')
        )
          throw Error('Parametr není pro tento druh jištění.');
        if (rcdId !== undefined) {
          const r = p.panelDevices[rcdId as Id];
          if (!r || r.kind !== 'rcd' || r.panelId !== pd.panelId || r.locked)
            throw Error('Neplatný nebo zamčený chránič ' + rcdId);
        }
        apply(
          updatePanelDevice({
            id: pd.id,
            ...(ratedCurrentA ? { ratedCurrentA } : {}),
            ...(characteristic ? { characteristic } : {}),
            ...(rcdId ? { rcdId: rcdId as Id } : {}),
            ...(residualMa ? { residualMa } : {}),
          }),
        );
        const next = p.panelDevices[key]!;
        const summary = (v: typeof pd) =>
          [
            v.characteristic,
            (v.ratedCurrentA ?? '?') + ' A',
            v.residualMa ? v.residualMa + ' mA' : '',
            v.rcdId ? p.panelDevices[v.rcdId]?.label : '',
          ]
            .filter(Boolean)
            .join(' ');
        lines.push(
          p.panels[pd.panelId]!.label +
            '/' +
            pd.label +
            ' · ' +
            id +
            ' · ' +
            summary(pd) +
            ' → ' +
            summary(next),
        );
      }
    } catch (e) {
      throw Error(id + ': ' + (e instanceof Error ? e.message : 'Chybná změna'), { cause: e });
    }
  }
  const after = labels(p);
  for (const d of Object.values(p.devices)) {
    if (before.get(d.id) === after.get(d.id)) continue;
    if (d.locked || connectionOfDevice(p, d.id)?.locked)
      throw Error(d.id + ': změna by přesunula zamčený prvek nebo připojení.');
    lines.push(
      d.catalogCode +
        ' ' +
        d.id +
        ' · ' +
        (before.get(d.id) ?? 'bez obvodu') +
        ' → ' +
        (after.get(d.id) ?? 'bez obvodu'),
    );
  }
  lines.unshift(
    'Návrh zapojení a jištění. Před realizací ověř dimenzování a ochranu s projektantem.',
  );
  return { project, commands, lines, proposalId: crypto.randomUUID() };
}
