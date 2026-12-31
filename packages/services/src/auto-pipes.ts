import {
  type Command,
  type Id,
  type IdGenerator,
  type PipeMedium,
  type Project,
  type RouteEdge,
  type RouteLaying,
  type RouteNode,
  DEFAULT_AUTO_ROUTE,
  canAutomationModify,
  conduitZ,
  effectiveRouteNodes,
  execute,
} from '@ed/core';
import {
  type ApplyPipeNetPayload,
  type CorridorTerminal,
  Heap,
  type Vec2,
  applyPipeNet,
  corridorNet,
  distance,
  pointInPolygon,
  resolveFloorRooms,
  segmentIntersection,
} from '@ed/geometry';
import { type ServiceIssue, serviceReport } from './network';
import { AUTO_PIPE_GROUPS, type AutoPipeGroup } from './pipe-groups';
import { portSpec, unitsOf } from './units';

/**
 * Automatický návrh tras vody, kanalizace a vzduchu. Čistá funkce nad stejnou sítí koridorů jako
 * kabely: každé médium je strom od zdroje, ke kterému se postupně připojí nejbližší zařízení.
 * Ruční a zamčené potrubí je součástí stromu a nemění se, dřívější automatické se nahradí.
 */

export const AUTO_PIPE_MEDIA: Record<AutoPipeGroup, readonly PipeMedium[]> = {
  waste: ['sewage'],
  water: ['cold', 'hot'],
  air: ['supplyAir', 'extractAir', 'outdoorAir', 'exhaustAir'],
};
const DISCIPLINE = { waste: 'waste', water: 'water', air: 'ventilation' } as const;

export interface AutoPipeLevel {
  laying: 'floorConduit' | 'ceilingConduit';
  /** Výška osy nad čistou podlahou, mm; bez ní výška vedení ve skladbě podlaží. */
  zMm?: number | null | undefined;
}
export const DEFAULT_PIPE_LEVELS: Record<AutoPipeGroup, AutoPipeLevel> = {
  waste: { laying: 'floorConduit' },
  water: { laying: 'floorConduit' },
  air: { laying: 'ceilingConduit' },
};
export interface AutoPipeOptions {
  ids: IdGenerator;
  groups?: readonly AutoPipeGroup[] | undefined;
  levels?: Partial<Record<AutoPipeGroup, AutoPipeLevel>> | undefined;
  /** Odstup první trasy od líce stěny a rozestup souběžných tras, mm. */
  wallOffsetMm?: number | undefined;
  spacingMm?: number | undefined;
  /** Smí kolmo projít stěnou mezi místnostmi. */
  allowWalls?: boolean | undefined;
  /** Zařízení, u kterého vede šachta mezi podlažími; bez něj se místo vybere samo. */
  shaftUnitId?: Id | null | undefined;
}
/** Rozestup souběžných tras, mm (preference jako odstup od stěny, ne hodnota z normy). */
export const DEFAULT_PIPE_SPACING_MM = 150;

export type AutoPipeWarningCode =
  /** Médium má koncová zařízení, ale žádný zdroj nebo napojení. */
  | 'noRoot'
  /** K zařízení nevede přípustná cesta. */
  | 'noPath'
  /** Kanalizace nemá zadaný nejmenší spád. */
  | 'noSlope';
export interface AutoPipeWarning {
  code: AutoPipeWarningCode;
  medium: PipeMedium;
  unitIds: Id[];
}
export interface AutoPipeMedium {
  medium: PipeMedium;
  /** Zařízení připojená návrhem. */
  connected: number;
  lengthMm: number;
  /** Křížení s jiným potrubím v půdorysu. */
  crossings: number;
}
export interface AutoPipePlan {
  commands: Command[];
  preview: Project;
  media: AutoPipeMedium[];
  warnings: AutoPipeWarning[];
  /** Nálezy kontroly rozvodů po použití návrhu, jen navržená média. */
  issues: ServiceIssue[];
  added: number;
  removed: number;
}

// váhy výběru cesty v mm ekvivalentní délky (heuristika, ne hodnoty z norem)
const WEIGHT = { open: 1.8, close: 1.5, bend: 300, cross: 1000, wall: 2000 };
const UNREACHED = 1e7;
/** Tolik míst šachty se nejvýš zkusí. */
const MAX_SHAFTS = 8;

interface GNode extends Vec2 {
  floorId: Id;
  existing: Id | null;
}
interface Arc {
  a: number;
  b: number;
  /** Třída směru; 0 = svislý nebo nakreslený úsek. */
  dir: number;
  len: number;
  cost: number;
  kind: 'net' | 'drawn' | 'riser' | 'vertical';
}
interface Segment {
  floorId: Id;
  a: Vec2;
  b: Vec2;
}
interface MediumPlan extends AutoPipeMedium {
  payload: Omit<ApplyPipeNetPayload, 'removeEdges'>;
  segments: Segment[];
  failed: Id[];
  cost: number;
}

const mediumOf = (p: Project, e: RouteEdge): PipeMedium | null => {
  const r = p.routes[e.routeId];
  return r?.discipline === 'waste' ? 'sewage' : (r?.medium ?? null);
};

/** Automatické úseky potrubí, na které uživatel nesáhl. */
export function replaceablePipes(p: Project, media: ReadonlySet<PipeMedium>): Id[] {
  const drawn = new Set(
    Object.values(p.routeEdges).flatMap((e) => (e.origin === 'manual' ? [e.a, e.b] : [])),
  );
  const own = (id: Id) => {
    const n = p.routeNodes[id];
    return !!n && (canAutomationModify(n) || drawn.has(n.id));
  };
  return Object.values(p.routeEdges).flatMap((e) => {
    const medium = mediumOf(p, e);
    const route = p.routes[e.routeId];
    return medium &&
      media.has(medium) &&
      route &&
      canAutomationModify(route) &&
      canAutomationModify(e) &&
      own(e.a) &&
      own(e.b)
      ? [e.id]
      : [];
  });
}

export function proposePipes(p: Project, opts: AutoPipeOptions): AutoPipePlan {
  const groups = AUTO_PIPE_GROUPS.filter((g) => !opts.groups || opts.groups.includes(g));
  const media = new Set(groups.flatMap((g) => AUTO_PIPE_MEDIA[g]));
  const warnings: AutoPipeWarning[] = [];
  const skipped = new Set<PipeMedium>();
  for (const medium of media) {
    const leaves = unitsOf(p).filter((u) => portSpec(u.kind, medium)?.role === 'leaf');
    const code = !unitsOf(p).some((u) => portSpec(u.kind, medium)?.role === 'root')
      ? 'noRoot'
      : medium === 'sewage' && !p.serviceSettings?.minSlopePct
        ? 'noSlope'
        : null;
    if (!leaves.length || code) skipped.add(medium);
    if (leaves.length && code) warnings.push({ code, medium, unitIds: leaves.map((u) => u.id) });
  }
  // co se nedá navrhnout znovu, zůstane beze změny
  const planned = new Set([...media].filter((m) => !skipped.has(m)));
  const removeEdges = replaceablePipes(p, planned);
  const gone = new Set(removeEdges);
  const base: Project = {
    ...p,
    routeEdges: Object.fromEntries(
      Object.entries(p.routeEdges).filter(([id]) => !gone.has(id as Id)),
    ),
  };
  const nodes = effectiveRouteNodes(base);
  const fixed: Segment[] = Object.values(base.routeEdges).flatMap((e) => {
    const [a, b] = [nodes[e.a], nodes[e.b]];
    return mediumOf(base, e) && a && b && a.floorId === b.floorId
      ? [{ floorId: a.floorId, a, b }]
      : [];
  });

  const done: MediumPlan[] = [];
  // voda a odpad mají společnou šachtu, vzduch vlastní
  for (const team of [['waste', 'water'], ['air']] as const) {
    const list = team
      .filter((g) => groups.includes(g))
      .flatMap((g) => AUTO_PIPE_MEDIA[g].map((medium) => ({ g, medium })))
      .filter((x) => planned.has(x.medium));
    if (!list.length) continue;
    const media = list.map((x) => x.medium);
    const run = (shaft: Vec2[] | null) => {
      const segments = [...fixed];
      return list.map(({ g, medium }, i) => {
        const level = { ...DEFAULT_PIPE_LEVELS[g], ...opts.levels?.[g] };
        const plan = planMedium(
          base,
          nodes,
          medium,
          g,
          level,
          i,
          shaft?.[i] ?? null,
          segments,
          opts,
        );
        segments.push(...plan.segments);
        return plan;
      });
    };
    const total = (plans: MediumPlan[]) => plans.reduce((s, x) => s + x.cost, 0);
    let best = run(null);
    for (const at of shaftPlaces(base, media, opts)) {
      const plans = run(at);
      if (total(plans) < total(best) - 1e-6) best = plans;
    }
    done.push(...best);
  }
  for (const x of done)
    if (x.failed.length) warnings.push({ code: 'noPath', medium: x.medium, unitIds: x.failed });

  const payload: ApplyPipeNetPayload = {
    removeEdges,
    nodes: done.flatMap((x) => x.payload.nodes),
    routes: done.flatMap((x) => x.payload.routes),
    edges: done.flatMap((x) => x.payload.edges),
  };
  const commands = payload.edges.length || removeEdges.length ? [applyPipeNet(payload)] : [];
  const preview = commands.reduce(
    (state, c) => execute(state, c, { ids: opts.ids, actor: 'automation' }).state,
    p,
  );
  return {
    commands,
    preview,
    media: done.map(({ medium, connected, lengthMm, crossings }) => ({
      medium,
      connected,
      lengthMm,
      crossings,
    })),
    warnings,
    issues: serviceReport(preview).issues.filter((x) => x.medium && planned.has(x.medium)),
    added: payload.edges.length,
    removed: removeEdges.length,
  };
}

/** Místa šachty: poloha každého média vedle sebe, uvnitř místností na všech podlažích. */
function shaftPlaces(p: Project, media: readonly PipeMedium[], opts: AutoPipeOptions): Vec2[][] {
  const units = unitsOf(p).filter((u) => u.ports.some((x) => media.includes(x.medium)));
  const floors = floorsBetween(p, new Set(units.map((u) => u.floorId)));
  if (floors.length < 2) return [];
  const rooms = floors.map((f) =>
    resolveFloorRooms(p, f).rooms.flatMap((r) => (r.polygon ? [r.polygon] : [])),
  );
  const free = (v: Vec2) =>
    rooms.every((list) => !list.length || list.some((polygon) => pointInPolygon(v, polygon)));
  const spacing = opts.spacingMm ?? DEFAULT_PIPE_SPACING_MM;
  const chosen = opts.shaftUnitId ? p.units[opts.shaftUnitId] : undefined;
  const out: Vec2[][] = [];
  for (const u of chosen ? [chosen] : units) {
    // první poloha je kousek od zařízení, aby stoupačka nesplynula s jeho přípojkou
    const row = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
    ]
      .map((d) =>
        media.map((_, i) => ({
          x: u.x + d.x * spacing * (i + 1),
          y: u.y + d.y * spacing * (i + 1),
        })),
      )
      .find((list) => list.every(free));
    if (row) out.push(row);
    if (out.length >= MAX_SHAFTS) break;
  }
  return out;
}

function floorsBetween(p: Project, used: ReadonlySet<Id>): Id[] {
  const order = [...p.floorOrder].sort(
    (a, b) => p.floors[a]!.elevationMm - p.floors[b]!.elevationMm,
  );
  const at = order.flatMap((f, i) => (used.has(f) ? [i] : []));
  return at.length ? order.slice(at[0], at.at(-1)! + 1) : [];
}

function planMedium(
  p: Project,
  routeNodes: Record<Id, RouteNode>,
  medium: PipeMedium,
  group: AutoPipeGroup,
  level: AutoPipeLevel,
  /** Pořadí média ve skupině; určuje odstup od stěny. */
  lane: number,
  shaft: Vec2 | null,
  obstacles: readonly Segment[],
  opts: AutoPipeOptions,
): MediumPlan {
  const slope = medium === 'sewage' ? p.serviceSettings!.minSlopePct! / 100 : null;
  const units = unitsOf(p).filter((u) => u.ports.some((x) => x.medium === medium));
  const drawn = Object.values(p.routeEdges).filter(
    (e) => mediumOf(p, e) === medium && routeNodes[e.a] && routeNodes[e.b],
  );
  const drawnNodes = [...new Set(drawn.flatMap((e) => [e.a, e.b]))].sort();
  const attached = new Map(
    serviceReport(p).ports.flatMap((x) =>
      x.medium === medium && x.nodeId ? [[x.unitId, x.nodeId] as const] : [],
    ),
  );
  const levelZ = (floorId: Id) => level.zMm ?? conduitZ(p.floors[floorId]!, level.laying);
  /** Uložená výška: referenční výška vedení ve skladbě se dopočítá sama. */
  const storedZ = (floorId: Id) =>
    level.zMm ?? (level.laying === 'floorConduit' ? 0 : p.floors[floorId]!.clearHeightMm);

  // ---- graf
  const nodes: GNode[] = [];
  const arcs: Arc[] = [];
  const dirs: Vec2[] = [];
  const dirClass = (u: Vec2) => {
    const i = dirs.findIndex((d) => Math.abs(d.x * u.y - d.y * u.x) < 1e-3);
    if (i >= 0) return i + 1;
    dirs.push(u);
    return dirs.length;
  };
  const existing = new Map<Id, number>();
  for (const id of drawnNodes) {
    const { floorId, x, y } = routeNodes[id]!;
    existing.set(id, nodes.length);
    nodes.push({ floorId, x, y, existing: id });
  }
  const unitNode = new Map<Id, number>();
  for (const [unitId, nodeId] of attached) unitNode.set(unitId, existing.get(nodeId)!);
  const floors = floorsBetween(
    p,
    new Set([...units.map((u) => u.floorId), ...drawnNodes.map((id) => routeNodes[id]!.floorId)]),
  );
  const shaftNodes: number[] = [];
  for (const floorId of floors) {
    const terminals: CorridorTerminal[] = [];
    const point = (key: string, { x, y }: Vec2) =>
      terminals.push({ key, at: { x, y }, facing: null, wallId: null });
    for (const u of units) if (u.floorId === floorId && !attached.has(u.id)) point(`u:${u.id}`, u);
    for (const id of drawnNodes)
      if (routeNodes[id]!.floorId === floorId) point(`n:${id}`, routeNodes[id]!);
    if (shaft && floors.length > 1) point('shaft', shaft);
    if (!terminals.length) continue;
    const net = corridorNet(p, floorId, terminals, {
      wallOffsetMm:
        (opts.wallOffsetMm ?? DEFAULT_AUTO_ROUTE.wallOffsetMm) +
        lane * (opts.spacingMm ?? DEFAULT_PIPE_SPACING_MM),
      allowDoors: true,
      allowWalls: opts.allowWalls ?? true,
      zMm: levelZ(floorId),
      pipes: true,
    });
    const from = nodes.length;
    for (const n of net.nodes) nodes.push({ floorId, x: n.x, y: n.y, existing: null });
    const near = obstacles.filter((o) => o.floorId === floorId);
    for (const l of net.links) {
      const [a, b] = [net.nodes[l.a]!, net.nodes[l.b]!];
      const factor = l.place === 'open' ? WEIGHT.open : l.place === 'close' ? WEIGHT.close : 1;
      arcs.push({
        a: from + l.a,
        b: from + l.b,
        dir: dirClass(l.dir),
        len: l.lenMm,
        cost:
          l.lenMm * factor +
          crossingsOf(a, b, near) * WEIGHT.cross +
          (l.through || l.behind ? WEIGHT.wall : 0),
        kind: 'net',
      });
    }
    for (const [key, n] of net.terminals) {
      const id = key.slice(2) as Id;
      if (key === 'shaft') shaftNodes.push(from + n);
      else if (key.startsWith('u:')) unitNode.set(id, from + n);
      else {
        // kanalizace navazuje ve výšce nakresleného uzlu, ostatní svislým kusem
        const len = slope === null ? Math.abs(routeNodes[id]!.zMm - levelZ(floorId)) : 0;
        arcs.push({ a: from + n, b: existing.get(id)!, dir: 0, len, cost: len, kind: 'vertical' });
      }
    }
  }
  for (let i = 0; i + 1 < shaftNodes.length; i++) {
    const [a, b] = [shaftNodes[i]!, shaftNodes[i + 1]!];
    const len = Math.abs(
      p.floors[nodes[a]!.floorId]!.elevationMm - p.floors[nodes[b]!.floorId]!.elevationMm,
    );
    arcs.push({ a, b, dir: 0, len, cost: len, kind: 'riser' });
  }
  for (const e of drawn)
    arcs.push({
      a: existing.get(e.a)!,
      b: existing.get(e.b)!,
      dir: 0,
      len: 0,
      cost: 0,
      kind: 'drawn',
    });
  const adj: number[][] = nodes.map(() => []);
  arcs.forEach((x, i) => {
    adj[x.a]!.push(i);
    adj[x.b]!.push(i);
  });
  const other = (i: number, n: number) => (arcs[i]!.a === n ? arcs[i]!.b : arcs[i]!.a);

  // ---- strom od zdrojů, vždy nejbližší nepřipojené zařízení
  const isRoot = (kind: (typeof units)[number]['kind']) => portSpec(kind, medium)!.role === 'root';
  const tree = new Set<number>();
  const used = new Set<number>();
  /** Přidá uzel i s celou nakreslenou sítí, na které leží. */
  const grow = (start: number) => {
    const queue = [start];
    tree.add(start);
    for (const n of queue)
      for (const i of adj[n]!) {
        const to = other(i, n);
        if (arcs[i]!.kind !== 'drawn' || tree.has(to)) continue;
        used.add(i);
        tree.add(to);
        queue.push(to);
      }
  };
  const roots = units.filter((u) => isRoot(u.kind) && unitNode.has(u.id));
  for (const u of roots) grow(unitNode.get(u.id)!);
  const waiting = new Map(
    units.flatMap((u) => {
      const n = unitNode.get(u.id);
      return !isRoot(u.kind) && n !== undefined ? [[u.id, n] as const] : [];
    }),
  );
  const before = [...waiting.values()].filter((n) => tree.has(n)).length;
  let cost = 0;
  let failed: Id[] = [];
  for (;;) {
    for (const [id, n] of waiting) if (tree.has(n)) waiting.delete(id);
    if (!waiting.size) break;
    const hit = nearest(nodes.length, dirs.length + 1, arcs, adj, tree, new Set(waiting.values()));
    if (!hit) {
      failed = [...waiting.keys()];
      break;
    }
    cost += hit.cost;
    let n = hit.node;
    for (const i of hit.path) {
      used.add(i);
      grow(n);
      n = other(i, n);
    }
  }

  // ---- výšky od zdrojů po proudu stromu
  const z = new Map<number, number>();
  const queue: number[] = [];
  for (const u of roots) {
    const n = unitNode.get(u.id)!;
    if (z.has(n)) continue;
    const own = u.ports.find((x) => x.medium === medium)!.zMm;
    const at = nodes[n]!;
    z.set(
      n,
      at.existing
        ? routeNodes[at.existing]!.zMm
        : slope === null
          ? storedZ(at.floorId)
          : (level.zMm ?? own ?? levelZ(at.floorId)),
    );
    queue.push(n);
  }
  for (const n of queue)
    for (const i of adj[n]!) {
      const to = other(i, n);
      if (!used.has(i) || z.has(to)) continue;
      const at = nodes[to]!;
      const x = arcs[i]!;
      z.set(
        to,
        at.existing
          ? routeNodes[at.existing]!.zMm
          : slope === null
            ? storedZ(at.floorId)
            : x.kind === 'riser'
              ? levelZ(at.floorId)
              : z.get(n)! + slope * x.len,
      );
      queue.push(to);
    }

  // ---- úseky a trasy
  const payload: MediumPlan['payload'] = { nodes: [], routes: [], edges: [] };
  const idOf = new Map<number, Id>();
  for (const i of used) {
    const x = arcs[i]!;
    if (x.kind === 'vertical' && x.len < 1) idOf.set(x.a, nodes[x.b]!.existing!);
  }
  const nodeId = (n: number): Id => {
    const at = nodes[n]!;
    const hit = at.existing ?? idOf.get(n);
    if (hit) return hit;
    const id = opts.ids.next();
    idOf.set(n, id);
    let zMm = Math.round(z.get(n)! * 10) / 10;
    // nulová výška by se u skladby s vrstvou vedení brala jako „ve vrstvě“, spád by se zlomil
    if (slope !== null && zMm === 0 && p.floors[at.floorId]!.conduitLayers) zMm = 0.1;
    payload.nodes.push({ id, floorId: at.floorId, x: at.x, y: at.y, zMm });
    return id;
  };
  const emitted = [...used]
    .filter((i) => arcs[i]!.kind !== 'drawn' && !(arcs[i]!.kind === 'vertical' && arcs[i]!.len < 1))
    .sort((a, b) => a - b);
  const at = new Map<number, number[]>();
  for (const i of [...used].sort((a, b) => a - b))
    for (const n of [arcs[i]!.a, arcs[i]!.b]) at.set(n, [...(at.get(n) ?? []), i]);
  const stops = new Set(unitNode.values());
  // trasa končí na zařízení, odbočce, nakresleném potrubí a u stoupačky
  const passes = (n: number) => {
    const list = at.get(n)!;
    return (
      !stops.has(n) &&
      list.length === 2 &&
      list.every((i) => arcs[i]!.kind === 'net') &&
      !idOf.has(n)
    );
  };
  const straight = (n: number) => {
    const [i, k] = at.get(n)!;
    return arcs[i!]!.dir === arcs[k!]!.dir;
  };
  const seen = new Set<number>();
  const segments: Segment[] = [];
  let lengthMm = 0;
  for (const first of emitted) {
    if (seen.has(first)) continue;
    const walk = (node: number) => {
      const path = [node];
      let [n, i] = [node, first];
      while (passes(n)) {
        i = at.get(n)!.find((x) => x !== i)!;
        seen.add(i);
        n = other(i, n);
        path.push(n);
      }
      return path;
    };
    seen.add(first);
    const { a, b, kind } = arcs[first]!;
    const chain = [...walk(a).reverse(), ...walk(b)].filter(
      (n, i, all) => i === 0 || i === all.length - 1 || !passes(n) || !straight(n),
    );
    const routeId = opts.ids.next();
    payload.routes.push({
      id: routeId,
      discipline: DISCIPLINE[group],
      ...(medium === 'sewage' ? {} : { medium }),
    });
    const laying: RouteLaying =
      kind === 'riser' ? 'riser' : kind === 'vertical' ? 'wallChase' : level.laying;
    chain.slice(1).forEach((n, i) => {
      const [from, to] = [chain[i]!, n];
      payload.edges.push({
        id: opts.ids.next(),
        routeId,
        a: nodeId(from),
        b: nodeId(to),
        laying,
      });
      const [u, v] = [nodes[from]!, nodes[to]!];
      lengthMm += kind === 'net' ? distance(u, v) : arcs[first]!.len;
      if (kind === 'net') segments.push({ floorId: u.floorId, a: u, b: v });
    });
  }
  return {
    medium,
    connected: units.filter((u) => !isRoot(u.kind)).length - failed.length - before,
    lengthMm,
    crossings: segments.reduce(
      (s, x) =>
        s +
        crossingsOf(
          x.a,
          x.b,
          obstacles.filter((o) => o.floorId === x.floorId),
        ),
      0,
    ),
    payload,
    segments,
    failed,
    cost: cost + failed.length * UNREACHED,
  };
}

const crossingsOf = (a: Vec2, b: Vec2, others: readonly Segment[]) =>
  others.filter((o) => segmentIntersection(a, b, o.a, o.b)).length;

/** Nejlevnější cesta od stromu k některému z cílů; cesta je od cíle ke stromu. */
function nearest(
  count: number,
  dirs: number,
  arcs: readonly Arc[],
  adj: readonly number[][],
  tree: ReadonlySet<number>,
  targets: ReadonlySet<number>,
): { node: number; cost: number; path: number[] } | null {
  const dist = new Float64Array(count * dirs).fill(Infinity);
  const via = new Int32Array(count * dirs).fill(-1);
  const prev = new Int32Array(count * dirs).fill(-1);
  const heap = new Heap();
  for (const n of tree) {
    dist[n * dirs] = 0;
    heap.push(n * dirs, 0);
  }
  while (heap.size) {
    const { s, cost } = heap.pop();
    if (cost > dist[s]!) continue;
    const node = Math.floor(s / dirs);
    if (targets.has(node)) {
      const path: number[] = [];
      for (let c = s; via[c]! >= 0; c = prev[c]!) path.push(via[c]!);
      return { node, cost, path };
    }
    const inDir = s % dirs;
    for (const i of adj[node]!) {
      const x = arcs[i]!;
      const to = x.a === node ? x.b : x.a;
      if (tree.has(to)) continue;
      const c = cost + x.cost + (inDir && x.dir && inDir !== x.dir ? WEIGHT.bend : 0);
      const t = to * dirs + x.dir;
      if (c >= dist[t]! - 1e-6) continue;
      dist[t] = c;
      via[t] = i;
      prev[t] = s;
      heap.push(t, c);
    }
  }
  return null;
}
