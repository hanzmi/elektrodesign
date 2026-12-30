import { rackModels } from './unifi';
import {
  type CommandContext,
  type Id,
  type LowVoltageSettings,
  type Origin,
  type Project,
  type RackDevice,
  type RackDeviceKind,
  type RackLink,
  CommandError,
  defineCommand,
  isId,
  removeRackCascade,
  removeRackDeviceCascade,
} from '@ed/core';
import type { Draft } from 'immer';
import { z } from 'zod';

/**
 * Příkazy datového rozvaděče (v2 S2): rack nad prvkem v půdorysu, přístroje na pozicích U,
 * propojení portů prvků na patch panel a nastavení slaboproudu. Automatika nemění ruční ani
 * zamčené přístroje a propojení (CLAUDE.md).
 */

type D = Draft<Project>;

export const originFor = (ctx: CommandContext, origin?: Origin): Origin =>
  origin ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

function rackOf(d: D, id: Id) {
  const r = d.racks[id];
  if (!r) throw new CommandError(`Rack ${id} neexistuje.`);
  return r;
}

function rackDeviceOf(d: D, id: Id) {
  const rd = d.rackDevices[id];
  if (!rd) throw new CommandError(`Přístroj racku ${id} neexistuje.`);
  return rd;
}

/** Automatika smí měnit jen automatické a nezamčené entity. */
export function guard(ctx: CommandContext, e: { origin: Origin; locked: boolean }, what: string) {
  if (ctx.actor === 'automation' && (e.locked || e.origin === 'manual'))
    throw new CommandError(`${what} je ruční nebo zamčený – automatika ho nemění.`);
}

/** Obsazené pozice U racku a označení přístroje na nich (bez přístroje `except`). */
export function occupiedU(d: D | Project, rackId: Id, except?: Id): Map<number, string> {
  const out = new Map<number, string>();
  for (const rd of Object.values(d.rackDevices))
    if (rd.rackId === rackId && rd.id !== except)
      for (let u = rd.positionU; u < rd.positionU + rd.heightU; u++) out.set(u, rd.label);
  return out;
}

/** První volná pozice U shora, kam se vejde přístroj výšky `heightU`; null = rack je plný. */
export function firstFreeU(
  p: D | Project,
  rackId: Id,
  heightU: number,
  except?: Id,
): number | null {
  const rack = p.racks[rackId];
  if (!rack) return null;
  const taken = occupiedU(p, rackId, except);
  for (let u = 1; u + heightU - 1 <= rack.heightU; u++) {
    let free = true;
    for (let k = u; k < u + heightU; k++) if (taken.has(k)) free = false;
    if (free) return u;
  }
  return null;
}

/** Proč přístroj na pozici nejde; null = jde. */
export function rackRefusal(
  p: D | Project,
  rackId: Id,
  positionU: number,
  heightU: number,
  except?: Id,
): string | null {
  const rack = p.racks[rackId];
  if (!rack) return `Rack ${rackId} neexistuje.`;
  if (positionU < 1 || positionU + heightU - 1 > rack.heightU)
    return `Přístroj se nevejde do racku (${rack.heightU} U).`;
  const taken = occupiedU(p, rackId, except);
  for (let u = positionU; u < positionU + heightU; u++)
    if (taken.has(u)) return `Pozice ${u} U je obsazená (${taken.get(u)}).`;
  return null;
}

function checkFits(d: D, rackId: Id, positionU: number, heightU: number, except?: Id) {
  const refusal = rackRefusal(d, rackId, positionU, heightU, except);
  if (refusal) throw new CommandError(refusal);
}

/** Další volné označení přístroje racku podle druhu (P1, SW1, R1, TV1…). */
const PREFIX: Record<RackDeviceKind, string> = {
  patchPanel: 'P',
  switch: 'SW',
  router: 'R',
  shelf: 'POL',
  pdu: 'PDU',
  tvSplitter: 'TV',
  nvr: 'NVR',
  ups: 'UPS',
  rps: 'RPS',
};
export function nextRackDeviceLabel(p: D | Project, rackId: Id, kind: RackDeviceKind): string {
  const used = new Set(
    Object.values(p.rackDevices)
      .filter((x) => x.rackId === rackId)
      .map((x) => x.label),
  );
  let n = 1;
  while (used.has(`${PREFIX[kind]}${n}`)) n++;
  return `${PREFIX[kind]}${n}`;
}

function checkDimensions(p: { widthMm?: number | null; depthMm?: number | null }) {
  for (const n of [p.widthMm, p.depthMm])
    if (n != null && (!Number.isFinite(n) || n <= 0))
      throw new CommandError('Rozměr racku musí být kladný.');
}
/** Přístroj s vlastními síťovými porty, jde ho propojit s dalším. */
export const isActive = (rd: { kind: RackDeviceKind }) =>
  ['switch', 'router', 'nvr', 'rps', 'ups'].includes(rd.kind);
/** Přístroj, který může napájet přes PoE. */
export const canPoe = (rd: { kind: RackDeviceKind }) =>
  rd.kind === 'switch' || rd.kind === 'router';

/** Propojení přístrojů na daném portu (od 0). */
export const rackLinkAt = (d: D | Project, rackDeviceId: Id, port: number): RackLink | undefined =>
  Object.values(d.rackLinks).find((l) =>
    [l.a, l.b].some((e) => e.rackDeviceId === rackDeviceId && e.port === port),
  );

/** Název konektoru podle rychlosti: 1 Gb/s SFP, 10 Gb/s SFP+, 25 Gb/s SFP28… */
export function portConnector(port: { sfp: boolean; speedMbps: number | null }): string {
  if (!port.sfp) return 'RJ45';
  const mbps = port.speedMbps ?? 0;
  if (mbps <= 2500) return 'SFP';
  if (mbps <= 10000) return 'SFP+';
  if (mbps <= 25000) return 'SFP28';
  if (mbps <= 40000) return 'QSFP+';
  return mbps <= 50000 ? 'SFP56' : 'QSFP28';
}

export type PortSetting = NonNullable<RackDevice['portSettings']>[number];
export function switchPortAt(rd: RackDevice, index: number): PortSetting {
  return (
    rd.portSettings?.find((x) => x.port === index + 1) ?? {
      port: index + 1,
      poe: rd.poe,
      sfp: false,
      speedMbps: null,
    }
  );
}
export function hasPoe(rd: RackDevice) {
  return (
    !!rd.portSettings?.some((x) => x.poe) || (rd.poe && (rd.portSettings?.length ?? 0) < rd.ports)
  );
}

export const createRack = defineCommand<{
  deviceId: Id;
  label: string;
  heightU: number;
  widthMm?: number | null;
  depthMm?: number | null;
  id?: Id;
  origin?: Origin;
}>('rack.create', (d, p, ctx) => {
  checkDimensions(p);
  if (!d.devices[p.deviceId]) throw new CommandError(`Prvek ${p.deviceId} neexistuje.`);
  if (Object.values(d.racks).some((x) => x.deviceId === p.deviceId))
    throw new CommandError('Prvek už je datovým rozvaděčem.');
  if (!Number.isInteger(p.heightU) || p.heightU < 1)
    throw new CommandError('Výška racku je celý počet U.');
  const id = p.id ?? ctx.ids.next();
  if (d.racks[id]) throw new CommandError(`Rack ${id} už existuje.`);
  d.racks[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    deviceId: p.deviceId,
    label: p.label.trim(),
    heightU: p.heightU,
    depthMm: p.depthMm ?? null,
    widthMm: p.widthMm ?? null,
    floorIds: null,
  };
});

export const updateRack = defineCommand<{
  id: Id;
  label?: string;
  heightU?: number;
  depthMm?: number | null;
  widthMm?: number | null;
  maxHeatW?: number | null;
  floorIds?: Id[] | null;
}>('rack.update', (d, p) => {
  const r = rackOf(d, p.id);
  if (p.label !== undefined) r.label = p.label.trim();
  if (p.heightU !== undefined) {
    if (!Number.isInteger(p.heightU) || p.heightU < 1)
      throw new CommandError('Výška racku je celý počet U.');
    const taken = occupiedU(d, r.id);
    const top = Math.max(0, ...taken.keys());
    if (top > p.heightU) {
      const over = [...taken].filter(([u]) => u > p.heightU!).map(([, label]) => label);
      throw new CommandError(
        `Přístroje zabírají ${top} U. Do ${p.heightU} U se nevejde ${[...new Set(over)].join(', ')}.`,
      );
    }
    r.heightU = p.heightU;
  }
  checkDimensions(p);
  if (p.maxHeatW != null && !(Number.isFinite(p.maxHeatW) && p.maxHeatW > 0))
    throw new CommandError('Odvedené teplo musí být kladné.');
  if (p.maxHeatW !== undefined) r.maxHeatW = p.maxHeatW;
  if (p.widthMm !== undefined) r.widthMm = p.widthMm;
  if (p.depthMm !== undefined) r.depthMm = p.depthMm;
  if (p.floorIds !== undefined) {
    if (p.floorIds && !p.floorIds.every((f) => d.floors[f]))
      throw new CommandError('Podlaží neexistuje.');
    r.floorIds = p.floorIds;
  }
});

export const removeRack = defineCommand<{ id: Id }>('rack.remove', (d, p) => {
  rackOf(d, p.id);
  removeRackCascade(d, p.id);
});

export type RackDeviceFields = Partial<
  Pick<
    RackDevice,
    'label' | 'positionU' | 'heightU' | 'ports' | 'poe' | 'poeBudgetW' | 'depthMm' | 'powerW'
  >
>;

export const addRackDevice = defineCommand<
  RackDeviceFields & {
    modelCode?: string;
    rackId: Id;
    kind: RackDeviceKind;
    id?: Id;
    origin?: Origin;
    reason?: string;
  }
>('rackDevice.add', (d, { rackId, kind, id: given, origin, reason, ...f }, ctx) => {
  rackOf(d, rackId);
  const model = rackModels(d).find((m) => m.code === f.modelCode);
  if (f.modelCode !== undefined && (!model || model.kind !== kind))
    throw new CommandError('Neznámý model přístroje ' + f.modelCode);
  const heightU = model?.heightU ?? f.heightU ?? 1;
  const positionU = f.positionU ?? firstFreeU(d, rackId, heightU);
  if (positionU === null)
    throw new CommandError(`V racku není volné místo pro přístroj vysoký ${heightU} U.`);
  checkFits(d, rackId, positionU, heightU);
  const id = given ?? ctx.ids.next();
  if (d.rackDevices[id]) throw new CommandError(`Přístroj ${id} už existuje.`);
  d.rackDevices[id] = {
    id,
    origin: originFor(ctx, origin),
    locked: false,
    confidence: null,
    reason: reason ?? null,
    review: null,
    rackId,
    kind,
    label: f.label?.trim() || nextRackDeviceLabel(d, rackId, kind),
    positionU,
    heightU,
    ...(f.depthMm != null ? { depthMm: f.depthMm } : {}),
    ...(f.powerW != null ? { powerW: f.powerW } : {}),
    ports: model?.ports ?? f.ports ?? 0,
    poe: f.poe ?? false,
    poeBudgetW: model ? model.poeBudgetW : (f.poeBudgetW ?? null),
    ...(model
      ? {
          modelCode: model.code,
          ...(isActive(model) && model.portSettings.length
            ? {
                poe: model.portSettings.some((s) => s.poe),
                portSettings: structuredClone(model.portSettings),
              }
            : {}),
        }
      : {}),
  };
});

export const updateRackDevice = defineCommand<
  RackDeviceFields & {
    id: Id;
    locked?: boolean;
    drives?: { count: number; capacityTb: number | null } | null;
    switchPort?: {
      port: number;
      poe?: boolean;
      sfp?: boolean;
      speedMbps?: number | null;
      poeW?: number | null | undefined;
    };
  }
>('rackDevice.update', (d, { id, locked, switchPort, drives, ...f }, ctx) => {
  const rd = rackDeviceOf(d, id);
  guard(ctx, rd, `Přístroj ${rd.label}`);
  const heightU = f.heightU ?? rd.heightU;
  const positionU = f.positionU ?? rd.positionU;
  if (heightU !== rd.heightU || positionU !== rd.positionU)
    checkFits(d, rd.rackId, positionU, heightU, rd.id);
  if (f.ports !== undefined) {
    const used = Object.values(d.portLinks).some(
      (l) =>
        (l.rackDeviceId === id && l.rackPort >= f.ports!) ||
        (l.switchDeviceId === id && (l.switchPort ?? 0) >= f.ports!),
    );
    const linked = Object.values(d.rackLinks).some((l) =>
      [l.a, l.b].some((e) => e.rackDeviceId === id && e.port >= f.ports!),
    );
    if (used || linked) throw new CommandError('Porty nad novým počtem jsou zapojené.');
  }
  if (f.ports !== undefined && rd.portSettings)
    rd.portSettings = rd.portSettings.filter((x) => x.port <= f.ports!);
  if (f.depthMm != null && !(f.depthMm > 0)) throw new CommandError('Hloubka musí být kladná.');
  if (f.powerW != null && !(f.powerW >= 0)) throw new CommandError('Příkon nesmí být záporný.');
  if (drives) {
    const bays = rackModels(d).find((m) => m.code === rd.modelCode)?.driveBays;
    if (rd.kind !== 'nvr') throw new CommandError('Disky patří do záznamníku.');
    if (!Number.isInteger(drives.count) || drives.count < 1)
      throw new CommandError('Počet disků je celé kladné číslo.');
    if (bays && drives.count > bays) throw new CommandError(`${rd.label} má ${bays} pozic disků.`);
    if (drives.capacityTb != null && !(drives.capacityTb > 0))
      throw new CommandError('Kapacita disku musí být kladná.');
    rd.drives = { ...drives };
  } else if (drives === null) delete rd.drives;
  Object.assign(rd, { ...f, heightU, positionU });
  if (f.poe !== undefined && rd.portSettings)
    for (const x of rd.portSettings) {
      x.poe = !x.sfp && f.poe;
      if (!x.poe) delete x.poeW;
    }
  if (switchPort) {
    const { port } = switchPort;
    if (rd.locked || !isActive(rd) || !Number.isInteger(port) || port < 1 || port > rd.ports)
      throw new CommandError('Neplatný port nebo zamčený přístroj.');
    const next = { ...switchPortAt(rd, port - 1), ...switchPort };
    if (next.speedMbps != null && (!Number.isSafeInteger(next.speedMbps) || next.speedMbps <= 0))
      throw new CommandError('Rychlost musí být kladný počet Mb/s.');
    if (switchPort.sfp !== undefined && switchPort.sfp !== switchPortAt(rd, port - 1).sfp)
      if (rackLinkAt(d, id, port - 1))
        throw new CommandError('Port je propojený s jiným přístrojem. Nejprve ho odpoj.');
    if (next.sfp) {
      if (switchPort.poe) throw new CommandError('SFP neposkytuje PoE.');
      if (
        Object.values(d.portLinks).some((l) => l.switchDeviceId === id && l.switchPort === port - 1)
      )
        throw new CommandError('Port je připojen k patch panelu. Nejprve přepoj kabel.');
      next.poe = false;
    }
    if (switchPort.poeW != null) {
      if (!Number.isFinite(switchPort.poeW) || switchPort.poeW <= 0)
        throw new CommandError('Výkon PoE portu musí být kladný.');
      if (!next.poe) throw new CommandError('Port nemá zapnuté PoE.');
    }
    if (!next.poe) delete next.poeW;
    rd.portSettings = [...(rd.portSettings ?? []).filter((x) => x.port !== port), next].sort(
      (a, b) => a.port - b.port,
    );
  }
  if (f.label !== undefined) rd.label = f.label.trim();
  if (locked !== undefined) rd.locked = locked;
  if (ctx.actor === 'user') rd.origin = 'manual';
});

/**
 * Výměna modelu přístroje v racku. Označení, pozice, hloubka, příkon i zapojení zůstávají; model,
 * na který se zapojení nebo místo v racku nevejde, příkaz odmítne. Null = bez konkrétního modelu.
 */
export const setRackDeviceModel = defineCommand<{ id: Id; modelCode: string | null }>(
  'rackDevice.setModel',
  (d, { id, modelCode }, ctx) => {
    const rd = rackDeviceOf(d, id);
    if (rd.locked) throw new CommandError(`Přístroj ${rd.label} je zamčený.`);
    guard(ctx, rd, `Přístroj ${rd.label}`);
    if (ctx.actor === 'user') rd.origin = 'manual';
    if (modelCode === null) {
      delete rd.modelCode;
      return;
    }
    const model = rackModels(d).find((m) => m.code === modelCode);
    if (!model || model.kind !== rd.kind)
      throw new CommandError('Neznámý nebo neodpovídající model přístroje ' + modelCode);
    if (model.heightU !== rd.heightU) checkFits(d, rd.rackId, rd.positionU, model.heightU, id);
    const used = new Set([
      ...Object.values(d.portLinks).flatMap((l) => [
        ...(l.rackDeviceId === id ? [l.rackPort] : []),
        ...(l.switchDeviceId === id && l.switchPort !== null ? [l.switchPort] : []),
      ]),
      ...Object.values(d.rackLinks).flatMap((l) =>
        [l.a, l.b].flatMap((e) => (e.rackDeviceId === id ? [e.port] : [])),
      ),
    ]);
    const over = [...used].filter((port) => port >= model.ports);
    if (over.length)
      throw new CommandError(
        `Zapojené porty ${over.map((x) => x + 1).join(', ')} model ${modelCode} nemá.`,
      );
    const settings = isActive(model) ? model.portSettings : [];
    const sfp = [...used].filter(
      (port) => settings.length > 0 && !!settings[port]?.sfp !== switchPortAt(rd, port).sfp,
    );
    if (sfp.length)
      throw new CommandError(
        `Porty ${sfp.map((x) => x + 1).join(', ')} mají u modelu ${modelCode} jinou zásuvku (RJ45 a SFP).`,
      );
    if (rd.drives && model.driveBays && rd.drives.count > model.driveBays)
      throw new CommandError(`${modelCode} má ${model.driveBays} pozic disků.`);
    Object.assign(rd, {
      modelCode,
      heightU: model.heightU,
      ports: model.ports,
      ...(model.poeBudgetW !== null ? { poeBudgetW: model.poeBudgetW } : {}),
    });
    if (settings.length) {
      rd.poe = settings.some((x) => x.poe);
      rd.portSettings = structuredClone(settings) as NonNullable<RackDevice['portSettings']>;
    }
  },
  z.strictObject({
    id: z.string().refine((v): v is Id => isId(v), 'Neplatné ID'),
    modelCode: z.string().min(1).nullable(),
  }),
);

export const removeRackDevice = defineCommand<{ id: Id }>('rackDevice.remove', (d, p, ctx) => {
  const rd = rackDeviceOf(d, p.id);
  guard(ctx, rd, `Přístroj ${rd.label}`);
  removeRackDeviceCascade(d, p.id);
});

/** Počet portů prvku daného druhu podle katalogu (počty `lowVoltage`, jinak přípojná místa). */
export interface PortRef {
  deviceId: Id;
  kind: 'data' | 'coax';
  port: number;
}

export const linkPort = defineCommand<
  PortRef & {
    rackDeviceId: Id;
    rackPort: number;
    switchDeviceId?: Id | null;
    switchPort?: number | null;
    id?: Id;
    origin?: Origin;
  }
>('portLink.set', (d, p, ctx) => {
  if (!d.devices[p.deviceId]) throw new CommandError(`Prvek ${p.deviceId} neexistuje.`);
  const target = rackDeviceOf(d, p.rackDeviceId);
  const wanted: RackDeviceKind = p.kind === 'coax' ? 'tvSplitter' : 'patchPanel';
  if (target.kind !== wanted)
    throw new CommandError(
      p.kind === 'coax'
        ? 'Koaxiální port vede na rozbočovač TV.'
        : 'Datový port vede na patch panel.',
    );
  if (!Number.isInteger(p.rackPort) || p.rackPort < 0 || p.rackPort >= target.ports)
    throw new CommandError(`Port ${p.rackPort + 1} přístroj ${target.label} nemá.`);
  const sw = p.switchDeviceId ? rackDeviceOf(d, p.switchDeviceId) : null;
  if (sw) {
    if (sw.kind !== 'switch') throw new CommandError('Patch kabel vede na switch.');
    if (sw.rackId !== target.rackId) throw new CommandError('Switch je v jiném racku.');
    if (
      p.switchPort == null ||
      !Number.isInteger(p.switchPort) ||
      p.switchPort < 0 ||
      p.switchPort >= sw.ports
    )
      throw new CommandError(`Port switche ${(p.switchPort ?? 0) + 1} neexistuje.`);
  }
  if (sw && p.switchPort != null && switchPortAt(sw, p.switchPort).sfp)
    throw new CommandError('Pro patch panel vyberte port RJ45, nikoli SFP.');
  if (sw && p.switchPort != null && rackLinkAt(d, sw.id, p.switchPort))
    throw new CommandError(`Port ${p.switchPort + 1} na ${sw.label} je obsazený.`);
  const existing = Object.values(d.portLinks).find(
    (l) => l.deviceId === p.deviceId && l.kind === p.kind && l.port === p.port,
  );
  if (existing) guard(ctx, existing, 'Propojení portu');
  for (const l of Object.values(d.portLinks)) {
    if (l === existing) continue;
    if (l.rackDeviceId === p.rackDeviceId && l.rackPort === p.rackPort)
      throw new CommandError(`Port ${p.rackPort + 1} na ${target.label} je obsazený.`);
    if (sw && l.switchDeviceId === sw.id && l.switchPort === p.switchPort)
      throw new CommandError(`Port ${(p.switchPort ?? 0) + 1} na ${sw.label} je obsazený.`);
  }
  const id = existing?.id ?? p.id ?? ctx.ids.next();
  const origin = originFor(ctx, p.origin);
  d.portLinks[id] = {
    id,
    origin,
    // ruční propojení se zamkne, přepočet ho nepřepíše
    locked: origin === 'manual',
    deviceId: p.deviceId,
    kind: p.kind,
    port: p.port,
    rackDeviceId: p.rackDeviceId,
    rackPort: p.rackPort,
    switchDeviceId: sw?.id ?? null,
    switchPort: sw ? (p.switchPort ?? null) : null,
  };
});

export const unlinkPort = defineCommand<PortRef>('portLink.remove', (d, p, ctx) => {
  const l = Object.values(d.portLinks).find(
    (x) => x.deviceId === p.deviceId && x.kind === p.kind && x.port === p.port,
  );
  if (!l) return;
  guard(ctx, l, 'Propojení portu');
  delete d.portLinks[l.id];
});

export const setLowVoltageSettings = defineCommand<Partial<LowVoltageSettings>>(
  'lowVoltage.settings',
  (d, p) => {
    if (p.rackAssignment !== undefined) d.lowVoltage.rackAssignment = p.rackAssignment;
    if (p.dataCableType !== undefined) d.lowVoltage.dataCableType = p.dataCableType?.trim() || null;
    if (p.coaxCableType !== undefined) d.lowVoltage.coaxCableType = p.coaxCableType?.trim() || null;
  },
);
