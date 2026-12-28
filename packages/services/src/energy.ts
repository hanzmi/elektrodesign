import type { EnergyDay, EnergyLoad, EnergySettings, Project, PvField } from '@ed/core';
import { CommandError, defineCommand } from '@ed/core';
import { z } from 'zod';

/** Krok simulace, h. Čas je místní sluneční: poledne je při průchodu Slunce poledníkem. */
export const STEP_H = 0.25;
export const STEPS = 24 / STEP_H;
/** Sluneční konstanta, W/m². */
const SOLAR_CONSTANT = 1367;
const RAD = Math.PI / 180;

/** Deklinace Slunce ve °, Cooperova rovnice. */
export const declination = (day: number) => 23.45 * Math.sin((RAD * 360 * (284 + day)) / 365);
export const dayOfYear = (month: number, day: number) =>
  Math.round((Date.UTC(2001, month - 1, day) - Date.UTC(2001, 0, 0)) / 86_400_000);

/** Ozáření nakloněné plochy za jasné oblohy, W/m². Azimut 0 = jih, 90 = západ, −90 = východ. */
export function clearSky(
  latitude: number,
  day: number,
  hour: number,
  field: Pick<PvField, 'tiltDeg' | 'azimuthDeg'>,
): number {
  const [lat, dec, w] = [latitude * RAD, declination(day) * RAD, (hour - 12) * 15 * RAD];
  const cosZ = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(w);
  if (cosZ <= 0.01) return 0;
  // vektor ke Slunci: jih, západ, nahoru
  const south = Math.cos(dec) * Math.cos(w) * Math.sin(lat) - Math.sin(dec) * Math.cos(lat);
  const west = Math.cos(dec) * Math.sin(w);
  const [tilt, az] = [field.tiltDeg * RAD, field.azimuthDeg * RAD];
  const cosI = Math.max(
    0,
    cosZ * Math.cos(tilt) + Math.sin(tilt) * (south * Math.cos(az) + west * Math.sin(az)),
  );
  // vodorovné ozáření (Haurwitz), podíl difuzního záření (Erbs), izotropní obloha
  const ghi = 1098 * cosZ * Math.exp(-0.057 / cosZ);
  const extra = SOLAR_CONSTANT * (1 + 0.033 * Math.cos((RAD * 360 * day) / 365));
  const kt = Math.min(1, ghi / (extra * cosZ));
  const diffuseShare =
    kt <= 0.22
      ? 1 - 0.09 * kt
      : kt <= 0.8
        ? 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4
        : 0.165;
  const diffuse = ghi * diffuseShare;
  const direct = (ghi - diffuse) / Math.max(cosZ, 0.05);
  const albedo = 0.2;
  return (
    direct * cosI + (diffuse * (1 + Math.cos(tilt))) / 2 + (ghi * albedo * (1 - Math.cos(tilt))) / 2
  );
}

export type EnergyIssue =
  | 'noLatitude'
  | 'noPv'
  | 'noInverter'
  /** Spotřeba proti jističi: odběr ze sítě překročí dovolený výkon. */
  | 'gridOver'
  /** Auto nebo spotřebič nedostal požadovanou energii. */
  | 'notDelivered'
  /** Při výpadku chybí energie nebo výkon pro zálohované okruhy. */
  | 'backupShort';
export interface EnergyStep {
  hour: number;
  pvKw: number;
  loadKw: number;
  /** Kladný = vybíjení. */
  batteryKw: number;
  /** Kladný = odběr ze sítě, záporný = přetok. */
  gridKw: number;
  /** Výroba, kterou není kam dát. */
  curtailedKw: number;
  socKwh: number;
}
export interface EnergyDayResult {
  id: string;
  name: string;
  steps: EnergyStep[];
  pvKwh: number;
  loadKwh: number;
  importKwh: number;
  exportKwh: number;
  curtailedKwh: number;
  /** Ztráty baterie. */
  lossKwh: number;
  socStartKwh: number;
  socEndKwh: number;
  peakImportKw: number;
  /** Podíl výroby spotřebovaný doma a podíl spotřeby krytý bez sítě, %. */
  selfUsePct: number | null;
  selfSufficiencyPct: number | null;
  loads: { id: string; kwh: number; missingKwh: number }[];
  /** Při výpadku: neobsloužená energie zálohovaných spotřebičů. */
  unservedKwh: number;
  issues: EnergyIssue[];
}

const inWindow = (hour: number, from: number, to: number) =>
  from === to || (from < to ? hour >= from && hour < to : hour >= from || hour < to);
/** Zbývající hodiny okna od času `hour`. */
const leftInWindow = (hour: number, from: number, to: number) =>
  !inWindow(hour, from, to) ? 0 : from === to ? 24 - hour : (((to - hour) % 24) + 24) % 24;

/** Výroba po krocích, kW na straně AC. */
export function pvPower(set: EnergySettings, day: EnergyDay): number[] {
  const n = dayOfYear(day.month, day.day);
  return Array.from({ length: STEPS }, (_, i) => {
    const hour = (i + 0.5) * STEP_H;
    const dc = day.pvKw
      ? day.pvKw[Math.floor(hour)]!
      : (set.pv ?? []).reduce(
          (s, f) =>
            s +
            (f.kwp * (clearSky(set.latitude ?? 0, n, hour, f) / 1000) * (100 - f.lossPct)) / 100,
          0,
        ) *
        (day.skyPct / 100);
    return Math.min(dc, set.inverter?.acKw ?? Infinity);
  });
}

export function simulateDay(set: EnergySettings, day: EnergyDay): EnergyDayResult {
  const issues = new Set<EnergyIssue>();
  if (!day.pvKw && !set.pv?.length) issues.add('noPv');
  if (!day.pvKw && set.latitude === undefined) issues.add('noLatitude');
  if ((set.pv?.length || day.pvKw) && !set.inverter) issues.add('noInverter');
  const usable = !day.pvKw && set.latitude === undefined ? null : pvPower(set, day);
  const pv = usable ?? new Array<number>(STEPS).fill(0);
  const battery = set.battery;
  const capacity = battery?.usableKwh ?? 0;
  // ztráta cyklu se dělí mezi nabíjení a vybíjení
  const eta = Math.sqrt((battery?.roundTripPct ?? 100) / 100);
  const reserve = (capacity * (battery?.reservePct ?? 0)) / 100;
  let soc = (capacity * (day.startSocPct ?? 0)) / 100;
  const socStartKwh = soc;
  const loads = set.loads ?? [];
  const done = new Map(loads.map((l) => [l.id, 0]));
  const want = (l: EnergyLoad) => (l.kind === 'profile' ? 0 : l.kwh);
  const out: EnergyDayResult = {
    id: day.id,
    name: day.name,
    steps: [],
    pvKwh: 0,
    loadKwh: 0,
    importKwh: 0,
    exportKwh: 0,
    curtailedKwh: 0,
    lossKwh: 0,
    socStartKwh,
    socEndKwh: 0,
    peakImportKw: 0,
    selfUsePct: null,
    selfSufficiencyPct: null,
    loads: [],
    unservedKwh: 0,
    issues: [],
  };
  const importLimit = set.importKw ?? Infinity;
  const exportLimit = set.exportKw ?? Infinity;

  for (let i = 0; i < STEPS; i++) {
    const hour = i * STEP_H;
    const outage = !!day.outage && inWindow(hour, day.outage.from, day.outage.to);
    const sun = pv[i]!;
    const serve = (l: EnergyLoad, kw: number) => {
      done.set(l.id, done.get(l.id)! + kw * STEP_H);
      return kw;
    };
    let load = 0;
    for (const l of loads)
      if (l.kind === 'profile' && (!outage || l.backup))
        load += serve(l, l.hourlyKw[Math.floor(hour)]!);

    const available = (level: number) =>
      Math.min(battery?.dischargeKw ?? 0, (Math.max(0, soc - level) * eta) / STEP_H);
    // řízená spotřeba: přebytek hned, jinak nejpozději tak, aby se stihla do konce okna
    for (const l of [...loads].sort((a, b) => order(a) - order(b))) {
      if (l.kind === 'profile' || (outage && !l.backup)) continue;
      const left = want(l) - done.get(l.id)!;
      const hours = leftInWindow(hour, l.from, l.to);
      if (left <= 1e-9 || hours <= 0) continue;
      const need = left / STEP_H;
      const surplus = Math.max(0, sun - load);
      // omezení hlavním jističem nebo zálohou: ubere řízená spotřeba, ne domácnost
      const headroom = Math.max(
        0,
        (outage ? Math.min(set.inverter?.backupKw ?? 0, sun + available(0)) : importLimit + sun) -
          load,
      );
      const must = left > Math.min(l.maxKw, headroom) * (hours - STEP_H) + 1e-9;
      let kw = 0;
      if (l.control === 'direct' || must) kw = l.maxKw;
      else if (surplus >= l.minKw) kw = Math.min(l.maxKw, surplus);
      if (kw > headroom) kw = headroom >= l.minKw ? headroom : 0;
      kw = Math.min(kw, need);
      if (kw > 0) load += serve(l, kw);
    }

    const room = () => Math.min(battery?.chargeKw ?? 0, Math.max(0, capacity - soc) / eta / STEP_H);
    let batteryKw: number;
    let gridKw = 0;
    let curtailedKw = 0;
    let served = load;
    const net = sun - load;
    if (net >= 0) {
      batteryKw = -Math.min(net, room());
      const rest = net + batteryKw;
      gridKw = outage ? 0 : -Math.min(rest, exportLimit);
      curtailedKw = rest + gridKw;
    } else if (outage) {
      // ostrovní provoz: zásoba pro výpadek se smí vybít, výkon omezí záložní výstup
      const limit = Math.min(load, set.inverter?.backupKw ?? 0);
      batteryKw = Math.min(Math.max(0, limit - sun), available(0));
      served = Math.min(limit, sun + batteryKw);
      curtailedKw = Math.max(0, sun + batteryKw - served);
      out.unservedKwh += (load - served) * STEP_H;
    } else {
      batteryKw = Math.min(-net, available(reserve));
      gridKw = -net - batteryKw;
    }
    if (outage && net >= 0) {
      const limit = set.inverter?.backupKw ?? 0;
      if (load > limit) {
        out.unservedKwh += (load - limit) * STEP_H;
        curtailedKw += load - limit;
        served = limit;
      }
    }
    if (batteryKw > 0) {
      const taken = (batteryKw * STEP_H) / eta;
      soc -= taken;
      out.lossKwh += taken - batteryKw * STEP_H;
    } else {
      const stored = -batteryKw * STEP_H * eta;
      soc += stored;
      out.lossKwh += -batteryKw * STEP_H - stored;
    }
    out.steps.push({
      hour,
      pvKw: sun,
      loadKw: served,
      batteryKw,
      gridKw,
      curtailedKw,
      socKwh: soc,
    });
    out.pvKwh += sun * STEP_H;
    out.loadKwh += served * STEP_H;
    out.importKwh += Math.max(0, gridKw) * STEP_H;
    out.exportKwh += Math.max(0, -gridKw) * STEP_H;
    out.curtailedKwh += curtailedKw * STEP_H;
    out.peakImportKw = Math.max(out.peakImportKw, gridKw);
  }
  out.socEndKwh = soc;
  out.loads = loads.map((l) => ({
    id: l.id,
    kwh: done.get(l.id)!,
    missingKwh: Math.max(0, want(l) - done.get(l.id)!),
  }));
  if (out.pvKwh > 0)
    out.selfUsePct = (100 * (out.pvKwh - out.exportKwh - out.curtailedKwh)) / out.pvKwh;
  if (out.loadKwh > 0)
    out.selfSufficiencyPct = Math.max(0, 100 * (1 - out.importKwh / out.loadKwh));
  if (out.peakImportKw > importLimit + 1e-6) issues.add('gridOver');
  if (out.loads.some((l) => l.missingKwh > 0.01)) issues.add('notDelivered');
  if (out.unservedKwh > 0.01) issues.add('backupShort');
  out.issues = [...issues];
  return out;
}
/** Spotřebič bez řízení má přednost, auto bere až zbytek. */
const order = (l: EnergyLoad) =>
  l.kind === 'profile' ? 0 : l.control === 'direct' ? 1 : l.kind === 'ev' ? 3 : 2;

export const energyReport = (p: Project): EnergyDayResult[] =>
  (p.energy?.days ?? []).map((day) => simulateDay(p.energy!, day));

const hour = z.number().min(0).max(24);
const kw = z.number().nonnegative().max(1000);
const key = z.string().min(1);
const controlled = {
  id: key,
  name: z.string(),
  backup: z.boolean(),
  kwh: z.number().nonnegative().max(1000),
  minKw: kw,
  maxKw: kw.positive(),
  from: hour,
  to: hour,
  control: z.enum(['direct', 'surplus']),
};
export const energySettingsSchema = z.strictObject({
  latitude: z.number().min(-66).max(66).optional(),
  source: z.string().optional(),
  pv: z
    .array(
      z.strictObject({
        id: key,
        name: z.string(),
        kwp: z.number().positive().max(1000),
        tiltDeg: z.number().min(0).max(90),
        azimuthDeg: z.number().min(-180).max(180),
        lossPct: z.number().min(0).max(100),
      }),
    )
    .optional(),
  inverter: z.strictObject({ acKw: kw.positive(), backupKw: kw.optional() }).optional(),
  battery: z
    .strictObject({
      usableKwh: z.number().positive().max(10000),
      chargeKw: kw,
      dischargeKw: kw,
      roundTripPct: z.number().positive().max(100),
      reservePct: z.number().min(0).max(100),
    })
    .optional(),
  importKw: kw.positive().optional(),
  exportKw: kw.optional(),
  loads: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('profile'),
          id: key,
          name: z.string(),
          backup: z.boolean(),
          hourlyKw: z.array(kw).length(24),
        }),
        z.strictObject({ kind: z.literal('appliance'), ...controlled }),
        z.strictObject({ kind: z.literal('ev'), ...controlled }),
      ]),
    )
    .optional(),
  days: z
    .array(
      z.strictObject({
        id: key,
        name: z.string(),
        month: z.int().min(1).max(12),
        day: z.int().min(1).max(31),
        skyPct: z.number().min(0).max(100),
        pvKw: z.array(kw).length(24).optional(),
        startSocPct: z.number().min(0).max(100).optional(),
        outage: z.strictObject({ from: hour, to: hour }).optional(),
      }),
    )
    .max(12)
    .optional(),
});

/** Energetický model stavby; nahradí předchozí zadání. */
export const setEnergy = defineCommand<{ energy: EnergySettings | null }>(
  'project.setEnergy',
  (d, { energy }) => {
    if (energy === null) {
      delete d.energy;
      return;
    }
    if (!energySettingsSchema.safeParse(energy).success)
      throw new CommandError('Zkontrolujte hodnoty energetického modelu.');
    for (const list of [energy.pv, energy.loads, energy.days])
      if (new Set(list?.map((x) => x.id)).size !== (list?.length ?? 0))
        throw new CommandError('Položky energetického modelu mají stejné ID.');
    if (energy.loads?.some((l) => l.kind !== 'profile' && l.minKw > l.maxKw))
      throw new CommandError('Nejmenší výkon nemůže být větší než největší.');
    d.energy = structuredClone(energy);
  },
  z.strictObject({ energy: energySettingsSchema.nullable() }),
);
