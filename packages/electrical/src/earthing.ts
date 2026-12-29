import {
  type Id,
  type PipeMedium,
  type Point,
  type Project,
  type RouteEdge,
  effectiveRouteNodes,
} from '@ed/core';
import { CONNECT_MM } from '@ed/services';
import { resolveDevice } from '@ed/geometry';
import type { ItemOf } from './led';

/**
 * Uzemnění, hromosvod a ochranné pospojování: co je s čím spojené, rozestup svodů a návaznost na
 * přepěťové ochrany. Meze ani třídu ochrany aplikace nenavrhuje, zadává je projektant se zdrojem.
 */
export type EarthingIssueCode =
  /** Vedení nemá zvolený účel. */
  | 'noMedium'
  | 'noMaterial'
  /** Rozhodnutí o hromosvodu a výkres si odporují. */
  | 'airMissing'
  | 'airUnwanted'
  | 'electrodeMissing'
  | 'metMissing'
  | 'metOpen'
  | 'bondOpen'
  | 'panelOpen'
  | 'rodOpen'
  | 'airNoDown'
  | 'downNoAir'
  | 'downNoEarth'
  | 'downNoJoint'
  | 'jointOpen'
  | 'downsFew'
  | 'spacingOver'
  /** Mez rozestupu je zadaná, ale svody nespojuje uzavřené vedení. */
  | 'spacingUnknown'
  | 'ohmOver'
  | 'spdMissing'
  | 'spdNoType'
  | 'spdNotT1';
export interface EarthingIssue {
  code: EarthingIssueCode;
  /** Místo ve výkresu; chybí u nálezu celé stavby. */
  at?: { floorId: Id; x: number; y: number };
  routeId?: Id;
  edgeId?: Id;
  unitId?: Id;
  deviceId?: Id;
  panelId?: Id;
  value?: number;
  limit?: number;
}
/** Údaj, který musí doplnit projektant nebo revizní technik. */
export const EARTHING_GAPS = [
  'lps',
  'lpsSource',
  'minDowns',
  'maxSpacingM',
  'maxOhm',
  'limitsSource',
  'measuredOhm',
  'measuredBy',
] as const;
export type EarthingGap = (typeof EARTHING_GAPS)[number];
export interface EarthingDown {
  /** Hrana, na kterou jde svod ukázat. */
  edgeId: Id;
  labels: string[];
  lengthM: number;
  air: boolean;
  earth: boolean;
  joint: boolean;
  /** Vzdálenost k dalšímu svodu po uzavřeném vedení, m. */
  nextM: number | null;
}
export interface EarthingReport {
  lengthsM: Partial<Record<PipeMedium, number>>;
  downs: EarthingDown[];
  panels: { panelId: Id; label: string; connected: boolean; spdTypes: (string | null)[] }[];
  /** Připojené a nepřipojené vývody pospojování. */
  bonds: { deviceId: Id; label: string; connected: boolean }[];
  issues: EarthingIssue[];
  gaps: EarthingGap[];
}

const EMPTY: readonly RouteEdge[] = [];

export function earthingReport(p: Project, itemOf: ItemOf): EarthingReport {
  const nodes = effectiveRouteNodes(p);
  const set = p.earthing ?? {};
  const issues: EarthingIssue[] = [];
  const height = (id: Id) => (p.floors[nodes[id]!.floorId]?.elevationMm ?? 0) + nodes[id]!.zMm;
  // uzly dvou tras na stejném místě jsou jeden spoj
  const joined = new Map<string, Id>();
  const same = new Map<Id, Id>();
  const key = (id: Id): Id => {
    const known = same.get(id);
    if (known) return known;
    const n = nodes[id]!;
    const at = [n.x, n.y, height(id)].map(Math.round).join(',');
    const first = joined.get(at) ?? id;
    joined.set(at, first);
    same.set(id, first);
    return first;
  };
  const place = (id: Id) => {
    const { floorId, x, y } = nodes[id]!;
    return { floorId, x, y };
  };

  // ---------------------------------------------------------------- vedení
  const byMedium = new Map<PipeMedium, RouteEdge[]>();
  const of = (m: PipeMedium) => byMedium.get(m) ?? EMPTY;
  const lengthM = (e: RouteEdge) => {
    const [a, b] = [nodes[e.a]!, nodes[e.b]!];
    return Math.hypot(a.x - b.x, a.y - b.y, height(e.a) - height(e.b)) / 1000;
  };
  const lengthsM: EarthingReport['lengthsM'] = {};
  const told = new Set<Id>();
  for (const e of Object.values(p.routeEdges).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const route = p.routes[e.routeId];
    if (route?.discipline !== 'earthing' || !nodes[e.a] || !nodes[e.b]) continue;
    if (!told.has(route.id)) {
      told.add(route.id);
      const about = { at: place(e.a), routeId: route.id, edgeId: e.id };
      if (!route.medium) issues.push({ code: 'noMedium', ...about });
      if (!route.material) issues.push({ code: 'noMaterial', ...about });
    }
    if (!route.medium) continue;
    byMedium.set(route.medium, [...of(route.medium), e]);
    lengthsM[route.medium] = (lengthsM[route.medium] ?? 0) + lengthM(e);
  }
  const nodesOf = (...media: PipeMedium[]) =>
    new Set(media.flatMap((m) => of(m).flatMap((e) => [key(e.a), key(e.b)])));

  /** Nejbližší uzel daného účelu ve stejném podlaží, jako u přípojek TZB. */
  const nearest = (floorId: Id, at: Point, ...media: PipeMedium[]): Id | null => {
    let found: Id | null = null;
    let best = CONNECT_MM + 0.01;
    for (const m of media)
      for (const e of of(m))
        for (const id of [e.a, e.b]) {
          const n = nodes[id]!;
          const gap = Math.hypot(n.x - at.x, n.y - at.y);
          if (n.floorId === floorId && gap < best) [best, found] = [gap, key(id)];
        }
    return found;
  };

  // ---------------------------------------------------------------- co je s čím vodivě spojené
  const parent = new Map<Id, Id>();
  const root = (id: Id): Id => {
    let x = id;
    while (parent.has(x)) x = parent.get(x)!;
    return x;
  };
  for (const list of byMedium.values())
    for (const e of list) {
      const [a, b] = [root(key(e.a)), root(key(e.b))];
      if (a !== b) parent.set(a, b);
    }
  const electrode = nodesOf('electrode');
  const air = nodesOf('airTermination');
  const joints = new Set<Id>();
  const units = Object.values(p.units).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const u of units) {
    if (u.kind !== 'airRod' && u.kind !== 'earthRod' && u.kind !== 'testJoint') continue;
    const at =
      u.kind === 'airRod'
        ? nearest(u.floorId, u, 'airTermination', 'downConductor')
        : u.kind === 'earthRod'
          ? nearest(u.floorId, u, 'electrode', 'downConductor', 'bonding')
          : nearest(u.floorId, u, 'downConductor');
    if (at) (u.kind === 'airRod' ? air : u.kind === 'earthRod' ? electrode : joints).add(at);
    else
      issues.push({
        code: u.kind === 'testJoint' ? 'jointOpen' : 'rodOpen',
        at: { floorId: u.floorId, x: u.x, y: u.y },
        unitId: u.id,
      });
  }

  const devices = Object.values(p.devices)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((d) => {
      const pose = resolveDevice(p, d)?.pose;
      const symbol = itemOf(d.catalogCode)?.symbol;
      if (!pose) return [];
      const at = { floorId: d.floorId, x: pose.x, y: pose.y };
      const label = d.label || (itemOf(d.catalogCode)?.name ?? d.catalogCode);
      return [
        { id: d.id, at, symbol, label, node: nearest(d.floorId, pose, 'bonding', 'electrode') },
      ];
    });
  const mets = devices.filter((d) => d.symbol === 'met');
  const earthed = new Set([...electrode].map(root));
  const metRoots = new Set(mets.flatMap((d) => (d.node ? [root(d.node)] : [])));
  const onMet = (node: Id | null) => node !== null && metRoots.has(root(node));
  const bonds = devices
    .filter((d) => d.symbol === 'bonding')
    .map((d) => ({ deviceId: d.id, label: d.label, connected: onMet(d.node), at: d.at }));
  const spds = Object.values(p.panelDevices).filter((x) => x.kind === 'spd');
  const panels = Object.values(p.panels)
    .filter((x) => x.fedFrom === null)
    .sort(
      (a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1),
    )
    .map((x) => {
      const d = devices.find((y) => y.id === x.deviceId);
      return {
        panelId: x.id,
        label: x.label,
        connected: onMet(d?.node ?? null),
        spdTypes: spds
          .filter((y) => y.panelId === x.id)
          .map((y) => y.protection?.spd?.type ?? null),
        at: d?.at,
      };
    });

  const wanted = set.lps === true;
  const started = told.size > 0 || wanted;
  if (wanted && !air.size) issues.push({ code: 'airMissing' });
  if (set.lps === false && air.size) issues.push({ code: 'airUnwanted' });
  if (started) {
    if (!electrode.size) issues.push({ code: 'electrodeMissing' });
    if (!mets.length) issues.push({ code: 'metMissing' });
  }
  if (started || mets.length) {
    for (const d of mets)
      if (!d.node || !earthed.has(root(d.node)))
        issues.push({ code: 'metOpen', at: d.at, deviceId: d.id });
    for (const b of bonds)
      if (!b.connected) issues.push({ code: 'bondOpen', at: b.at, deviceId: b.deviceId });
    for (const x of panels)
      if (!x.connected)
        issues.push({ code: 'panelOpen', panelId: x.panelId, ...(x.at && { at: x.at }) });
  }

  // ---------------------------------------------------------------- svody
  const downEdges = [...of('downConductor')];
  const downs: (EarthingDown & { nodes: Set<Id> })[] = [];
  while (downEdges.length) {
    const first = downEdges.shift()!;
    const part = new Set([key(first.a), key(first.b)]);
    const list = [first];
    for (let i = 0; i < downEdges.length;) {
      const e = downEdges[i]!;
      if (part.has(key(e.a)) || part.has(key(e.b))) {
        part.add(key(e.a)).add(key(e.b));
        list.push(e);
        downEdges.splice(i, 1);
        i = 0;
      } else i++;
    }
    const has = (x: ReadonlySet<Id>) => [...part].some((n) => x.has(n));
    const down = {
      edgeId: first.id,
      labels: [...new Set(list.map((e) => p.routes[e.routeId]!.label))].sort(),
      lengthM: list.reduce((s, e) => s + lengthM(e), 0),
      air: has(air),
      earth: has(electrode),
      joint: has(joints),
      nextM: null,
      nodes: part,
    };
    downs.push(down);
    const about = { at: place(first.a), edgeId: first.id };
    if (!down.air) issues.push({ code: 'downNoAir', ...about });
    if (!down.earth) issues.push({ code: 'downNoEarth', ...about });
    if (!down.joint) issues.push({ code: 'downNoJoint', ...about });
  }
  // jímací vedení bez svodu
  const downRoots = new Set(downs.flatMap((d) => [...d.nodes].map(root)));
  const lone = new Set<Id>();
  for (const e of of('airTermination')) {
    const r = root(key(e.a));
    if (downRoots.has(r) || lone.has(r)) continue;
    lone.add(r);
    issues.push({ code: 'airNoDown', at: place(e.a), edgeId: e.id });
  }

  const order = spacing(downs, [of('electrode'), of('airTermination')], key, lengthM);
  if (set.minDowns !== undefined && wanted && downs.length < set.minDowns)
    issues.push({ code: 'downsFew', value: downs.length, limit: set.minDowns });
  if (set.maxSpacingM !== undefined && downs.length) {
    if (!order) issues.push({ code: 'spacingUnknown' });
    else
      for (const d of downs)
        if (d.nextM! > set.maxSpacingM + 1e-6)
          issues.push({
            code: 'spacingOver',
            at: place(p.routeEdges[d.edgeId]!.a),
            edgeId: d.edgeId,
            value: d.nextM!,
            limit: set.maxSpacingM,
          });
  }
  if (set.maxOhm !== undefined && set.measuredOhm !== undefined && set.measuredOhm > set.maxOhm)
    issues.push({ code: 'ohmOver', value: set.measuredOhm, limit: set.maxOhm });

  // ---------------------------------------------------------------- přepěťové ochrany
  if (wanted || air.size)
    for (const x of panels) {
      const about = { panelId: x.panelId, ...(x.at && { at: x.at }) };
      if (!x.spdTypes.length) issues.push({ code: 'spdMissing', ...about });
      else if (!x.spdTypes.some((t) => t?.includes('1')))
        issues.push({ code: x.spdTypes.includes(null) ? 'spdNoType' : 'spdNotT1', ...about });
    }

  const gaps = EARTHING_GAPS.filter((g) => {
    if (set[g] !== undefined) return false;
    if (g === 'lps') return true;
    if (g === 'lpsSource') return set.lps !== undefined;
    if (g === 'minDowns' || g === 'maxSpacingM') return wanted;
    if (g === 'limitsSource')
      return [set.minDowns, set.maxSpacingM, set.maxOhm].some((x) => x !== undefined);
    if (g === 'measuredBy') return set.measuredOhm !== undefined;
    return started;
  });
  return {
    lengthsM,
    downs: downs.map(({ nodes: _nodes, ...d }) => d),
    panels: panels.map(({ at: _at, ...x }) => x),
    bonds: bonds.map(({ at: _at, ...x }) => x),
    issues,
    gaps,
  };
}

/**
 * Rozestupy svodů po uzavřeném vedení, ke kterému jsou všechny připojené: po obvodovém zemniči,
 * jinak po jímacím vedení. Odbočky (k přípojnici, k tyči) se nepočítají. Vrací, zda šly určit.
 */
function spacing(
  downs: { nodes: Set<Id>; nextM: number | null }[],
  candidates: (readonly RouteEdge[])[],
  key: (id: Id) => Id,
  lengthM: (e: RouteEdge) => number,
): boolean {
  if (!downs.length) return false;
  for (const all of candidates) {
    let edges = all.filter((e) => key(e.a) !== key(e.b));
    const degree = (n: Id) => edges.filter((e) => key(e.a) === n || key(e.b) === n).length;
    for (let before = -1; before !== edges.length;) {
      before = edges.length;
      edges = edges.filter((e) => degree(key(e.a)) > 1 && degree(key(e.b)) > 1);
    }
    const ring = new Set(edges.flatMap((e) => [key(e.a), key(e.b)]));
    if (!edges.length || [...ring].some((n) => degree(n) !== 2)) continue;
    const pos = new Map<Id, number>();
    let at = key(edges[0]!.a);
    let run = 0;
    const left = [...edges];
    while (left.length) {
      pos.set(at, run);
      const i = left.findIndex((e) => key(e.a) === at || key(e.b) === at);
      if (i < 0) break;
      const [e] = left.splice(i, 1);
      run += lengthM(e!);
      at = key(e!.a) === at ? key(e!.b) : key(e!.a);
    }
    // dva oddělené okruhy: rozestup mezi nimi nedává smysl
    if (left.length) continue;
    const hits = downs.map((d) => {
      const n = [...d.nodes].find((x) => pos.has(x));
      return n === undefined ? null : { d, s: pos.get(n)! };
    });
    if (hits.includes(null)) continue;
    const sorted = (hits as { d: (typeof downs)[number]; s: number }[]).sort((a, b) => a.s - b.s);
    sorted.forEach((h, i) => {
      const next = sorted[i + 1];
      h.d.nextM = next ? next.s - h.s : run - h.s + sorted[0]!.s;
    });
    return true;
  }
  return false;
}
