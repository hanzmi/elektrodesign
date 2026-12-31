import {
  type Id,
  type PipeMedium,
  type PipeSizing,
  type Project,
  type SizingGroup,
  effectiveRouteNodes,
} from '@ed/core';
import { waterDensity, waterViscosity } from './floor-heating';
import { type EdgeResult, type ServiceReport, serviceReport } from './network';
import { flowM3s, isAir, portSpec, sizingGroup, unitsOf } from './units';

/**
 * Dimenzování potrubí vody, závlahy a vzduchu: nejmenší trubka ze zadané řady podle rychlosti a
 * tlaková ztráta cesty od zdroje ke každému konci. Počítá jen z podkladů, které uživatel zadal.
 */

export type PipeSize = NonNullable<PipeSizing['sizes']>[number];
const G = 9.81;
/** Teploty pro hustotu a viskozitu vody; vzduch 20 °C jako u tepelných ztrát. */
const COLD_C = 10;
const HOT_C = 55;
const AIR = { density: 1.2, viscosity: 1.81e-5 };

/** Součinitel tření: laminárně 64/Re, turbulentně Colebrook–White. */
export function frictionFactor(re: number, relativeRoughness: number): number {
  if (re < 2300) return 64 / re;
  let x = 8;
  for (let i = 0; i < 30; i++) x = -2 * Math.log10(relativeRoughness / 3.7 + (2.51 * x) / re);
  const turbulent = 1 / (x * x);
  // v přechodové oblasti se bere vyšší z obou
  return re < 4000 ? Math.max(64 / re, turbulent) : turbulent;
}

/** Ztráta třením na metr, Pa/m. Průtok v jednotkách média. */
export function lossPerMetre(
  medium: PipeMedium,
  flow: number,
  boreMm: number,
  roughnessMm: number,
): number {
  if (flow <= 0) return 0;
  const t = medium === 'hot' ? HOT_C : COLD_C;
  const { density, viscosity } = isAir(medium)
    ? AIR
    : { density: waterDensity(t), viscosity: waterViscosity(t) };
  const d = boreMm / 1000;
  const v = flowM3s(medium, flow) / ((Math.PI / 4) * d * d);
  const re = (density * v * d) / viscosity;
  return ((frictionFactor(re, roughnessMm / boreMm) / d) * density * v * v) / 2;
}
export const velocityIn = (medium: PipeMedium, flow: number, boreMm: number) =>
  flowM3s(medium, flow) / ((Math.PI / 4) * (boreMm / 1000) ** 2);

export type RouteSizingState =
  /** Průtok nejde určit. */
  | 'noFlow'
  /** Chybí řada trubek nebo rychlost. */
  | 'noInput'
  /** Nestačí ani největší trubka řady. */
  | 'tooBig'
  /** Trasa zatím nemá vnitřní průměr. */
  | 'missing'
  /** Rychlost je nad zadanou. */
  | 'small'
  /** Stačila by menší trubka. */
  | 'larger'
  | 'ok';
export interface RouteSizing {
  routeId: Id;
  medium: PipeMedium;
  group: SizingGroup;
  /** Nejvyšší výpočtový průtok trasy. */
  design: number | null;
  current: { outerMm: number | null; boreMm: number | null };
  velocity: number | null;
  proposed: PipeSize | null;
  proposedMs: number | null;
  state: RouteSizingState;
  /** Trasa má zamčený úsek, návrh ji nemění. */
  locked: boolean;
}
export type SizingInput = Exclude<keyof PipeSizing, 'sizes' | 'maxMs' | 'source'> | 'bore';
export interface PathLoss {
  /** Koncový prvek a začátek jeho sítě. */
  unitId: Id;
  rootId: Id;
  medium: PipeMedium;
  /** Délka cesty od přípojky nebo jednotky, i přes ohřívač a ventil. */
  lengthMm: number;
  /** Ztráta potrubí s místními odpory, Pa; null = chybí podklad. */
  pipePa: number | null;
  /** Tlak na zvednutí vody k výtoku, Pa; u vzduchu 0. */
  heightPa: number;
  /** Přebytek nad potřebným tlakem u vody, Pa; null = chybí podklad. */
  sparePa: number | null;
  /** Kolik má vyústka přiškrtit proti nejdelší cestě jednotky, Pa; jen vzduch. */
  throttlePa: number | null;
  missing: SizingInput[];
}
export interface FanLoss {
  unitId: Id;
  side: 'supply' | 'extract';
  /** Ztráta nejhorší cesty venkovní i vnitřní větve s vyústkou, Pa. */
  lossPa: number | null;
  /** Rezerva proti externímu tlaku ventilátoru, Pa. */
  sparePa: number | null;
  /** Venkovní větev s mřížkou není nakreslená, ve ztrátě chybí. */
  noOutside: boolean;
}
export interface SizingReport {
  routes: RouteSizing[];
  paths: PathLoss[];
  fans: FanLoss[];
}

export function pipeSizing(p: Project, report: ServiceReport = serviceReport(p)): SizingReport {
  const set = p.serviceSettings?.sizing ?? {};
  return { routes: routeSizes(p, report), ...losses(p, report, set) };
}

function routeSizes(p: Project, report: ServiceReport): RouteSizing[] {
  const set = p.serviceSettings?.sizing ?? {};
  const locked = new Set(Object.values(p.routeEdges).flatMap((e) => (e.locked ? [e.routeId] : [])));
  const byRoute = new Map<Id, EdgeResult[]>();
  for (const e of report.edges) byRoute.set(e.routeId, [...(byRoute.get(e.routeId) ?? []), e]);
  return [...byRoute].flatMap(([routeId, edges]): RouteSizing[] => {
    const { medium } = edges[0]!;
    const group = sizingGroup(medium);
    if (!group) return [];
    const route = p.routes[routeId]!;
    const known = edges.flatMap((e) => (e.design === null ? [] : [e.design]));
    const design = known.length ? Math.max(...known) : null;
    const { maxMs, sizes } = set[group] ?? {};
    const boreMm = route.boreMm ?? null;
    const velocity = design !== null && boreMm ? velocityIn(medium, design, boreMm) : null;
    const fits = (bore: number) => velocityIn(medium, design!, bore) <= maxMs! + 1e-9;
    const ready = design !== null && maxMs !== undefined && !!sizes?.length;
    const proposed = ready
      ? ([...sizes]
          .sort((a, b) => a.boreMm - b.boreMm || a.outerMm - b.outerMm)
          .find((x) => fits(x.boreMm)) ?? null)
      : null;
    const state: RouteSizingState =
      design === null
        ? 'noFlow'
        : !ready
          ? 'noInput'
          : !proposed
            ? 'tooBig'
            : boreMm === null
              ? 'missing'
              : !fits(boreMm)
                ? 'small'
                : boreMm > proposed.boreMm + 1e-9
                  ? 'larger'
                  : 'ok';
    return [
      {
        routeId,
        medium,
        group,
        design,
        current: { outerMm: route.diameterMm ?? null, boreMm },
        velocity,
        proposed,
        proposedMs: proposed && velocityIn(medium, design!, proposed.boreMm),
        state,
        locked: locked.has(routeId),
      },
    ];
  });
}

/** Část cesty: délka, ztráta a chybějící podklady. */
interface Leg {
  mm: number;
  pa: number | null;
  missing: Set<SizingInput>;
}

function losses(
  p: Project,
  report: ServiceReport,
  set: NonNullable<NonNullable<Project['serviceSettings']>['sizing']>,
): Pick<SizingReport, 'paths' | 'fans'> {
  const nodes = effectiveRouteNodes(p);
  const byId = new Map(report.edges.map((e) => [e.edgeId, e]));
  /** Úsek, kterým se do uzlu přitéká od kořene. */
  const inflow = new Map<string, EdgeResult>();
  for (const e of report.edges) {
    if (!e.upNode) continue;
    const { a, b } = p.routeEdges[e.edgeId]!;
    inflow.set(`${e.medium}|${e.upNode === a ? b : a}`, e);
  }
  const portOf = (unitId: Id, medium: PipeMedium) =>
    report.ports.find((x) => x.unitId === unitId && x.medium === medium);
  const elevation = (unitId: Id, medium: PipeMedium): number => {
    const u = p.units[unitId]!;
    const z = u.ports.find((x) => x.medium === medium)?.zMm;
    const node = portOf(unitId, medium)?.nodeId;
    if (z != null) return (p.floors[u.floorId]?.elevationMm ?? 0) + z;
    const n = node ? nodes[node] : undefined;
    return n ? (p.floors[n.floorId]?.elevationMm ?? 0) + n.zMm : 0;
  };

  const legOf = (parts: { e: EdgeResult; mm: number }[]): Leg => {
    const leg: Leg = { mm: 0, pa: 0, missing: new Set() };
    for (const { e, mm } of parts) {
      leg.mm += mm;
      const { roughnessMm, localFactor } = set[sizingGroup(e.medium)!] ?? {};
      const bore = p.routes[e.routeId]!.boreMm;
      if (roughnessMm === undefined) leg.missing.add('roughnessMm');
      if (localFactor === undefined) leg.missing.add('localFactor');
      if (!bore) leg.missing.add('bore');
      leg.pa =
        leg.pa === null ||
        roughnessMm === undefined ||
        localFactor === undefined ||
        !bore ||
        e.design === null
          ? null
          : leg.pa +
            (lossPerMetre(e.medium, e.design, bore, roughnessMm) * localFactor * mm) / 1000;
    }
    return leg;
  };
  const join = (a: Leg, b: Leg): Leg => ({
    mm: a.mm + b.mm,
    pa: a.pa === null || b.pa === null ? null : a.pa + b.pa,
    missing: new Set([...a.missing, ...b.missing]),
  });

  /** Cesta od koncové přípojky ke kořeni její sítě. */
  const pathOf = (unitId: Id, medium: PipeMedium): { rootId: Id; leg: Leg } | null => {
    const leaf = portOf(unitId, medium);
    if (!leaf?.nodeId) return null;
    const parts: { e: EdgeResult; mm: number }[] = [];
    let node = leaf.nodeId;
    for (;;) {
      const e = inflow.get(`${medium}|${node}`);
      if (!e?.upNode || parts.length > byId.size) break;
      parts.push({ e, mm: e.lengthMm });
      node = e.upNode;
    }
    const root = report.ports.find(
      (x) =>
        x.medium === medium &&
        x.nodeId === node &&
        portSpec(p.units[x.unitId]!.kind, medium)?.role === 'root',
    );
    if (!root) return null;
    // přípojky mají rozměr sousedního úseku
    if (parts.length) {
      parts.push({ e: parts[0]!.e, mm: leaf.stubMm }, { e: parts.at(-1)!.e, mm: root.stubMm });
    }
    return { rootId: root.unitId, leg: legOf(parts) };
  };

  const paths: PathLoss[] = [];
  for (const u of unitsOf(p))
    for (const { medium } of u.ports) {
      const group = sizingGroup(medium);
      const spec = portSpec(u.kind, medium);
      if (!group || spec?.role !== 'leaf' || (spec.auto && !isAir(medium))) continue;
      const first = pathOf(u.id, medium);
      if (!first) continue;
      let { rootId, leg } = first;
      if (group === 'air') {
        paths.push({
          unitId: u.id,
          rootId,
          medium,
          lengthMm: leg.mm,
          pipePa: leg.pa,
          heightPa: 0,
          sparePa: null,
          throttlePa: null,
          missing: [...leg.missing],
        });
        continue;
      }
      const missing = new Set<SizingInput>();
      let device = 0;
      if (p.units[rootId]!.kind !== 'waterInlet') {
        // teplá voda pokračuje studenou k ohřívači, závlaha k ventilu
        const own = set[group]?.device;
        if (own === undefined) missing.add('device');
        device = own ?? 0;
        const cold = pathOf(rootId, 'cold');
        if (!cold) continue;
        rootId = cold.rootId;
        leg = join(leg, cold.leg);
      }
      const { supply } = set.water ?? {};
      const outlet = set[group]?.outlet;
      if (supply === undefined) missing.add('supply');
      if (outlet === undefined) missing.add('outlet');
      const heightPa =
        ((elevation(u.id, medium) - elevation(rootId, 'cold')) / 1000) *
        G *
        waterDensity(medium === 'hot' ? HOT_C : COLD_C);
      paths.push({
        unitId: u.id,
        rootId,
        medium,
        lengthMm: leg.mm,
        pipePa: leg.pa,
        heightPa,
        sparePa:
          leg.pa === null || missing.size
            ? null
            : (supply! - outlet! - device) * 1000 - heightPa - leg.pa,
        throttlePa: null,
        missing: [...leg.missing, ...missing],
      });
    }

  const fans: FanLoss[] = [];
  for (const u of unitsOf(p).filter((x) => x.kind === 'ahu'))
    for (const [side, inner, outer] of [
      ['supply', 'supplyAir', 'outdoorAir'],
      ['extract', 'extractAir', 'exhaustAir'],
    ] as const) {
      const own = (m: PipeMedium) => paths.filter((x) => x.rootId === u.id && x.medium === m);
      const vents = own(inner);
      if (!vents.length) continue;
      const worst = (list: PathLoss[]) =>
        list.some((x) => x.pipePa === null) ? null : Math.max(0, ...list.map((x) => x.pipePa!));
      const main = worst(vents);
      if (main !== null) for (const x of vents) x.throttlePa = main - x.pipePa!;
      const outside = worst(own(outer));
      const { outlet, supply } = set.air ?? {};
      const lossPa =
        main === null || outside === null || outlet === undefined ? null : main + outside + outlet;
      fans.push({
        unitId: u.id,
        side,
        lossPa,
        sparePa: lossPa === null || supply === undefined ? null : supply - lossPa,
        noOutside: !own(outer).length,
      });
    }
  return { paths, fans };
}
