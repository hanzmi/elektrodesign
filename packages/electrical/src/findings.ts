import { cableSizing, sizingFindings } from './cable-sizing';
import { loadReport } from './load-balance';
import { protectionFindings, protectionReport } from './protection';
import type { CableRow } from './routing/table';
import { FUSE_TERMINAL, dcFuse, dcFuseIssues, ledActuatorAmps } from './dc-fuse';
import { resolveDevice, zoneConflicts } from '@ed/geometry';
import type { CatalogItem } from '@ed/catalog';
import { KNX_BUS_KINDS, type Id, type PanelDevice, type Project } from '@ed/core';
import {
  type Finding,
  type FindingSeverity,
  type RulesProfile,
  effectiveRule,
  sortFindings,
} from '@ed/rules';
import { labelTarget } from './circuit-labels';
import { type CircuitRow, circuitTable, roomFinder } from './panel/circuits';
import { panelCheck } from './panel/check';
import { previewPanelLayout } from './panel/commands';
import { terminalLabel, traceToPanel } from './connections';
import { isKnxDevice } from './proposal';
import { knxFindings } from './knx-findings';
import { ledChannelLoads, dcBalance } from './led';
import {
  channelBreaker,
  channelGroups,
  directSupply,
  isBlindActuator,
  isLedActuator,
  isMainsPsu,
} from './panel/supply';

/**
 * Kontroly projektu jako nálezy (M5c R8). Hodnoty z norem bere jen z profilu a z přepisů projektu;
 * chybí-li, pravidlo se přeskočí a vznikne nález „doplňte hodnotu“ (nic se nedosazuje).
 */

/** Proud do textu nálezu, česky na dvě desetinná místa. */
const amps = (a: number) => String(Math.round(a * 100) / 100).replace('.', ',');

export interface FindingsOptions {
  itemOf: (code: string) => CatalogItem | null;
  profile: RulesProfile;
  ledReservePct?: number;
  maxRcdCircuits?: number;
  /** Řádky kabelové tabulky; bez nich se úbytek napětí a zatížitelnost nekontrolují. */
  cables?: readonly CableRow[];
}

/** Pravidla z profilu, která kontroly používají, a jejich parametry. */
export const PROFILE_RULES: Record<string, string[]> = {
  'RCD.SOCKETS': ['maxResidualCurrent_mA'],
  'CIRCUIT.MAX_OUTLETS_SOCKET': ['maxOutlets'],
  'CIRCUIT.MAX_OUTLETS_LIGHTING': ['maxOutlets'],
  'PANEL.SPD': [],
  'PANEL.PHASE_BALANCE': ['maxImbalancePct'],
  'CABLE.VOLTAGE_DROP': ['maxDropPct', 'maxDropPctLighting'],
  'CABLE.COORDINATION': [],
  'PROTECTION.DISCONNECT': ['voltageFactorMin', 'measuredMargin'],
  'PROTECTION.BREAKING': ['voltageFactorMax'],
  'PROTECTION.SELECTIVITY': [],
  'PROTECTION.SPD': [],
};

export function collectFindings(p: Project, opts: FindingsOptions): Finding[] {
  const panels = Object.values(p.panels);
  const labels = Object.values(p.circuitLabels);
  const out: Finding[] = [];
  for (const z of Object.values(p.protectionZones)) {
    const { devices, edges } = zoneConflicts(p, z, (c) => opts.itemOf(c)?.category ?? '');
    const params = { zone: z.name, floor: p.floors[z.floorId]!.name };
    for (const d of devices)
      out.push({
        severity: 'warning',
        ruleId: 'PROJECT.PROTECTION',
        code: 'zoneDevice',
        entity: { kind: 'device', id: d.id },
        params: {
          ...params,
          item: d.label.trim() || opts.itemOf(d.catalogCode)?.name || d.catalogCode,
        },
      });
    for (const edge of edges)
      out.push({
        severity: 'warning',
        ruleId: 'PROJECT.PROTECTION',
        code: 'zoneEdge',
        entity: { kind: 'routeEdge', id: edge.id, floorId: z.floorId },
        params: { ...params, route: p.routes[edge.routeId]!.label },
      });
  }

  const loads = loadReport(p, opts);

  /** Parametry pravidla, nebo null (vypnuté / chybí hodnota → nález). */
  const params = (ruleId: string): Record<string, number> | null => {
    const rule = effectiveRule(opts.profile, p.rulesOverrides, ruleId);
    if (!rule || !rule.enabled) return null;
    const values: Record<string, number> = {};
    let missing = false;
    for (const key of PROFILE_RULES[ruleId] ?? []) {
      const v = rule.params[key];
      if (typeof v === 'number') values[key] = v;
      else {
        missing = true;
        out.push({
          ruleId,
          severity: 'info',
          code: 'missingValue',
          params: { param: key },
          entity: { kind: 'rule', ruleId },
        });
      }
    }
    return missing ? null : values;
  };
  const severityOf = (ruleId: string, fallback: FindingSeverity): FindingSeverity =>
    opts.profile.rules.find((r) => r.id === ruleId)?.severity ?? fallback;
  const add = (
    ruleId: string,
    code: string,
    params: Finding['params'],
    entity: Finding['entity'],
    severity: FindingSeverity = severityOf(ruleId, 'warning'),
  ) => out.push({ ruleId, severity, code, params, entity });

  const kindOf = (deviceId: Id) => {
    const d = p.devices[deviceId];
    return d ? (opts.itemOf(d.catalogCode)?.electrical?.circuitKind ?? null) : null;
  };
  const circuitEntity = (r: CircuitRow): Finding['entity'] => ({
    kind: 'circuit',
    panelDeviceId: r.panelDeviceId,
    channel: r.channel,
  });

  // popisky obvodů z výkresu bez přístroje v rozvaděči (M7b; kontrola soudržnosti, ne norma)
  for (const l of labels)
    if (!labelTarget(p, l))
      add(
        'LINK.LABEL_WITHOUT_DEVICE',
        'labelWithoutDevice',
        { label: l.text, panel: l.panelLabel, device: l.deviceLabel },
        { kind: 'circuitLabel', id: l.id },
        'error',
      );

  const members = new Set(
    Object.values(p.busMembers)
      .filter((m) => p.busLines[m.lineId] && m.index > 0)
      .map((m) => (m.member.kind === 'device' ? m.member.deviceId : m.member.panelDeviceId)),
  );
  const links = Object.values(p.controlLinks);
  const roomOf = roomFinder(p);
  const socketsIn = new Set<Id>(),
    lightsIn = new Set<Id>();
  for (const d of Object.values(p.devices)) {
    const item = opts.itemOf(d.catalogCode),
      room = roomOf(d.id),
      cat = item?.category;
    const entity = { kind: 'device' as const, id: d.id },
      params = { label: d.label || item?.name || d.catalogCode };
    if (room && (cat === 'socket' || cat === 'socket400')) socketsIn.add(room);
    if (room && (cat === 'luminaire' || item?.led?.role === 'strip')) lightsIn.add(room);
    if (isKnxDevice(item) && !members.has(d.id)) add('KNX', 'knxMissingAddress', params, entity);
    if (cat === 'knxPushbutton' && !links.some((l) => l.controllerId === d.id))
      add('KNX', 'buttonUnlinked', params, entity);
    if (cat === 'blind') {
      const terminal = traceToPanel(p, d.id).terminal;
      if (
        !links.some(({ target: t }) =>
          t.kind === 'device'
            ? t.deviceId === d.id
            : t.kind === 'channel' &&
              terminal &&
              terminal.panelDeviceId === t.panelDeviceId &&
              terminal.channel === t.channel,
        )
      )
        add('CONTROL', 'blindUnlinked', params, entity);
    }
    if (cat === 'switch' || cat === 'knxPushbutton') {
      const h = resolveDevice(p, d)?.heightMm;
      if (h != null && (h < 500 || h > 1800))
        add('HEIGHT', 'oddSwitchHeight', { ...params, height: h }, entity, 'info');
    }
  }
  for (const room of Object.values(p.rooms)) {
    const label = [room.number, room.name].join(' ').trim();
    if (!socketsIn.has(room.id))
      add('ROOM', 'noSocket', { label }, { kind: 'room', id: room.id }, 'info');
    if (!lightsIn.has(room.id))
      add('ROOM', 'noLight', { label }, { kind: 'room', id: room.id }, 'info');
  }
  for (const line of Object.values(p.busLines)) {
    if (
      !line.supplyMa &&
      !Object.values(p.panelDevices).some(
        (pd) => pd.kind === 'knxPsu' && pd.panelId === line.panelId,
      )
    )
      add(
        'KNX',
        'noLineSource',
        { label: line.area + '.' + line.line },
        line.panelId ? { kind: 'panel', id: line.panelId } : { kind: 'rule', ruleId: 'KNX' },
      );
  }
  out.push(...knxFindings(p, opts));
  const min = opts.ledReservePct ?? 10;
  for (const v of dcBalance(p, opts.itemOf).voltages)
    for (const s of v.sources) {
      if (!s.needW || s.unrated || s.needW <= s.installedW * (1 - min / 100)) continue;
      add(
        'LED',
        'lowReserve',
        { voltage: s.voltageV, load: s.needW, power: s.installedW, min },
        s.at.kind === 'panel'
          ? { kind: 'panel', id: s.at.panelId }
          : { kind: 'device', id: s.at.deviceId },
        s.needW > s.installedW ? 'error' : 'warning',
      );
    }
  if (!panels.length && !labels.length) return sortFindings(out);
  const rcdParams = params('RCD.SOCKETS');
  const socketMax = params('CIRCUIT.MAX_OUTLETS_SOCKET');
  const lightMax = params('CIRCUIT.MAX_OUTLETS_LIGHTING');
  const spdRule = params('PANEL.SPD');
  const balance = params('PANEL.PHASE_BALANCE');
  const dropRule = params('CABLE.VOLTAGE_DROP');
  const coordination = params('CABLE.COORDINATION');
  if (opts.cables && (dropRule || coordination))
    for (const f of sizingFindings(cableSizing(p, { ...opts, cables: opts.cables }))) {
      if (f.ruleId === 'CABLE.VOLTAGE_DROP' && !dropRule) continue;
      if (f.ruleId === 'CABLE.COORDINATION' && !coordination) continue;
      out.push({ ...f, severity: f.severity ?? severityOf(f.ruleId, 'warning') });
    }

  if (opts.cables) {
    const active = new Set(
      Object.keys(PROFILE_RULES).filter((id) => id.startsWith('PROTECTION.') && params(id)),
    );
    if (active.size)
      for (const f of protectionFindings(protectionReport(p, { ...opts, cables: opts.cables })))
        if (active.has(f.ruleId))
          out.push({ ...f, severity: f.severity ?? severityOf(f.ruleId, 'warning') });
  }

  for (const panel of panels) {
    const devices = Object.values(p.panelDevices).filter((d) => d.panelId === panel.id);
    if (!devices.length)
      add('PANEL', 'emptyPanel', { label: panel.label }, { kind: 'panel', id: panel.id });
    if (!panel.feedDeviceId && (panel.fedFrom || panels.length > 1))
      add('PANEL', 'verifyFeed', { label: panel.label }, { kind: 'panel', id: panel.id }, 'info');
    const rows = circuitTable(p, panel.id, { itemOf: opts.itemOf, voltageV: null, cables: [] });
    const supplyOf = (pd: PanelDevice, channel: number): PanelDevice =>
      pd.kind === 'knxActuator' ? (channelBreaker(p, pd, channel) ?? pd) : pd;

    const fed = new Set<Id>();
    for (const d of devices) {
      const source = directSupply(p, d);
      if (source) fed.add(source.id);
      if (d.kind === 'knxActuator')
        for (const g of channelGroups(p, d)) if (g.supply) fed.add(g.supply.id);
    }
    const served = new Map<Id, Set<Id>>();
    for (const row of rows) {
      const guard = supplyOf(p.panelDevices[row.panelDeviceId]!, row.channel);
      const ids = served.get(guard.id) ?? new Set<Id>();
      for (const id of row.deviceIds) ids.add(id);
      served.set(guard.id, ids);
    }
    for (const r of rows) {
      const guard = supplyOf(p.panelDevices[r.panelDeviceId]!, r.channel);
      for (const id of r.deviceIds) {
        const d = p.devices[id]!,
          item = opts.itemOf(d.catalogCode);
        const params = { label: d.label || item?.name || d.catalogCode, circuit: r.circuit };
        if (item?.electrical?.ownCircuit && (served.get(guard.id)?.size ?? 0) > 1)
          add('CIRCUIT', 'ownCircuit', params, { kind: 'device', id }, 'error');
      }
    }
    for (const r of rows) {
      if (!r.deviceIds.length) continue;
      const pd = p.panelDevices[r.panelDeviceId]!;
      const kinds = r.deviceIds.map(kindOf);
      const sockets = kinds.filter((k) => k === 'socket').length;
      const lights = kinds.filter((k) => k === 'lighting').length;

      // RCD.SOCKETS: zásuvkový obvod pod chráničem s IΔn ≤ limit
      if (rcdParams && sockets > 0) {
        const guard = supplyOf(pd, r.channel);
        const rcd =
          guard.kind === 'rcbo' ? guard : guard.rcdId ? p.panelDevices[guard.rcdId] : undefined;
        const maxMa = rcdParams['maxResidualCurrent_mA']!;
        if (!rcd) add('RCD.SOCKETS', 'socketNoRcd', { circuit: r.circuit }, circuitEntity(r));
        else if (rcd.residualMa === null)
          add(
            'RCD.SOCKETS',
            'rcdResidualUnknown',
            { circuit: r.circuit, rcd: rcd.label },
            { kind: 'panelDevice', id: rcd.id },
            'info',
          );
        else if (rcd.residualMa > maxMa)
          add(
            'RCD.SOCKETS',
            'socketRcdResidual',
            { circuit: r.circuit, rcd: rcd.label, residualMa: rcd.residualMa, maxMa },
            circuitEntity(r),
          );
      }

      // počet vývodů na obvod
      if (socketMax && sockets > socketMax['maxOutlets']!)
        add(
          'CIRCUIT.MAX_OUTLETS_SOCKET',
          'tooManyOutlets',
          { circuit: r.circuit, count: sockets, max: socketMax['maxOutlets']! },
          circuitEntity(r),
        );
      if (lightMax && lights > lightMax['maxOutlets']!)
        add(
          'CIRCUIT.MAX_OUTLETS_LIGHTING',
          'tooManyOutlets',
          { circuit: r.circuit, count: lights, max: lightMax['maxOutlets']! },
          circuitEntity(r),
        );

      // soudržnost: obvod bez fáze
      if (r.phase === null && pd.kind !== 'knxActuator')
        add('PANEL.CONSISTENCY', 'noPhase', { circuit: r.circuit }, circuitEntity(r), 'warning');
    }

    // soudržnost přístrojů
    const seen = new Map<string, Id>();
    for (const pd of [...devices].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const label = pd.label.trim();
      if (label && seen.has(label))
        add(
          'PANEL.CONSISTENCY',
          'duplicateLabel',
          { panel: panel.label, label },
          { kind: 'panelDevice', id: pd.id },
          'error',
        );
      else if (label) seen.set(label, pd.id);
      // přístroj pod chráničem musí být na fázích, které chránič vede
      const rcd = pd.rcdId ? p.panelDevices[pd.rcdId] : undefined;
      if (pd.phases && rcd?.phases && pd.phases.some((x) => !rcd.phases!.includes(x)))
        add(
          'PANEL.CONSISTENCY',
          'phaseMismatch',
          {
            label: pd.label,
            phases: pd.phases.join(', '),
            rcd: rcd.label,
            rcdPhases: rcd.phases.join(', '),
          },
          { kind: 'panelDevice', id: pd.id },
          'error',
        );
      const entity = { kind: 'panelDevice' as const, id: pd.id };
      if (KNX_BUS_KINDS.includes(pd.kind) && !members.has(pd.id))
        add('KNX', 'knxMissingAddress', { label }, entity);
      if (
        pd.kind === 'knxActuator' &&
        pd.rcdId &&
        channelGroups(p, pd).some((g) => {
          const breaker = channelBreaker(p, pd, g.channels[0]!);
          return breaker && breaker.rcdId !== pd.rcdId;
        })
      )
        add('PANEL', 'actorRcd', { label }, entity);
      const max = opts.maxRcdCircuits ?? 6;
      if (pd.kind === 'rcd') {
        const count = devices.filter(
          (x) => x.rcdId === pd.id && ['breaker', 'rcbo'].includes(x.kind),
        ).length;
        if (count > max) add('PANEL', 'manyCircuits', { label, count, max }, entity);
      }
      const used =
        fed.has(pd.id) ||
        panels.some((x) => x.feedDeviceId === pd.id) ||
        rows.some((r) => r.panelDeviceId === pd.id && r.deviceIds.length > 0);
      if ((pd.kind === 'breaker' || pd.kind === 'rcbo') && used && pd.ratedCurrentA === null)
        add(
          'PANEL.CONSISTENCY',
          'noRating',
          { label: pd.label },
          { kind: 'panelDevice', id: pd.id },
          'warning',
        );
      if ((pd.kind === 'knxActuator' || isMainsPsu(pd)) && !directSupply(p, pd))
        add(
          'PANEL.CONSISTENCY',
          isMainsPsu(pd) ? 'noPsuBreaker' : isLedActuator(pd) ? 'noDcSupply' : 'noSupply',
          { label: pd.label },
          { kind: 'panelDevice', id: pd.id },
          'warning',
        );
    }

    // LED aktor: proud barvy pásku proti nejvyššímu proudu kanálu
    for (const pd of devices.filter(isLedActuator))
      for (const l of ledChannelLoads(p, opts.itemOf, pd.id))
        if (l.over)
          add(
            'PANEL.CONSISTENCY',
            'ledChannelOver',
            {
              channel: terminalLabel(p, { panelDeviceId: pd.id, channel: l.channel }),
              a: amps(l.amps),
              maxA: amps(pd.channelMaxA!),
            },
            { kind: 'panelDevice', id: pd.id },
            'error',
          );

    // žaluziový aktor: jistič kanálu větší než spínací proud jeho kontaktů (údaj výrobce)
    for (const pd of devices.filter(isBlindActuator)) {
      if (!pd.channelMaxA) continue;
      const name = (c: number) => terminalLabel(p, { panelDeviceId: pd.id, channel: c });
      for (const g of channelGroups(p, pd))
        if (g.supply?.ratedCurrentA && g.supply.ratedCurrentA > pd.channelMaxA)
          add(
            'PANEL.CONSISTENCY',
            'blindChannelOver',
            {
              label: pd.label,
              channels: channelRuns(g.channels)
                .map(([a, b]) => (a === b ? name(a) : `${name(a)}–${name(b)}`))
                .join(', '),
              breaker: g.supply.label,
              a: amps(g.supply.ratedCurrentA),
              maxA: amps(pd.channelMaxA),
            },
            { kind: 'panelDevice', id: pd.id },
            'warning',
          );
    }

    // zdroj 12/24 V silnější než LED aktor: přívod V+ potřebuje pojistku
    for (const pd of devices) {
      const f = dcFuse(p, pd);
      if (!f) continue;
      const load = ledActuatorAmps(p, opts.itemOf, pd.id);
      for (const code of dcFuseIssues(f, load))
        add(
          'PANEL.CONSISTENCY',
          code,
          {
            label: pd.label,
            supply: f.supplyIds.map((x) => p.panelDevices[x]!.label).join(' + '),
            supplyA: amps(f.supplyMaxA ?? 0),
            maxA: amps(f.actuatorMaxA ?? 0),
            fuseA: amps(f.fuseA ?? 0),
            terminalA: amps(FUSE_TERMINAL.maxA),
            a: amps(load),
          },
          { kind: 'panelDevice', id: pd.id },
          code === 'dcFuseTerminal' ? 'warning' : 'error',
        );
    }

    // PANEL.SPD: hlavní rozvaděč (bez přívodu z jiného) s přístroji a bez přepěťové ochrany
    if (
      spdRule &&
      panel.fedFrom === null &&
      devices.length > 0 &&
      !devices.some((d) => d.kind === 'spd')
    )
      add('PANEL.SPD', 'noSpd', { panel: panel.label }, { kind: 'panel', id: panel.id });

    // PANEL.PHASE_BALANCE: rozdíl soudobých příkonů fází vůči nejzatíženější, i s podružnými rozvaděči
    if (balance) {
      const { demand: load, imbalancePct } = loads.panels.find((n) => n.panelId === panel.id)!;
      const pct = Math.round(imbalancePct);
      if (pct > balance['maxImbalancePct']!)
        add(
          'PANEL.PHASE_BALANCE',
          'phaseImbalance',
          {
            panel: panel.label,
            l1: Math.round(load.L1),
            l2: Math.round(load.L2),
            l3: Math.round(load.L3),
            pct,
            max: balance['maxImbalancePct']!,
          },
          { kind: 'panel', id: panel.id },
        );
    }

    // PANEL.SPACE: rozměry a ztráty skříně podle listů výrobců; jen prokázané překročení
    const check = panelCheck(p, panel.id, { loads });
    for (const v of check.dimensions)
      if (v.status === 'over')
        add(
          'PANEL.SPACE',
          'enclosure_' + v.axis,
          { panel: panel.label, need: amps(v.needMm!), have: amps(v.haveMm!) },
          { kind: 'panel', id: panel.id },
          'error',
        );
    if (check.loss.status === 'over')
      add(
        'PANEL.SPACE',
        'enclosureLoss',
        { panel: panel.label, loss: amps(check.loss.loadW), max: amps(check.loss.limitW!) },
        { kind: 'panel', id: panel.id },
        'error',
      );

    // PANEL.SPACE: obsazení skříně (data projektu, ne norma); jen se zadanou skříní
    if (panel.enclosure.rows !== null && panel.enclosure.modulesPerRow !== null) {
      const layout = previewPanelLayout(p, panel.id);
      const label = (id: string) => p.panelDevices[id as Id]?.label ?? '?';
      for (const i of layout.issues) {
        if (i.kind === 'noSpace')
          add(
            'PANEL.SPACE',
            'noSpace',
            {
              panel: panel.label,
              missing: i.missingModules,
              ...(i.suggested ? { rows: i.suggested.rows, perRow: i.suggested.modulesPerRow } : {}),
            },
            { kind: 'panel', id: panel.id },
            'error',
          );
        else if (i.kind === 'reserveShort')
          add(
            'PANEL.SPACE',
            'reserveShort',
            { panel: panel.label, free: i.freeModules, required: i.requiredModules },
            { kind: 'panel', id: panel.id },
            'warning',
          );
        else
          add(
            'PANEL.SPACE',
            i.kind,
            { panel: panel.label, label: label(i.deviceId) },
            { kind: 'panelDevice', id: i.deviceId as Id },
            'warning',
          );
      }
    }
  }
  // hlavní jistič: jen prokázané překročení, chybějící podklady ukazuje bilance
  const { main } = loads;
  const root = loads.panels.find((n) => n.parentId === null);
  if (main.status === 'over' && root)
    add(
      'PANEL.CONSISTENCY',
      'mainBreakerOver',
      {
        a: amps(main.loadA ?? Math.max(...Object.values(loads.building.demand)) / p.voltageV),
        mainA: amps(main.currentA!),
      },
      { kind: 'panel', id: root.panelId! },
      'error',
    );
  return sortFindings(out);
}

/** Kanály vzestupně jako úseky po sobě jdoucích: [1,2,3,6] → [[1,3],[6,6]]. */
function channelRuns(channels: number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const c of channels) {
    const last = runs[runs.length - 1];
    if (last && last[1] === c - 1) last[1] = c;
    else runs.push([c, c]);
  }
  return runs;
}
