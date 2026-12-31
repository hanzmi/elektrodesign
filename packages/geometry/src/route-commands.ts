import {
  canAutomationModify,
  isId,
  isPipe,
  MEDIA_OF,
  PIPE_MEDIA,
  ROUTE_LAYINGS,
  type PipeMedium,
  type Route,
  type CommandContext,
  type Id,
  type Origin,
  type Project,
  type RouteEdge,
  type LvSeparation,
  type RouteDiscipline,
  type RouteLaying,
  type RouteNode,
  CommandError,
  defineCommand,
  nextRouteLabel,
  removeLooseRouteNodes,
  removeRouteCascade,
  removeRouteEdgeCascade,
  removeRouteNodeCascade,
} from '@ed/core';
import { type Draft, current } from 'immer';
import { z } from 'zod';
import { floorWalls } from './plan';
import { segmentIntersection } from './segment';
import { type Vec2, distance, dot, normalize, sub } from './vec2';

/** Příkazy kabelových tras a stoupaček (M4 C1, C2). */

type D = Draft<Project>;
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');

const originFor = (ctx: CommandContext, explicit?: Origin): Origin =>
  explicit ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

const touch = (e: { origin: Origin }, ctx: CommandContext) => {
  if (ctx.actor === 'user') e.origin = 'manual';
};

function nodeOf(d: D, id: Id): Draft<RouteNode> {
  const n = d.routeNodes[id];
  if (!n) throw new CommandError(`Uzel trasy ${id} neexistuje.`);
  return n;
}

function edgeOf(d: D, id: Id): Draft<RouteEdge> {
  const e = d.routeEdges[id];
  if (!e) throw new CommandError(`Hrana trasy ${id} neexistuje.`);
  return e;
}

/**
 * Stěna, podél které úsek vede (oba konce do půl tloušťky + tolerance od osy, úsek rovnoběžný
 * s osou a v její délce). Slouží pro instalační zóny a svislé napojení prvků.
 */
export function wallAlong(
  project: Project,
  floorId: Id,
  a: Vec2,
  b: Vec2,
  toleranceMm = 50,
): Id | null {
  const len = distance(a, b);
  if (len < 1) return null;
  const dir = normalize(sub(b, a));
  let best: { id: Id; d: number } | null = null;
  for (const w of floorWalls(project, floorId)) {
    const wl = distance(w.a, w.b);
    if (wl < 1) continue;
    const u = normalize(sub(w.b, w.a));
    if (Math.abs(dot(u, dir)) < 0.999) continue;
    const n = { x: -u.y, y: u.x };
    const reach = w.thicknessMm / 2 + toleranceMm;
    let worst = 0;
    let inside = true;
    for (const p of [a, b]) {
      const rel = sub(p, w.a);
      const s = dot(rel, u);
      if (s < -toleranceMm || s > wl + toleranceMm) inside = false;
      worst = Math.max(worst, Math.abs(dot(rel, n)));
    }
    if (!inside || worst > reach) continue;
    if (!best || worst < best.d) best = { id: w.id, d: worst };
  }
  return best?.id ?? null;
}

/** Bod lomené čáry trasy: nový bod, nebo existující uzel. */
export type RoutePoint = (Vec2 & { /** Vlastní výška bodu. */ zMm?: number }) | { nodeId: Id };

export interface AddRoutePathPayload {
  floorId: Id;
  points: RoutePoint[];
  /** Spojí poslední bod s prvním. */
  closed?: boolean;
  laying: Exclude<RouteLaying, 'riser'>;
  /** Výška nových uzlů nad podlahou, mm. */
  zMm: number;
  maxCables?: number | null;
  origin?: Origin;
  /** Prodloužit existující trasu; jinak vznikne nová s dalším označením T1, T2… */
  routeId?: Id;
  /** Nová trasa je potrubí s profesí, médiem a průměry. */
  pipe?: PipeSpec;
}

export interface PipeSpec {
  discipline?: RouteDiscipline;
  /** Médium vody nebo větrání; null ho smaže. */
  medium?: PipeMedium | null;
  /** Vnější průměr potrubí; null ho smaže. */
  diameterMm?: number | null;
  /** Vnitřní průměr; null ho smaže. */
  boreMm?: number | null;
  /** Vodič uzemnění; null ho smaže. */
  material?: string | null;
}

function applyPipe(r: Draft<Route>, p: PipeSpec) {
  if (p.discipline !== undefined) r.discipline = p.discipline;
  const media: readonly PipeMedium[] = isPipe(r.discipline)
    ? MEDIA_OF[r.discipline as keyof typeof MEDIA_OF]
    : [];
  if (p.medium != null) {
    if (!media.includes(p.medium)) throw new CommandError('Médium nepatří k profesi trasy.');
    r.medium = p.medium;
  }
  if (p.medium === null || (r.medium && !media.includes(r.medium))) delete r.medium;
  for (const key of ['diameterMm', 'boreMm'] as const) {
    const v = p[key];
    if (v != null && !(Number.isFinite(v) && v > 0))
      throw new CommandError('Průměr potrubí je kladné číslo.');
    if (v != null) r[key] = v;
    if (v === null || !isPipe(r.discipline)) delete r[key];
  }
  if (p.material?.trim()) r.material = p.material.trim();
  if ((p.material !== undefined && !p.material?.trim()) || r.discipline !== 'earthing')
    delete r.material;
  if (r.boreMm && r.diameterMm && r.boreMm > r.diameterMm)
    throw new CommandError('Vnitřní průměr nemůže být větší než vnější.');
}

/** Nová trasa s dalším volným označením. */
function addRoute(d: D, ctx: CommandContext, prefix: string, origin?: Origin): Id {
  const id = ctx.ids.next();
  d.routes[id] = {
    id,
    origin: originFor(ctx, origin),
    locked: false,
    label: nextRouteLabel(d as Project, prefix),
    discipline: 'all',
    lvSeparation: null,
  };
  return id;
}

function routeOf(d: D, id: Id) {
  const r = d.routes[id];
  if (!r) throw new CommandError(`Trasa ${id} neexistuje.`);
  return r;
}

function addNode(
  d: D,
  ctx: CommandContext,
  floorId: Id,
  p: Vec2,
  zMm: number,
  origin?: Origin,
): Id {
  const id = ctx.ids.next();
  d.routeNodes[id] = {
    id,
    origin: originFor(ctx, origin),
    locked: false,
    floorId,
    x: p.x,
    y: p.y,
    zMm,
  };
  return id;
}

/** Uklidí i osamocené uzly z dřívějších projektů; automatika ruční uzly nemaže. */
function cleanUp(d: D, ctx: CommandContext) {
  if (ctx.actor === 'user') removeLooseRouteNodes(d);
}

/** Lomená čára trasy: uzly a hrany jedním krokem; hrana po stěně dostane `wallId`. */
export const addRoutePath = defineCommand<AddRoutePathPayload>('route.addPath', (d, p, ctx) => {
  if (!d.floors[p.floorId]) throw new CommandError(`Podlaží ${p.floorId} neexistuje.`);
  if (p.routeId !== undefined) routeOf(d, p.routeId);
  let routeId = p.routeId ?? null;
  if (p.points.length < 2) throw new CommandError('Trasa potřebuje aspoň dva body.');
  const nodes = p.points.map((pt) => {
    if ('nodeId' in pt) {
      if (nodeOf(d, pt.nodeId).floorId !== p.floorId)
        throw new CommandError(`Uzel ${pt.nodeId} není na podlaží.`);
      return pt.nodeId;
    }
    return addNode(d, ctx, p.floorId, pt, pt.zMm ?? p.zMm, p.origin);
  });
  if (p.closed && nodes.length > 2) nodes.push(nodes[0]!);
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [a, b] = [nodes[i]!, nodes[i + 1]!];
    if (a === b) continue;
    const na = d.routeNodes[a]!;
    const nb = d.routeNodes[b]!;
    if (distance(na, nb) < 1 && na.zMm === nb.zMm) continue;
    const dup = Object.values(d.routeEdges).some(
      (e) => (e.a === a && e.b === b) || (e.a === b && e.b === a),
    );
    if (dup) continue;
    if (!routeId) {
      routeId = addRoute(d, ctx, 'T', p.origin);
      if (p.pipe) applyPipe(d.routes[routeId]!, p.pipe);
    }
    const id = ctx.ids.next();
    d.routeEdges[id] = {
      id,
      origin: originFor(ctx, p.origin),
      locked: false,
      routeId,
      a,
      b,
      laying: p.laying,
      wallId: wallAlong(d as Project, p.floorId, na, nb),
      maxCables: p.maxCables ?? null,
    };
  }
  // dvojklik na jedno místo nebo návrat na stejný bod nesmí nechat uzel bez hrany
  cleanUp(d, ctx);
});

/** Stoupačka: z uzlu svisle do jiného podlaží; nahoře vznikne nový uzel (nebo se použije daný). */
export const addRiser = defineCommand<{
  nodeId: Id;
  toFloorId: Id;
  zMm: number;
  toNodeId?: Id;
}>('route.addRiser', (d, p, ctx) => {
  const from = nodeOf(d, p.nodeId);
  if (!d.floors[p.toFloorId]) throw new CommandError(`Podlaží ${p.toFloorId} neexistuje.`);
  if (p.toFloorId === from.floorId) throw new CommandError('Stoupačka spojuje dvě různá podlaží.');
  let to: Id;
  if (p.toNodeId) {
    if (nodeOf(d, p.toNodeId).floorId !== p.toFloorId)
      throw new CommandError('Cílový uzel není na cílovém podlaží.');
    to = p.toNodeId;
  } else to = addNode(d, ctx, p.toFloorId, from, p.zMm);
  const routeId = addRoute(d, ctx, 'S');
  // stoupačka z potrubí je zase potrubí, kabely jí nepovedou
  const pipe = Object.values(d.routeEdges)
    .filter((e) => e.a === p.nodeId || e.b === p.nodeId)
    .map((e) => d.routes[e.routeId]!)
    .find((x) => isPipe(x.discipline));
  if (pipe) {
    const riser = d.routes[routeId]!;
    const { discipline, medium, diameterMm, boreMm, material } = pipe;
    applyPipe(riser, {
      discipline,
      ...(medium && { medium }),
      ...(diameterMm && { diameterMm }),
      ...(boreMm && { boreMm }),
      ...(material && { material }),
    });
  }
  const id = ctx.ids.next();
  d.routeEdges[id] = {
    id,
    origin: originFor(ctx),
    locked: false,
    routeId,
    a: p.nodeId,
    b: to,
    laying: 'riser',
    wallId: null,
    maxCables: null,
  };
});

export const moveRouteNode = defineCommand<{ id: Id; x: number; y: number; zMm?: number }>(
  'route.moveNode',
  (d, p, ctx) => {
    const n = nodeOf(d, p.id);
    n.x = p.x;
    n.y = p.y;
    if (p.zMm !== undefined) n.zMm = p.zMm;
    touch(n, ctx);
    // hrany po stěně si stěnu přepočítají
    for (const e of Object.values(d.routeEdges)) {
      if (e.laying === 'riser' || (e.a !== p.id && e.b !== p.id)) continue;
      const a = d.routeNodes[e.a]!;
      const b = d.routeNodes[e.b]!;
      const w = wallAlong(d as Project, a.floorId, a, b);
      if (w !== e.wallId) e.wallId = w;
    }
  },
);

export const updateRouteEdge = defineCommand<{
  id: Id;
  laying?: Exclude<RouteLaying, 'riser'>;
  maxCables?: number | null;
}>('route.updateEdge', (d, p, ctx) => {
  const e = edgeOf(d, p.id);
  if (p.laying !== undefined) {
    if (e.laying === 'riser') throw new CommandError('Stoupačka typ uložení nemění.');
    e.laying = p.laying;
  }
  if (p.maxCables !== undefined) {
    if (p.maxCables !== null && !(Number.isInteger(p.maxCables) && p.maxCables > 0))
      throw new CommandError('Kapacita je kladný počet kabelů.');
    e.maxCables = p.maxCables;
  }
  touch(e, ctx);
});

/** Výška všech uzlů hrany (např. trasa pod stropem posunutá níž). */
export const setRouteEdgeHeight = defineCommand<{ id: Id; zMm: number }>(
  'route.setEdgeHeight',
  (d, p, ctx) => {
    const e = edgeOf(d, p.id);
    if (e.laying === 'riser') throw new CommandError('Stoupačka výšku nemá.');
    for (const n of [nodeOf(d, e.a), nodeOf(d, e.b)]) {
      n.zMm = p.zMm;
      touch(n, ctx);
    }
  },
);

/** Po rozdělení úseku zdědí nová část zákaz spojů a přesah spoje na původním konci. */
export function splitEarthwork(d: D, edgeId: Id, restId: Id, end: Id) {
  const work = d.earthwork;
  if (!work) return;
  if (work.noJoint.includes(edgeId)) work.noJoint.push(restId);
  const joint = work.joints[end];
  if (joint?.over === edgeId) joint.over = restId;
}

/**
 * Zalomení trasy (M4b): nový uzel v bodě rozdělí hranu na dvě. Původní hrana vede k novému uzlu
 * (zamčené cesty kabelů ji dál najdou), druhá část zdědí trasu, uložení a kapacitu. Výška nového
 * uzlu je průměrem konců hrany. Stoupačka se nezalamuje.
 */
export const splitRouteEdge = defineCommand<{ edgeId: Id; x: number; y: number }>(
  'route.splitEdge',
  (d, p, ctx) => {
    const e = edgeOf(d, p.edgeId);
    if (e.laying === 'riser') throw new CommandError('Stoupačka se nezalamuje.');
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
      throw new CommandError('Neplatný bod zalomení.');
    const a = nodeOf(d, e.a);
    const b = nodeOf(d, e.b);
    const mid = addNode(d, ctx, a.floorId, { x: p.x, y: p.y }, (a.zMm + b.zMm) / 2);
    const m = d.routeNodes[mid]!;
    const oldB = e.b;
    e.b = mid;
    e.wallId = wallAlong(d as Project, a.floorId, a, m);
    touch(e, ctx);
    const id = ctx.ids.next();
    d.routeEdges[id] = {
      id,
      origin: originFor(ctx),
      locked: false,
      routeId: e.routeId,
      a: mid,
      b: oldB,
      laying: e.laying,
      wallId: wallAlong(d as Project, a.floorId, m, b),
      maxCables: e.maxCables,
    };
    splitEarthwork(d, e.id, id, oldB);
    // nová část úseku nahrazeného sestavou z dílů je nahrazená také
    for (const r of d.pipework?.runs ?? []) if (r.replaces.includes(e.id)) r.replaces.push(id);
  },
);

/**
 * Spojí dvě vedení uzemnění, která se kříží: obě rozdělí v místě křížení jedním společným uzlem.
 * Vedení v různých výškách zůstanou oddělená.
 */
export const joinRouteCrossing = defineCommand<{ edgeIds: Id[] }>(
  'route.joinCrossing',
  (d, { edgeIds }, ctx) => {
    const [e, f] = edgeIds.map((x) => edgeOf(d, x));
    if (!e || !f || e === f) throw new CommandError('Vyberte dvě vedení, která se kříží.');
    if ([e, f].some((x) => routeOf(d, x.routeId).discipline !== 'earthing'))
      throw new CommandError('Spojit v křížení jde jen vodiče uzemnění.');
    const [a, b, c, g] = [e.a, e.b, f.a, f.b].map((x) => nodeOf(d, x)) as Draft<RouteNode>[];
    const hit = segmentIntersection(a!, b!, c!, g!)?.point;
    if (!hit || a!.floorId !== c!.floorId) throw new CommandError('Vedení se nekříží.');
    const at = (v: Draft<RouteNode>, w: Draft<RouteNode>) =>
      v.zMm + ((w.zMm - v.zMm) * distance(v, hit)) / distance(v, w);
    const zMm = at(a!, b!);
    if (Math.abs(zMm - at(c!, g!)) > 1)
      throw new CommandError('Vedení jsou v místě křížení v různých výškách.');
    // odbočka končící na průběžném vedení nedostane druhý uzel
    const end = [a, b, c, g].find((v) => distance(v!, hit) <= 1 && Math.abs(v!.zMm - zMm) <= 1);
    const mid = end?.id ?? addNode(d, ctx, a!.floorId, hit, zMm);
    for (const x of [e, f]) {
      if (x.a === mid || x.b === mid) continue;
      // druhý konec téhož místa se přepojí na společný uzel
      const near = (['a', 'b'] as const).find((k) => distance(nodeOf(d, x[k]), hit) <= 1);
      touch(x, ctx);
      if (near) {
        x[near] = mid;
        continue;
      }
      const id = ctx.ids.next();
      d.routeEdges[id] = { ...current(x), id, origin: originFor(ctx), locked: false, a: mid };
      x.b = mid;
    }
    cleanUp(d, ctx);
  },
  z.strictObject({ edgeIds: z.array(id).length(2) }),
);

export const removeRouteEdge = defineCommand<{ id: Id }>('route.removeEdge', (d, p, ctx) => {
  edgeOf(d, p.id);
  removeRouteEdgeCascade(d, p.id);
  cleanUp(d, ctx);
});

export const removeRouteNode = defineCommand<{ id: Id }>('route.removeNode', (d, p, ctx) => {
  nodeOf(d, p.id);
  removeRouteNodeCascade(d, p.id);
  cleanUp(d, ctx);
});

/** Přejmenování trasy; označení musí být neprázdné a v projektu jedinečné. */
export const renameRoute = defineCommand<{ id: Id; label: string }>('route.rename', (d, p, ctx) => {
  const r = routeOf(d, p.id);
  const label = p.label.trim();
  if (!label) throw new CommandError('Označení trasy nesmí být prázdné.');
  const clash = Object.values(d.routes).find(
    (x) =>
      x.id !== p.id && x.label.trim().toLocaleLowerCase('cs') === label.toLocaleLowerCase('cs'),
  );
  if (clash) throw new CommandError(`Označení trasy ${label} už existuje.`);
  r.label = label;
  touch(r, ctx);
});

/**
 * Pro které kabely trasa je a jak je ve společné trase oddělený slaboproud od silnoproudu
 * (v2 S2 Q70). Trasa jen pro jednu profesi oddělení nepotřebuje, volba se smaže.
 */
export const setRouteDiscipline = defineCommand<
  PipeSpec & { id: Id; lvSeparation?: LvSeparation | null }
>('route.setDiscipline', (d, p, ctx) => {
  const r = routeOf(d, p.id);
  applyPipe(r, p);
  if (p.lvSeparation !== undefined) r.lvSeparation = p.lvSeparation;
  if (r.discipline !== 'all') r.lvSeparation = null;
  touch(r, ctx);
});

/**
 * Přeřazení hrany do jiné trasy (spojení tras), nebo do nové (`routeId: null`, rozdělení).
 * Trasa, které nezůstane žádná hrana, zmizí i s volbou u kabelů.
 */
export const setEdgeRoute = defineCommand<{ edgeId: Id; routeId: Id | null }>(
  'route.setEdgeRoute',
  (d, p, ctx) => {
    const e = edgeOf(d, p.edgeId);
    if (p.routeId !== null) routeOf(d, p.routeId);
    if (p.routeId === e.routeId) return;
    const old = e.routeId;
    e.routeId = p.routeId ?? addRoute(d, ctx, e.laying === 'riser' ? 'S' : 'T');
    touch(e, ctx);
    if (!Object.values(d.routeEdges).some((x) => x.routeId === old)) removeRouteCascade(d, old);
  },
);

/** Smaže celou trasu (všechny její hrany; osamocené uzly zůstanou pro další kreslení). */
export const removeRoute = defineCommand<{ id: Id }>('route.remove', (d, p, ctx) => {
  routeOf(d, p.id);
  removeRouteCascade(d, p.id);
  cleanUp(d, ctx);
});

/** Zámek úseku trasy: automatický návrh zamčený úsek nemění ani nemaže. Mění jen uživatel. */
export const setRouteEdgeLocked = defineCommand<{ id: Id; locked: boolean }>(
  'route.setEdgeLocked',
  (d, p, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Zámek trasy mění jen uživatel.');
    edgeOf(d, p.id).locked = p.locked;
  },
);

export interface ApplyRouteNetPayload {
  /** Dřívější automatické úseky, které návrh nahrazuje. */
  removeEdges: Id[];
  nodes: { id: Id; floorId: Id; x: number; y: number; zMm: number }[];
  /** Obor trasy; bez něj silnoproud, do kterého slaboproud nesmí. */
  routes: { id: Id; discipline?: 'electrical' | 'lowVoltage' | 'all' }[];
  edges: {
    id: Id;
    routeId: Id;
    a: Id;
    b: Id;
    laying: Exclude<RouteLaying, 'riser'>;
    circuits: string[];
  }[];
}

/**
 * Použije navrženou síť podlahových tras jedním krokem. Ruční a zamčené úseky ani uzly se
 * nemění (hlídá i `execute`), nové úseky na ně jen navazují.
 */
export const applyRouteNet = defineCommand<ApplyRouteNetPayload>('route.applyNet', (d, p) => {
  const auto = { origin: 'auto' as const, locked: false };
  for (const id of p.removeEdges) {
    const e = edgeOf(d, id);
    if (e.origin !== 'auto' || e.locked)
      throw new CommandError('Návrh tras nesmí měnit ruční nebo zamčený úsek.');
    removeRouteEdgeCascade(d, id);
  }
  for (const n of p.nodes) {
    if (!d.floors[n.floorId]) throw new CommandError(`Podlaží ${n.floorId} neexistuje.`);
    if (d.routeNodes[n.id]) throw new CommandError(`Uzel trasy ${n.id} už existuje.`);
    d.routeNodes[n.id] = { ...n, ...auto };
  }
  for (const r of p.routes)
    d.routes[r.id] = {
      id: r.id,
      ...auto,
      label: nextRouteLabel(d as Project, 'T'),
      discipline: r.discipline ?? 'electrical',
      lvSeparation: null,
    };
  for (const e of p.edges) {
    const a = nodeOf(d, e.a);
    const b = nodeOf(d, e.b);
    if (!d.routes[e.routeId]) throw new CommandError(`Trasa ${e.routeId} neexistuje.`);
    if (d.routeEdges[e.id]) throw new CommandError(`Úsek trasy ${e.id} už existuje.`);
    d.routeEdges[e.id] = {
      ...e,
      ...auto,
      wallId: wallAlong(d as Project, a.floorId, a, b),
      maxCables: null,
    };
  }
});

export interface ApplyPipeNetPayload {
  /** Dřívější automatické úseky, které návrh nahrazuje. */
  removeEdges: Id[];
  nodes: { id: Id; floorId: Id; x: number; y: number; zMm: number }[];
  routes: {
    id: Id;
    discipline: 'water' | 'waste' | 'ventilation';
    medium?: PipeMedium | undefined;
  }[];
  edges: { id: Id; routeId: Id; a: Id; b: Id; laying: RouteLaying }[];
}

/** Použije navržené potrubí jedním krokem; ruční a zamčené úseky ani uzly nemění. */
export const applyPipeNet = defineCommand<ApplyPipeNetPayload>(
  'route.applyPipes',
  (d, p) => {
    const auto = { origin: 'auto' as const, locked: false };
    for (const id of p.removeEdges) {
      const e = edgeOf(d, id);
      if (!canAutomationModify(e) || !isPipe(d.routes[e.routeId]!.discipline))
        throw new CommandError('Návrh potrubí smí nahradit jen vlastní úseky.');
      removeRouteEdgeCascade(d, id);
    }
    for (const n of p.nodes) {
      if (!d.floors[n.floorId]) throw new CommandError(`Podlaží ${n.floorId} neexistuje.`);
      if (d.routeNodes[n.id]) throw new CommandError(`Uzel trasy ${n.id} už existuje.`);
      d.routeNodes[n.id] = { ...n, ...auto };
    }
    for (const r of p.routes) {
      if (d.routes[r.id]) throw new CommandError(`Trasa ${r.id} už existuje.`);
      d.routes[r.id] = {
        id: r.id,
        ...auto,
        label: nextRouteLabel(d as Project, 'T'),
        discipline: 'all',
        lvSeparation: null,
      };
      applyPipe(d.routes[r.id]!, {
        discipline: r.discipline,
        ...(r.medium ? { medium: r.medium } : {}),
      });
    }
    for (const e of p.edges) {
      const a = nodeOf(d, e.a);
      const b = nodeOf(d, e.b);
      if (!d.routes[e.routeId]) throw new CommandError(`Trasa ${e.routeId} neexistuje.`);
      if (d.routeEdges[e.id]) throw new CommandError(`Úsek trasy ${e.id} už existuje.`);
      d.routeEdges[e.id] = {
        ...e,
        ...auto,
        wallId: a.floorId === b.floorId ? wallAlong(d as Project, a.floorId, a, b) : null,
        maxCables: null,
      };
    }
  },
  z.strictObject({
    removeEdges: z.array(id),
    nodes: z.array(
      z.strictObject({ id, floorId: id, x: z.number(), y: z.number(), zMm: z.number() }),
    ),
    routes: z.array(
      z.strictObject({
        id,
        discipline: z.enum(['water', 'waste', 'ventilation']),
        medium: z.enum(PIPE_MEDIA).optional(),
      }),
    ),
    edges: z.array(
      z.strictObject({ id, routeId: id, a: id, b: id, laying: z.enum(ROUTE_LAYINGS) }),
    ),
  }),
);
