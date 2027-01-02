import {
  type Id,
  type PipeMedium,
  type PipeSizing,
  type Project,
  type SizingGroup,
  effectiveRouteNodes,
} from '@ed/core';
import { type EdgeResult, type ServiceReport, serviceReport, turnBetween } from './network';
import { bendZeta, changeZeta, teeZeta } from './pipe-fittings';
import { flowM3s, isAir, portSpec, sizingGroup, unitsOf } from './units';
import { waterDensity, waterViscosity } from './water';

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

/** Součinitel tření a dynamický tlak ρv²/2 v trubce. */
function flowState(medium: PipeMedium, flow: number, boreMm: number, roughnessMm: number) {
  const t = medium === 'hot' ? HOT_C : COLD_C;
  const { density, viscosity } = isAir(medium)
    ? AIR
    : { density: waterDensity(t), viscosity: waterViscosity(t) };
  const v = velocityIn(medium, flow, boreMm);
  const re = (density * v * (boreMm / 1000)) / viscosity;
  return { friction: frictionFactor(re, roughnessMm / boreMm), pa: (density * v * v) / 2 };
}
/** Ztráta třením na metr, Pa/m. Průtok v jednotkách média. */
export function lossPerMetre(
  medium: PipeMedium,
  flow: number,
  boreMm: number,
  roughnessMm: number,
): number {
  if (flow <= 0) return 0;
  const { friction, pa } = flowState(medium, flow, boreMm, roughnessMm);
  return (friction / (boreMm / 1000)) * pa;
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
export type SizingInput =
  Exclude<keyof PipeSizing, 'sizes' | 'maxMs' | 'source' | 'local'> | 'bore';
/** Odpor na cestě: koleno, odbočka, průchod kolem odbočky a změna průměru. */
export type LocalKind = 'elbow' | 'branch' | 'run' | 'reducer';
export interface LocalLoss {
  kind: LocalKind;
  count: number;
  pa: number;
}
export interface PathLoss {
  /** Koncový prvek a začátek jeho sítě. */
  unitId: Id;
  rootId: Id;
  medium: PipeMedium;
  /** Délka cesty od přípojky nebo jednotky, i přes ohřívač a ventil. */
  lengthMm: number;
  /** Ztráta potrubí s místními odpory, Pa; null = chybí podklad. */
  pipePa: number | null;
  /** Z toho místní odpory, Pa. */
  localPa: number | null;
  /** Rozpis místních odporů podle druhu; prázdný při výpočtu násobkem. */
  local: LocalLoss[];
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
  localPa: number;
  local: LocalLoss[];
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

  const joints = new Map(report.joints.map((x) => [`${x.medium}|${x.nodeId}`, x]));
  /** Rameno uzlu na cestě: úsek nebo přípojka zařízení, průtok a vnitřní průměr. */
  interface Arm {
    id: Id;
    flow: number;
    bore: number;
  }
  /** Odpory v uzlu mezi ramenem blíž kořeni a ramenem blíž konci cesty. */
  const atNode = (
    medium: PipeMedium,
    node: Id,
    up: Arm,
    down: Arm,
    own: { roughnessMm: number; bendRatio: number },
  ): LocalLoss[] => {
    const all = joints.get(`${medium}|${node}`)?.arms ?? [];
    const find = (arm: Arm) => all.find((x) => (x.edgeId ?? x.unitId) === arm.id);
    const [from, to] = [find(up), find(down)];
    if (!from || !to || up.flow <= 0 || down.flow <= 0) return [];
    const found: LocalLoss[] = [];
    // záporný součinitel znamená strhávání proudu; zisk tlaku se do cesty nepočítá
    const add = (kind: LocalKind, zeta: number, flow: number, bore: number) => {
      const { pa } = flowState(medium, flow, bore, own.roughnessMm);
      found.push({ kind, count: 1, pa: Math.max(0, zeta) * pa });
    };
    const turn = turnBetween(from.dir, to.dir);
    const bend = () => {
      if (turn <= 1) return;
      const { friction } = flowState(medium, down.flow, down.bore, own.roughnessMm);
      add('elbow', bendZeta(turn, own.bendRatio, friction), down.flow, down.bore);
    };
    // odtah teče od konců ke kořeni, proudy se v uzlu spojují
    const merge = medium === 'extractAir' || medium === 'outdoorAir';
    const change = () => {
      if (up.bore === down.bore) return;
      const zeta = merge ? changeZeta(down.bore, up.bore) : changeZeta(up.bore, down.bore);
      add('reducer', zeta, down.flow, Math.min(up.bore, down.bore));
    };
    const rest = all.filter((x) => x !== from && x !== to);
    if (!rest.length) {
      bend();
      change();
      return found;
    }
    // přímý směr je rameno, které se stáčí nejméně; rozdvojka do stran ho nemá
    const run = turn <= 45 && rest.every((x) => turnBetween(from.dir, x.dir) > turn + 1);
    const way = merge ? 'merge' : 'split';
    const share = Math.min(1, down.flow / up.flow);
    if (!run) {
      const angle = Math.min(90, Math.max(30, turn));
      add('branch', teeZeta(way, 'branch', share, down.bore / up.bore, angle), up.flow, up.bore);
      return found;
    }
    const side = rest.map((x) => ({
      bore: (x.edgeId && p.routes[byId.get(x.edgeId)!.routeId]!.boreMm) || up.bore,
      angle: turnBetween(from.dir, x.dir),
    }));
    const widest = side.reduce((a, b) => (b.bore > a.bore ? b : a));
    const angle = Math.min(90, Math.max(30, widest.angle));
    add('run', teeZeta(way, 'run', 1 - share, widest.bore / up.bore, angle), up.flow, up.bore);
    bend();
    change();
    return found;
  };

  const legOf = (parts: { e: EdgeResult; mm: number }[], local: LocalLoss[]): Leg => {
    const leg: Leg = { mm: 0, pa: 0, localPa: 0, local, missing: new Set() };
    for (const { e, mm } of parts) {
      leg.mm += mm;
      const {
        roughnessMm,
        localFactor,
        local: mode,
        bendRatio,
      } = set[sizingGroup(e.medium)!] ?? {};
      const factor = mode === 'fittings' ? 1 : localFactor;
      const bore = p.routes[e.routeId]!.boreMm;
      if (roughnessMm === undefined) leg.missing.add('roughnessMm');
      if (factor === undefined) leg.missing.add('localFactor');
      if (mode === 'fittings' && bendRatio === undefined) leg.missing.add('bendRatio');
      if (!bore) leg.missing.add('bore');
      if (roughnessMm === undefined || factor === undefined || !bore || e.design === null) {
        leg.pa = null;
        continue;
      }
      const friction = (lossPerMetre(e.medium, e.design, bore, roughnessMm) * mm) / 1000;
      leg.localPa += friction * (factor - 1);
      if (leg.pa !== null) leg.pa += friction * factor;
    }
    const own = leg.local.reduce((s, x) => s + x.pa, 0);
    leg.localPa += own;
    if (leg.pa !== null) leg.pa = leg.missing.size ? null : leg.pa + own;
    return leg;
  };
  const join = (a: Leg, b: Leg): Leg => ({
    mm: a.mm + b.mm,
    pa: a.pa === null || b.pa === null ? null : a.pa + b.pa,
    localPa: a.localPa + b.localPa,
    local: [...a.local, ...b.local],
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
    const { local: mode, roughnessMm, bendRatio } = set[sizingGroup(medium)!] ?? {};
    const local: LocalLoss[] = [];
    if (mode === 'fittings' && roughnessMm !== undefined && bendRatio !== undefined) {
      const arms: (Arm | null)[] = parts.map(({ e }) => {
        const bore = p.routes[e.routeId]!.boreMm;
        return bore && e.design !== null ? { id: e.edgeId, flow: e.design, bore } : null;
      });
      const port = (x: typeof leaf, next: Arm | null | undefined): Arm | null =>
        next && x.design !== null ? { id: x.unitId, flow: x.design, bore: next.bore } : null;
      const chain = [port(leaf, arms[0]), ...arms, port(root, arms.at(-1))];
      const at = [leaf.nodeId, ...parts.map(({ e }) => e.upNode!)];
      at.forEach((n, i) => {
        const [down, up] = [chain[i], chain[i + 1]];
        if (down && up) local.push(...atNode(medium, n, up, down, { roughnessMm, bendRatio }));
      });
    }
    // přípojky mají rozměr sousedního úseku
    if (parts.length) {
      parts.push({ e: parts[0]!.e, mm: leaf.stubMm }, { e: parts.at(-1)!.e, mm: root.stubMm });
    }
    return { rootId: root.unitId, leg: legOf(parts, local) };
  };

  /** Rozpis cesty: stejné odpory dohromady, největší první. */
  const localOf = (leg: Leg): Pick<PathLoss, 'localPa' | 'local'> => {
    if (leg.pa === null) return { localPa: null, local: [] };
    const sums = new Map<LocalKind, LocalLoss>();
    for (const { kind, pa } of leg.local) {
      const row = sums.get(kind) ?? { kind, count: 0, pa: 0 };
      sums.set(kind, { kind, count: row.count + 1, pa: row.pa + pa });
    }
    return { localPa: leg.localPa, local: [...sums.values()].sort((a, b) => b.pa - a.pa) };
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
          ...localOf(leg),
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
        ...localOf(leg),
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
