import {
  type CableInsulation,
  type CableSizingOverrides,
  type CableSizingPatch,
  type CableSizingSettings,
  type RouteLaying,
  type ConductorMaterial,
  CommandError,
  DEFAULT_CABLE_SIZING,
  type Id,
  type PanelDevice,
  type Project,
  cableSizingPatch,
  cableSizingSchema,
  temperatureFactor,
  connectionOfDevice,
  defineCommand,
  isAssemblyBridge,
} from '@ed/core';
import { type Finding, type FindingSeverity, type RulesProfile, ruleParam } from '@ed/rules';
import {
  cableTerminal,
  childrenIndex,
  isExtraLowVoltage,
  ledChannelCount,
  panelByDevice,
  panelFeeder,
} from './connections';
import { type ItemOf, conductorSectionMm2, devicePowerW, ledLoad, ledSizing } from './led';
import { devicePhase } from './panel/circuits';
import { channelBreaker } from './panel/supply';
import type { CableRow } from './routing/table';
import { circuitAt } from './wiring-commands';

/**
 * Dimenzování kabelů: úbytek napětí po úsecích od hlavního rozvaděče a koordinace Ib ≤ In ≤ Iz.
 *
 * Úbytek podle ČSN 33 2130 ed. 4, opravy 1 (4/2025), přílohy E: jednofázově 2·L·P/(γ·S·Uf) nebo
 * 2·L·I·cosφ/(γ·S), trojfázově L·P/(γ·S·Us) nebo √3·L·I·cosφ/(γ·S). Mez je
 * v profilu pravidel zvlášť pro osvětlení, dovolené proudy a součinitele v `DEFAULT_CABLE_SIZING`;
 * uživatel je může změnit. Chybí-li podklad, výsledek je „nelze posoudit“, nic se nedosazuje.
 */

/** Konduktivita S·m/mm² z poznámky v příloze E. */
export const NORM_CONDUCTIVITY: Record<ConductorMaterial, number> = { Cu: 56.0533, Al: 34.7947 };
export const DROP_SOURCE = 'ČSN 33 2130 ed. 4, oprava 1, příloha E';

/** Platné podklady: změny v projektu přes výchozí. K vlastním tabulkám výchozí zdroj nepatří. */
export function cableSizingSettings(p: Project): CableSizingSettings {
  const own = p.cableSizing ?? {};
  const s = { ...DEFAULT_CABLE_SIZING, ...own } as CableSizingSettings;
  const replaced = !!(own.ampacity || own.grouping);
  return replaced && own.source === undefined ? { ...s, source: null } : s;
}

export type SizingGap =
  | 'circuit'
  /** Údaje chybí u kabelů blíž k rozvaděči (`drop.upstream`), ne u tohoto. */
  | 'upstream'
  | 'feed'
  | 'length'
  | 'height'
  | 'section'
  | 'material'
  | 'phase'
  | 'phaseSplit'
  | 'load'
  | 'rating'
  | 'powerFactor'
  | 'limit'
  | 'laying'
  | 'method'
  | 'ampacity'
  | 'temperature'
  | 'grouping'
  | 'groupingFactor';
export type SizingStatus = 'ok' | 'over' | 'unknown';

export interface CableSizingRow {
  /** Orientační kandidát pro daný úsek, pouze podle zatížitelnosti a úbytku. */
  candidate?: { sectionMm2: number; izA: number; totalDropPct: number };
  id: string;
  deviceId: Id;
  circuit: string;
  /** Síťový kabel, přívod podružného rozvaděče, nebo kabel LED na malé napětí. */
  kind: 'mains' | 'feeder' | 'led';
  cableType: string | null;
  /** Vstupy výpočtu; null = neznámé. */
  lengthM: number | null;
  sectionMm2: number | null;
  material: ConductorMaterial | null;
  insulation: CableInsulation | null;
  conductivity: number | null;
  phases: 1 | 3 | null;
  voltageV: number | null;
  powerW: number | null;
  /** Odkud je zatížení: součet příkonů, nebo jmenovitý proud jističe. */
  basis: 'power' | 'breaker' | null;
  powerFactor: number | null;
  ibA: number | null;
  inA: number | null;
  drop: {
    /** Null = ovladač LED, úbytek se hodnotí u pásku. */
    status: SizingStatus | null;
    /** Úbytek jen v tomto kabelu. */
    segmentV: number | null;
    segmentPct: number | null;
    /** Podíl přívodů podružných rozvaděčů. */
    feederPct: number | null;
    /** Celkem od hlavního rozvaděče, u LED od zdroje. */
    totalPct: number | null;
    maxPct: number | null;
    missing: SizingGap[];
    /** Předřazené kabely, u kterých údaje chybí. */
    upstream: string[];
  };
  load: {
    /** U LED jen Ib ≤ Iz, jištění na malém napětí hodnotí kontroly pojistek. */
    status: SizingStatus;
    izA: number | null;
    /** Rozhodující úsek: způsob uložení, hodnota z tabulky a součinitele. */
    laying: string | null;
    method: string | null;
    tableA: number | null;
    temperatureFactor: number | null;
    circuits: number | null;
    groupingFactor: number | null;
    missing: SizingGap[];
  };
}

export interface CableSizingReport {
  source: string;
  settings: CableSizingSettings;
  rows: CableSizingRow[];
}

export interface CableSizingOptions {
  itemOf: ItemOf;
  profile: RulesProfile;
  cables: readonly CableRow[];
}

const PVC = 'PVC' as const;
const XLPE = 'XLPE' as const;
/** Materiál jádra a izolace z označení běžných kabelů; null = neznámé označení. */
export function cableMake(
  type: string | null,
): { material: ConductorMaterial; insulation: CableInsulation } | null {
  const t = (type ?? '').trim().toUpperCase();
  if (/^(1-)?(CYKY|CYSY|CYLY|NYM|NYY|H0[357]VV?-)/.test(t))
    return { material: 'Cu', insulation: PVC };
  if (/^(1-)?(AYKY|NAYY)/.test(t)) return { material: 'Al', insulation: PVC };
  if (/^(1-)?(CXKE|CXKH|N2XH|N2XY)/.test(t)) return { material: 'Cu', insulation: XLPE };
  if (/^(1-)?(AXKE|NA2XY)/.test(t)) return { material: 'Al', insulation: XLPE };
  return null;
}

/** Počet žil z označení (`CYKY-J 5×6`). */
const coreCount = (type: string | null) => {
  const m = type?.match(/(\d+)\s*[x×G]\s*\d/i);
  return m ? Number(m[1]) : null;
};

/** Jmenovité sdružené napětí: k 230 V patří 400 V. */
export const lineVoltage = (phaseV: number) => (phaseV === 230 ? 400 : Math.sqrt(3) * phaseV);

/** Úbytek ve voltech podle přílohy E; zátěž příkonem, nebo proudem a účiníkem. */
export function voltageDropV(v: {
  lengthM: number;
  sectionMm2: number;
  conductivity: number;
  phases: 1 | 3;
  voltageV: number;
  load: { powerW: number } | { currentA: number; powerFactor: number };
}): number {
  const conductor = v.lengthM / (v.conductivity * v.sectionMm2);
  if ('powerW' in v.load)
    return ((v.phases === 1 ? 2 : 1) * conductor * v.load.powerW) / v.voltageV;
  const k = v.phases === 1 ? 2 : Math.sqrt(3);
  return k * conductor * v.load.currentA * v.load.powerFactor;
}

/** Jistič, který kabel prvku chrání; u aktoru přístroj, který jistí jeho kanál. */
export function cableGuard(p: Project, deviceId: Id): PanelDevice | null {
  const t = cableTerminal(p, deviceId);
  const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
  if (!pd || !t) return null;
  return pd.kind === 'knxActuator' ? channelBreaker(p, pd, t.channel) : pd;
}

const EPS = 1e-9;
const uniq = <T>(xs: T[]) => [...new Set(xs)];

export function cableSizing(p: Project, opts: CableSizingOptions): CableSizingReport {
  const { itemOf } = opts;
  const set = cableSizingSettings(p);
  const limit = (key: string) => {
    const v = ruleParam(opts.profile, p.rulesOverrides, 'CABLE.VOLTAGE_DROP', key);
    return typeof v === 'number' ? v : null;
  };
  const maxOther = limit('maxDropPct');
  const maxLighting = limit('maxDropPctLighting');
  const power = opts.cables.filter((c) => c.kind === 'power');
  const byDevice = new Map(power.map((c) => [c.deviceId, c]));
  const index = childrenIndex(p);
  const item = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '');

  // silové kabely na každém úseku trasy
  const onEdge = new Map<Id, number>();
  for (const c of power)
    for (const e of new Set(c.segments?.flatMap((s) => s.edgeId ?? []) ?? []))
      onEdge.set(e, (onEdge.get(e) ?? 0) + 1);

  /** Příkon prvku a všeho za ním na síťovém napětí. */
  const demand = (from: Id) => {
    const out = { watts: 0, unknown: false, uneven: false, panel: false, lighting: false };
    const seen = new Set<Id>();
    const queue = [from];
    for (let id = queue.pop(); id; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const it = item(id);
      if (panelByDevice(p, id)) {
        out.panel = true;
        continue;
      }
      const supply = it?.led?.role === 'supply';
      if (supply || it?.category === 'luminaire' || it?.electrical?.circuitKind === 'lighting')
        out.lighting = true;
      if (!supply) queue.push(...(index.get(id) ?? []));
      // spínač zátěž jen spíná
      if (it?.category === 'switch') continue;
      // zdroj odebírá nejvýš podle svého jmenovitého výkonu
      const rated = p.devices[id]?.supplyW ?? null;
      const w = supply
        ? rated && Math.max(rated, ledLoad(p, itemOf, id, index).watts)
        : devicePowerW(p, itemOf, id);
      if (w === null) out.unknown = true;
      else out.watts += w;
      if (w !== 0 && it?.electrical?.phases !== 3) out.uneven = true;
    }
    return out;
  };

  const ampacity = (
    row: CableRow,
    make: ReturnType<typeof cableMake>,
    section: number | null,
    loaded: number | null,
  ) => {
    const missing: SizingGap[] = [];
    type Hit = Omit<CableSizingRow['load'], 'status' | 'missing'>;
    let best: Hit | null = null;
    if (!make) missing.push('material');
    if (section === null) missing.push('section');
    if (loaded === null) missing.push('phase');
    const { ambientC } = set.temperature;
    const kT = make
      ? (set.temperature[make.insulation] ??
        (ambientC === null ? null : temperatureFactor(ambientC, make.insulation)))
      : null;
    if (make && kT === null) missing.push('temperature');
    const parts = (row.segments ?? []).filter((s) => s.laying !== 'frame');
    if (!parts.length) missing.push('laying');
    for (const s of parts) {
      if (s.laying === 'unknown' || s.laying === 'frame') {
        missing.push('laying');
        continue;
      }
      const method = set.methods[s.laying as RouteLaying];
      if (!method) missing.push('method');
      const circuits = s.edgeId ? (onEdge.get(s.edgeId) ?? 1) : set.offRouteCircuits;
      if (circuits === null) missing.push('grouping');
      // mezi řádky tabulky platí nejbližší vyšší počet (menší součinitel)
      const kG =
        circuits === null
          ? null
          : circuits === 1
            ? 1
            : ([...set.grouping]
                .sort((a, b) => a.circuits - b.circuits || a.factor - b.factor)
                .find((g) => g.circuits >= circuits)?.factor ?? null);
      if (circuits !== null && kG === null) missing.push('groupingFactor');
      if (!method || !make || section === null || loaded === null) continue;
      const table = set.ampacity
        .filter(
          (r) =>
            r.method === method &&
            r.material === make.material &&
            r.insulation === make.insulation &&
            r.loadedCores === loaded &&
            r.sectionMm2 === section,
        )
        .map((r) => r.izA);
      if (!table.length) {
        missing.push('ampacity');
        continue;
      }
      if (kT === null || kG === null) continue;
      const tableA = Math.min(...table);
      const izA = tableA * kT * kG;
      if (!best || izA < best.izA!)
        best = {
          izA,
          laying: s.laying,
          method,
          tableA,
          temperatureFactor: kT,
          circuits,
          groupingFactor: kG,
        };
    }
    const none: Hit = {
      izA: null,
      laying: null,
      method: null,
      tableA: null,
      temperatureFactor: null,
      circuits: null,
      groupingFactor: null,
    };
    return { hit: best ?? none, missing };
  };

  const loadStatus = (
    iz: number | null,
    ib: number | null,
    inA: number | null,
    missing: SizingGap[],
  ): SizingStatus => {
    const above = (a: number | null, b: number | null) => a !== null && b !== null && a > b + EPS;
    if (above(inA, iz) || above(ib, iz) || above(ib, inA)) return 'over';
    return missing.length ? 'unknown' : 'ok';
  };

  const mains = (row: CableRow): CableSizingRow => {
    const id = row.deviceId;
    const feeder = !!panelByDevice(p, id);
    const common: SizingGap[] = [];
    const t = cableTerminal(p, id);
    const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
    const guard = cableGuard(p, id);
    if (!pd) common.push(feeder ? 'feed' : 'circuit');
    const inA = guard?.ratedCurrentA ?? null;

    const phase =
      pd && t
        ? (circuitAt(p, pd.id, t.channel)?.phase ??
          (guard && (circuitAt(p, guard.id, 1)?.phase ?? devicePhase(p, guard))))
        : null;
    const cores = coreCount(row.cableType);
    let phases: 1 | 3 | null = null;
    if (phase === '3f' || (guard?.poles ?? 0) >= 3)
      phases = cores === null ? null : cores >= 4 ? 3 : 1;
    else if (phase || guard?.poles === 1 || guard?.poles === 2) phases = 1;

    const voltageV = phases === null ? null : phases === 3 ? lineVoltage(p.voltageV) : p.voltageV;
    const sectionMm2 = conductorSectionMm2(row.cableType);
    const make = cableMake(row.cableType);
    const conductivity = make
      ? (set.conductivity[make.material] ?? NORM_CONDUCTIVITY[make.material])
      : null;
    const lengthM = row.lengthMm === null ? null : row.lengthMm / 1000;

    // zátěž: příkony; přívod rozvaděče a (na přání) neznámý příkon jmenovitým proudem jističe
    const d = demand(id);
    const loadGaps: SizingGap[] = [];
    let basis: CableSizingRow['basis'] = null;
    if (feeder || d.panel) basis = 'breaker';
    else if (!d.unknown && !(phases === 3 && d.uneven)) basis = 'power';
    else if (set.unknownLoad === 'breaker') basis = 'breaker';
    else loadGaps.push(d.unknown ? 'load' : 'phaseSplit');
    if (basis === 'breaker' && inA === null) {
      basis = null;
      loadGaps.push('rating');
    }
    const powerW = basis === 'power' ? d.watts : null;

    const dropGaps = [...common, ...loadGaps];
    if (lengthM === null) dropGaps.push('length');
    if (row.findings.includes('heightUnknown')) dropGaps.push('height');
    if (sectionMm2 === null) dropGaps.push('section');
    if (conductivity === null) dropGaps.push('material');
    if (phases === null) dropGaps.push('phase');
    const segmentV =
      !dropGaps.length &&
      lengthM !== null &&
      sectionMm2 !== null &&
      conductivity !== null &&
      phases !== null &&
      voltageV !== null
        ? voltageDropV({
            lengthM,
            sectionMm2,
            conductivity,
            phases,
            voltageV,
            // bez zadaného účiníku 1: nejvyšší úbytek, jaký vzorec pro daný proud dá
            load:
              powerW !== null ? { powerW } : { currentA: inA!, powerFactor: set.powerFactor ?? 1 },
          })
        : null;

    let ibA: number | null = null;
    const ibGaps = [...common, ...loadGaps];
    if (basis === 'breaker') ibA = inA;
    else if (powerW === 0) ibA = 0;
    else if (powerW !== null && phases !== null && voltageV !== null) {
      if (set.powerFactor === null) ibGaps.push('powerFactor');
      else ibA = powerW / ((phases === 3 ? Math.sqrt(3) : 1) * voltageV * set.powerFactor);
    }
    const iz = ampacity(row, make, sectionMm2, phases === null ? null : phases === 3 ? 3 : 2);
    const loadMissing = uniq([
      ...ibGaps,
      ...(inA === null ? (['rating'] as const) : []),
      ...iz.missing,
    ]);
    return {
      id: row.id,
      deviceId: id,
      circuit: row.circuit,
      kind: feeder ? 'feeder' : 'mains',
      cableType: row.cableType,
      lengthM,
      sectionMm2,
      material: make?.material ?? null,
      insulation: make?.insulation ?? null,
      conductivity,
      phases,
      voltageV,
      powerW,
      basis,
      powerFactor: set.powerFactor,
      ibA,
      inA,
      drop: {
        status: 'unknown',
        segmentV,
        segmentPct: segmentV === null || !voltageV ? null : (segmentV / voltageV) * 100,
        feederPct: null,
        totalPct: null,
        // úsek, na kterém visí i osvětlení, má jeho přísnější mez
        maxPct: d.lighting ? maxLighting : maxOther,
        missing: uniq(dropGaps),
        upstream: [],
      },
      load: {
        ...iz.hit,
        status: loadStatus(iz.hit.izA, ibA, inA, loadMissing),
        missing: loadMissing,
      },
    };
  };

  const led = (row: CableRow): CableSizingRow => {
    const id = row.deviceId;
    const it = item(id);
    const strip = it?.led?.role === 'strip';
    const size = strip ? ledSizing(p, itemOf, (x) => byDevice.get(x), id) : null;
    const demandLed = ledLoad(p, itemOf, id, index);
    let voltageV = it?.led?.voltageV ?? null;
    // ovladač přebírá napětí pásku za sebou
    const queue = [...(index.get(id) ?? [])];
    const seen = new Set<Id>();
    for (let x = queue.pop(); x && voltageV === null; x = queue.pop()) {
      if (seen.has(x)) continue;
      seen.add(x);
      voltageV = item(x)?.led?.voltageV ?? null;
      queue.push(...(index.get(x) ?? []));
    }
    const known = demandLed.strips > 0 && !demandLed.unknown && voltageV !== null;
    const ibA = known ? demandLed.watts / voltageV! : null;
    const sectionMm2 = conductorSectionMm2(row.cableType);
    const make = cableMake(row.cableType);
    const iz = ampacity(row, make, sectionMm2, strip ? ledChannelCount(it) + 1 : 2);
    const loadMissing = uniq([...(known ? [] : (['load'] as const)), ...iz.missing]);
    const max = p.ledMaxDropPct ?? null;
    const total = size?.chosenPct ?? null;
    const dropGaps: SizingGap[] = [];
    if (strip && total === null) {
      if (size?.gaps.includes('cable')) dropGaps.push('length');
      if (size?.gaps.includes('power')) dropGaps.push('load');
      if (!dropGaps.length) dropGaps.push('section');
    }
    if (strip && max === null) dropGaps.push('limit');
    return {
      id: row.id,
      deviceId: id,
      circuit: row.circuit,
      kind: 'led',
      cableType: row.cableType,
      lengthM: row.lengthMm === null ? null : row.lengthMm / 1000,
      sectionMm2,
      material: make?.material ?? null,
      insulation: make?.insulation ?? null,
      conductivity: null,
      phases: null,
      voltageV,
      powerW: known ? demandLed.watts : null,
      basis: known ? 'power' : null,
      powerFactor: null,
      ibA,
      inA: null,
      drop: {
        status: !strip
          ? null
          : total !== null && max !== null && total > max + EPS
            ? 'over'
            : dropGaps.length
              ? 'unknown'
              : 'ok',
        segmentV: null,
        segmentPct: null,
        feederPct: null,
        totalPct: total,
        maxPct: max,
        missing: dropGaps,
        upstream: [],
      },
      load: {
        ...iz.hit,
        status: loadStatus(iz.hit.izA, ibA, null, loadMissing),
        missing: loadMissing,
      },
    };
  };

  const rows = power.map((c) => (isExtraLowVoltage(item(c.deviceId)) ? led(c) : mains(c)));
  const own = new Map(rows.map((r) => [r.deviceId, r]));

  // součet od hlavního rozvaděče: úseky obvodu a přívody rozvaděčů nad ním
  interface Sum {
    circuit: number;
    feeder: number;
    known: boolean;
    /** Chybí jasná cesta k hlavnímu rozvaděči. */
    path: SizingGap[];
    /** Kabely s chybějícími údaji od rozvaděče až sem. */
    gaps: string[];
  }
  const roots = Object.values(p.panels).filter(
    (x) => !panelFeeder(p, x.deviceId) && !connectionOfDevice(p, x.deviceId),
  );
  const memo = new Map<Id, Sum>();
  const visiting = new Set<Id>();
  const gap = (g: SizingGap): Sum => ({
    circuit: 0,
    feeder: 0,
    known: false,
    path: [g],
    gaps: [],
  });
  const toPanel = (panelId: Id | undefined): Sum => {
    const panel = panelId ? p.panels[panelId] : undefined;
    if (!panel) return gap('circuit');
    // víc rozvaděčů bez přívodu: není jisté, který je hlavní
    if (roots.includes(panel))
      return roots.length > 1
        ? gap('feed')
        : { circuit: 0, feeder: 0, known: true, path: [], gaps: [] };
    const s = sumAt(panel.deviceId);
    return { ...s, circuit: 0, feeder: s.circuit + s.feeder };
  };
  const sumAt = (id: Id): Sum => {
    const done = memo.get(id);
    if (done) return done;
    if (visiting.has(id)) return gap('feed');
    visiting.add(id);
    const link = connectionOfDevice(p, id);
    const above: Sum = link
      ? link.to.kind === 'device'
        ? sumAt(link.to.deviceId)
        : toPanel(p.panelDevices[link.to.panelDeviceId]?.panelId)
      : toPanel(panelFeeder(p, id)?.parent.id);
    const row = own.get(id);
    // propojka v rámečku nemá vlastní kabel
    const bridge = !row && !!link && isAssemblyBridge(p, link);
    const pct = bridge ? 0 : (row?.drop.segmentPct ?? null);
    const s: Sum = {
      circuit: above.circuit + (pct ?? 0),
      feeder: above.feeder,
      known: above.known && pct !== null,
      path: above.path,
      gaps: [
        ...above.gaps,
        ...(bridge || (row && !row.drop.missing.length)
          ? []
          : [row?.id ?? p.devices[id]?.label ?? id]),
      ],
    };
    visiting.delete(id);
    memo.set(id, s);
    return s;
  };
  // nejdřív všechny součty: čtou `missing` jednotlivých úseků
  const sums = rows.map((r) => (r.kind === 'led' ? null : sumAt(r.deviceId)));
  const result = rows.map((r, i): CableSizingRow => {
    const s = sums[i];
    if (!s) return r;
    const total = s.circuit + s.feeder;
    const { maxPct } = r.drop;
    const upstream = s.gaps.filter((id) => id !== r.id);
    const missing = uniq<SizingGap>([
      ...s.path,
      ...r.drop.missing,
      ...(upstream.length ? (['upstream'] as const) : []),
      ...(maxPct === null ? (['limit'] as const) : []),
    ]);
    return {
      ...r,
      drop: {
        ...r.drop,
        feederPct: s.known ? s.feeder : null,
        totalPct: s.known ? total : null,
        // i neúplný součet nad mezí je překročení
        status:
          maxPct !== null && total > maxPct + EPS ? 'over' : missing.length ? 'unknown' : 'ok',
        missing,
        upstream,
      },
    };
  });
  // Při stejném materiálu, příkonu a délce je odpor podle použitého
  // modelu nepřímo úměrný průřezu. Předřazené úseky se nemění.
  const sections = [...new Set(set.ampacity.map((v) => v.sectionMm2))].sort((a, b) => a - b);
  for (const r of result) {
    if (
      r.kind === 'led' ||
      (r.drop.status !== 'over' && r.load.status !== 'over') ||
      r.load.missing.length ||
      r.drop.missing.length
    )
      continue;
    const { sectionMm2, phases, ibA, inA } = r;
    const { segmentPct, totalPct, maxPct } = r.drop;
    const row = byDevice.get(r.deviceId);
    if (
      !row ||
      sectionMm2 === null ||
      phases === null ||
      ibA === null ||
      inA === null ||
      ibA > inA ||
      segmentPct === null ||
      totalPct === null ||
      maxPct === null
    )
      continue;
    for (const section of sections) {
      if (section <= sectionMm2) continue;
      const totalDropPct = totalPct - segmentPct + (segmentPct * sectionMm2) / section;
      if (totalDropPct > maxPct + EPS) continue;
      const resultIz = ampacity(row, cableMake(row.cableType), section, phases === 3 ? 3 : 2);
      const izA = resultIz.hit.izA;
      if (resultIz.missing.length || izA === null || izA < inA) continue;
      r.candidate = { sectionMm2: section, izA, totalDropPct };
      break;
    }
  }
  return { source: DROP_SOURCE, settings: set, rows: result };
}

const num = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');

/** Nálezy z dimenzování; `severity` null = podle profilu. */
export function sizingFindings(
  report: CableSizingReport,
): (Omit<Finding, 'severity'> & { severity: FindingSeverity | null })[] {
  const out: ReturnType<typeof sizingFindings> = [];
  const mains = report.rows.filter((r) => r.kind !== 'led');
  // úbytek roste podél obvodu, stačí nejhorší místo každého obvodu
  const worst = new Map<string, CableSizingRow>();
  for (const r of report.rows) {
    if (r.drop.status !== 'over') continue;
    const key = r.kind === 'led' ? r.deviceId : r.circuit;
    const seen = worst.get(key);
    if (!seen || (r.drop.totalPct ?? 0) > (seen.drop.totalPct ?? 0)) worst.set(key, r);
  }
  for (const r of worst.values())
    out.push({
      ruleId: r.kind === 'led' ? 'LED' : 'CABLE.VOLTAGE_DROP',
      severity: r.kind === 'led' ? 'warning' : null,
      code: r.drop.totalPct === null ? 'voltageDropOverPartial' : 'voltageDropOver',
      params: {
        label: r.id,
        pct: r.drop.totalPct === null ? '' : num(r.drop.totalPct),
        max: num(r.drop.maxPct!),
      },
      entity: { kind: 'device', id: r.deviceId },
    });
  const overloaded = new Set<string>();
  for (const r of report.rows) {
    if (r.load.status !== 'over') continue;
    const { izA } = r.load;
    const top = Math.max(r.inA ?? 0, r.ibA ?? 0);
    if (izA !== null && top > izA + EPS)
      out.push({
        ruleId: 'CABLE.COORDINATION',
        severity: null,
        code: 'cableOverIz',
        params: { label: r.id, type: r.cableType ?? '?', a: num(top), iz: num(izA) },
        entity: { kind: 'device', id: r.deviceId },
      });
    if (r.ibA !== null && r.inA !== null && r.ibA > r.inA + EPS && !overloaded.has(r.circuit)) {
      overloaded.add(r.circuit);
      out.push({
        ruleId: 'CABLE.COORDINATION',
        severity: null,
        code: 'overloaded',
        params: { circuit: r.circuit },
        entity: { kind: 'device', id: r.deviceId },
      });
    }
  }
  const unknown = (ruleId: string, rows: CableSizingRow[], of: (r: CableSizingRow) => unknown) => {
    const count = rows.filter((r) => of(r) === 'unknown').length;
    if (count)
      out.push({
        ruleId,
        severity: 'info',
        code: 'sizingUnknown',
        params: { count, total: rows.length },
        entity: { kind: 'rule', ruleId },
      });
  };
  unknown('CABLE.VOLTAGE_DROP', mains, (r) => r.drop.status);
  unknown('CABLE.COORDINATION', report.rows, (r) => r.load.status);
  return out;
}

/** Podklady pro dimenzování; zadané klíče nahradí celou svou hodnotu, výchozí se neukládá. */
export const setCableSizing = defineCommand<CableSizingPatch>(
  'project.setCableSizing',
  (d, changes, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Podklady pro dimenzování zadává uživatel.');
    const next = cableSizingSchema.parse({ ...DEFAULT_CABLE_SIZING, ...d.cableSizing, ...changes });
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const own = Object.entries(next).filter(
      ([k, v]) => !same(v, DEFAULT_CABLE_SIZING[k as keyof CableSizingSettings]),
    );
    if (own.length) d.cableSizing = Object.fromEntries(own) as CableSizingOverrides;
    else delete d.cableSizing;
  },
  cableSizingPatch,
);
