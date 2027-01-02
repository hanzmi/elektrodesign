import {
  type EarthDetail,
  type EarthEnvironment,
  type EarthJointKind,
  type Id,
  type PipeMedium,
  type Project,
  earthMaterialKey,
  effectiveRouteNodes,
} from '@ed/core';
import {
  foundationTakeoff,
  pointInPolygon,
  resolveDevice,
  segmentIntersection,
} from '@ed/geometry';
import { type EarthClampCheck, clampCheck, protectionNames, protectionOpen } from './earth-clamps';
import { type EarthRuleCheck, checkEarthRules, ruleEnvironment, ruleJoints } from './earth-rules';
import { CONNECT_MM } from './network';

/** Bod v souřadnicích podlaží s výškou nad ±0. */
export interface EarthPoint {
  floorId: Id;
  x: number;
  y: number;
  zMm: number;
}
export interface EarthEdge {
  id: Id;
  routeId: Id;
  label: string;
  /** Uzly po sloučení míst, kde se dvě trasy potkají. */
  a: Id;
  b: Id;
  medium: PipeMedium | null;
  material: string | null;
  lengthM: number;
}
export interface EarthJoint {
  /** Uzel trasy; drží nastavení spoje. */
  nodeId: Id;
  kind: EarthJointKind;
  at: EarthPoint;
  /** Úseky, které se tu potkají; první dva jsou u odbočky průběžný vodič. */
  edgeIds: Id[];
  materials: (string | null)[];
  environment: EarthEnvironment | null;
  /** Provedení i s přesahem zadaným jen u tohoto spoje. */
  detail: EarthDetail | null;
  /** Detail je výjimka jen u tohoto spoje. */
  own: boolean;
  /** Úsek, jehož díl nese přesah; null = podle pořadí. */
  overId: Id | null;
  /** Skutečné svorky a jejich polohy v přesahu. */
  clamps: EarthClampCheck;
  /** Požadavky projektu, výrobce a normy zvlášť. */
  rules: EarthRuleCheck;
  /** Zapsaná kontrola a co se od ní změnilo. */
  checked: { on: string; by: string; changed: EarthJointAspect[] } | null;
  /** Proč spoj ještě není vyřešený. */
  issues: EarthJointIssue[];
}
/**
 * detail = není vybraný, kind = detail pro tento druh není, material a environment = výrobce ho pro
 * vodič nebo prostředí neuvádí, unverified = u detailu chybí, pro co platí, protection = není
 * rozhodnuto o ochraně, amount = chybí spotřeba ochrany na spoj, noMaterial = úsek nemá vodič,
 * clampMissing = některá svorka není osazená, clampOut = tělo vyčnívá z přesahu, clampOverlap = těla
 * se překrývají, clampWide = vodič je širší, než svorka pojme, clampProfile =
 * vodič je mimo rozsah profilů svorky, ruleUnder a ruleUnknown = závazný
 * požadavek není splněný nebo ho nejde ověřit, ruleConflict = podklady požadují různý počet,
 * stale = po zapsané kontrole se spoj změnil.
 */
export type EarthJointIssue =
  | 'detail'
  | 'kind'
  | 'material'
  | 'environment'
  | 'unverified'
  | 'protection'
  | 'amount'
  | 'noMaterial'
  | 'clampMissing'
  | 'clampOut'
  | 'clampOverlap'
  | 'clampWide'
  | 'clampProfile'
  | 'ruleUnder'
  | 'ruleUnknown'
  | 'ruleConflict'
  | 'stale';
/** Spoj s takovým nálezem nejde sestavit podle nákresu. */
export const EARTH_JOINT_FATAL: readonly EarthJointIssue[] = [
  'clampMissing',
  'clampOut',
  'clampOverlap',
  'clampWide',
  'clampProfile',
  'ruleUnder',
  'ruleConflict',
];
export type EarthJointAspect =
  'kind' | 'place' | 'conductor' | 'product' | 'geometry' | 'protection' | 'rules';
export interface EarthCrossing {
  edgeIds: [Id, Id];
  at: EarthPoint;
  /** Svislá vzdálenost vedení; do 1 mm je jde spojit. */
  gapMm: number;
}
export interface EarthLeadPath {
  id: Id;
  /** Úseky od zemniče ke konci, reverse = proti směru úseku. */
  edges: { id: Id; reverse: boolean }[];
  startNodeId: Id;
  endNodeId: Id;
  /** Cesta začíná na zemniči. */
  earthed: boolean;
}
/** Oblouk místo zlomu. savedMm = o kolik je vodič kratší než lomená čára. */
export interface EarthArc {
  radiusMm: number;
  savedMm: number;
  /** Oblouk se mezi sousední uzly nevejde a délka zůstává podle lomené čáry. */
  fits: boolean;
}
export interface EarthNetwork {
  edges: EarthEdge[];
  joints: EarthJoint[];
  /** Místa, kde se vedení v půdorysu kříží bez spojení. */
  crossings: EarthCrossing[];
  /** Konce bez dalšího vodiče, prvku nebo tyče. */
  openEnds: { nodeId: Id; edgeId: Id; at: EarthPoint }[];
  /** Průběžné ohyby stejného vodiče; spoj na nich nevzniká. */
  bends: {
    nodeId: Id;
    at: EarthPoint;
    deg: number;
    /** Zakulacení podle podkladu vodiče; null = poloměr není zadaný a platí délka lomené čáry. */
    arc: EarthArc | null;
  }[];
  /** Vodiče, které uzlem procházejí vcelku. */
  passes: { nodeId: Id; edgeIds: [Id, Id]; deg: number; arc: EarthArc | null }[];
  /** Cesty vývodů od zemniče ke konci; ztracený konec cestu nemá. */
  leads: EarthLeadPath[];
  /** Uzavřená smyčka: každý uzel zemniče má aspoň dvě větve, null = bez zemniče. */
  closed: boolean | null;
}

const INPUTS = [
  'routes',
  'routeEdges',
  'routeNodes',
  'floors',
  'units',
  'devices',
  'panels',
  'catalogItems',
  'openings',
  'assemblies',
  'earthwork',
  'earthing',
  'foundation',
  'walls',
  'wallNodes',
  'rooms',
  'floorOrder',
] as const;
let last: { project: Project; result: EarthNetwork } | undefined;
/** Jediný popis spojení pro nákres, kontrolu, výkaz i MCP. */
export function earthingNetwork(p: Project): EarthNetwork {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p);
  last = { project: p, result };
  return result;
}

function compute(p: Project): EarthNetwork {
  const nodes = effectiveRouteNodes(p);
  const point = (id: Id): EarthPoint => {
    const { floorId, x, y, zMm } = nodes[id]!;
    return { floorId, x, y, zMm: (p.floors[floorId]?.elevationMm ?? 0) + zMm };
  };
  // uzly dvou tras na stejném místě jsou jeden spoj
  const byPlace = new Map<string, Id>();
  const same = (id: Id): Id => {
    const { x, y, zMm } = point(id);
    const key = [x, y, zMm].map(Math.round).join();
    const first = byPlace.get(key);
    if (first) return first;
    byPlace.set(key, id);
    return id;
  };
  const edges = Object.values(p.routeEdges)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((e): EarthEdge[] => {
      const route = p.routes[e.routeId];
      if (route?.discipline !== 'earthing' || !nodes[e.a] || !nodes[e.b]) return [];
      const [a, b] = [point(e.a), point(e.b)];
      return [
        {
          id: e.id,
          routeId: e.routeId,
          label: route.label,
          a: same(e.a),
          b: same(e.b),
          medium: route.medium ?? null,
          material: route.material ?? null,
          lengthM: Math.hypot(a.x - b.x, a.y - b.y, a.zMm - b.zMm) / 1000,
        },
      ];
    });
  const at = new Map<Id, EarthEdge[]>();
  for (const e of edges) for (const n of [e.a, e.b]) at.set(n, [...(at.get(n) ?? []), e]);

  // ---- tyče, jímače a prvky u konců
  const near = (floorId: Id, v: { x: number; y: number }, media: readonly PipeMedium[]) => {
    let best: Id | null = null;
    let limit = CONNECT_MM + 0.01;
    for (const [id, list] of at) {
      const n = nodes[id]!;
      const gap = Math.hypot(n.x - v.x, n.y - v.y);
      if (n.floorId !== floorId || gap >= limit) continue;
      if (!list.some((e) => e.medium && media.includes(e.medium))) continue;
      [best, limit] = [id, gap];
    }
    return best;
  };
  const rods = new Set<Id>();
  const ended = new Set<Id>();
  for (const u of Object.values(p.units)) {
    const media: PipeMedium[] | null =
      u.kind === 'airRod'
        ? ['airTermination', 'downConductor']
        : u.kind === 'earthRod'
          ? ['electrode', 'downConductor', 'bonding']
          : u.kind === 'testJoint'
            ? ['downConductor']
            : null;
    const n = media && near(u.floorId, u, media);
    if (!n) continue;
    ended.add(n);
    // zkušební svorka je sama výrobek ve výkazu
    if (u.kind !== 'testJoint') rods.add(n);
    else rods.delete(n);
  }
  const tests = new Set(
    Object.values(p.units).flatMap((u) =>
      u.kind === 'testJoint' ? (near(u.floorId, u, ['downConductor']) ?? []) : [],
    ),
  );

  // ---- prostředí podle základů
  const f = foundationTakeoff(p);
  const ground = p.foundation?.groundMm ?? null;
  const environment = (v: EarthPoint): EarthEnvironment | null => {
    const inside = (x: { polygon: { x: number; y: number }[]; z0: number; z1: number }) =>
      v.zMm > x.z0 && v.zMm < x.z1 && pointInPolygon(v, x.polygon);
    const own = f.pieces.filter((x) => x.floorId === v.floorId);
    const slab = f.slab && v.floorId === f.floorId ? f.slab : null;
    if (own.some(inside) || (slab && f.polygons.some((polygon) => inside({ ...slab, polygon }))))
      return 'concrete';
    return ground === null ? null : v.zMm < ground ? 'soil' : 'air';
  };

  const work = p.earthwork;
  const leads = (work?.leads ?? []).flatMap((x): EarthLeadPath[] => {
    // uzel mohl splynout s jinou trasou na stejném místě
    const end =
      edges.find((e) => p.routeEdges[e.id]!.a === x.endNodeId)?.a ??
      edges.find((e) => p.routeEdges[e.id]!.b === x.endNodeId)?.b;
    // konec na zemniči nebo v rozvětvení není vývod
    if (!end || at.get(end)?.length !== 1) return [];
    let edge: EarthEdge | undefined = at.get(end)![0];
    const path: EarthLeadPath['edges'] = [];
    let node = end;
    while (edge) {
      const last: EarthEdge = edge;
      path.unshift({ id: last.id, reverse: last.b !== node });
      node = last.a === node ? last.b : last.a;
      const list: EarthEdge[] = at.get(node)!;
      const next = list.find((e) => e.id !== last.id);
      const goesOn =
        list.length === 2 && next && (next.medium !== 'electrode' || last.medium === 'electrode');
      edge = goesOn && !path.some((v) => v.id === next.id) ? next : undefined;
    }
    const used = new Set(path.map((v) => v.id));
    const earthed = at.get(node)!.some((e) => e.medium === 'electrode' && !used.has(e.id));
    return [{ id: x.id, edges: path, startNodeId: node, endNodeId: end, earthed }];
  });
  const spare = new Set(
    leads.flatMap((x) =>
      work!.leads.find((v) => v.id === x.id)!.purpose === 'spare' ? [x.endNodeId] : [],
    ),
  );
  const details = new Map(work?.details.map((x) => [x.id, x]));
  const joints: EarthJoint[] = [];
  const bends: EarthNetwork['bends'] = [];
  const openEnds: EarthNetwork['openEnds'] = [];
  const passes: EarthNetwork['passes'] = [];
  for (const [nodeId, list] of at) {
    const here = point(nodeId);
    const dir = (e: EarthEdge) => {
      const o = point(e.a === nodeId ? e.b : e.a);
      const v = [o.x - here.x, o.y - here.y, o.zMm - here.zMm];
      const len = Math.hypot(...v) || 1;
      return v.map((c) => c / len);
    };
    const setting = work?.joints[nodeId];
    // průběžný vodič: dvojice stejného materiálu s nejmenším ohybem, přednostně téže trasy
    const left = [...list];
    const through: { pair: [EarthEdge, EarthEdge]; deg: number }[] = [];
    while (left.length > 1) {
      let best: { i: number; j: number; score: number; deg: number } | null = null;
      for (let i = 0; i < left.length; i++)
        for (let j = i + 1; j < left.length; j++) {
          const [a, b] = [left[i]!, left[j]!];
          if (a.material !== b.material || a.medium !== b.medium) continue;
          const [u, v] = [dir(a), dir(b)];
          const cos = u.reduce((s, c, k) => s + c * v[k]!, 0);
          const deg = 180 - (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
          const score = deg + (a.routeId === b.routeId ? 0 : 0.5);
          if (!best || score < best.score - 1e-6) best = { i, j, score, deg };
        }
      if (!best) break;
      const [a, b] = [left[best.i]!, left[best.j]!];
      through.push({ pair: [a, b], deg: best.deg });
      left.splice(best.j, 1);
      left.splice(best.i, 1);
    }
    let kind: EarthJointKind | null = null;
    if (list.length === 1) {
      if (rods.has(nodeId)) kind = 'rod';
      else if (!ended.has(nodeId) && !spare.has(nodeId) && !atDevice(p, here))
        openEnds.push({ nodeId, edgeId: list[0]!.id, at: here });
    } else if (through.length === 1 && !left.length) {
      if (rods.has(nodeId)) kind = 'rod';
      else if (setting?.split) kind = 'splice';
      else if (through[0]!.deg > 1)
        bends.push({ nodeId, at: here, deg: through[0]!.deg, arc: null });
    } else if (through.length === 1 && left.length === 1) kind = 'tee';
    else if (through.length === 2 && !left.length) kind = 'cross';
    else if (list.length === 2) kind = 'transition';
    else kind = 'multi';
    // ve zkušebním místě spojuje vodiče zkušební svorka
    const test = tests.has(nodeId) && list.length <= 2;
    if (test) kind = null;
    if (kind !== 'splice' && !test)
      for (const { pair, deg } of through)
        passes.push({ nodeId, edgeIds: [pair[0].id, pair[1].id], deg, arc: null });
    if (!kind) continue;
    const ordered = [...through.flatMap((x) => x.pair), ...left];
    const materials = [...new Set(ordered.map((e) => e.material))];
    const env = environment(here);
    const own = !!setting?.detailId && details.has(setting.detailId);
    const chosen = details.get(own ? setting!.detailId! : (work?.defaults[kind] ?? ('' as Id)));
    const detail =
      chosen && setting?.lapMm !== undefined ? { ...chosen, lapMm: setting.lapMm } : chosen;
    const issues: EarthJointIssue[] = [];
    if (materials.includes(null)) issues.push('noMaterial');
    if (!detail) issues.push('detail');
    else {
      if (!detail.kinds.includes(kind)) issues.push('kind');
      if (!detail.materials.length || !detail.environments.length) issues.push('unverified');
      if (detail.materials.length && materials.some((m) => m && !fits(detail.materials, m)))
        issues.push('material');
      if (detail.environments.length && env && !detail.environments.includes(env))
        issues.push('environment');
      if (detail.protection.kind === 'unset') issues.push('protection');
      if (protectionOpen(detail)) issues.push('amount');
    }
    const clamps = clampCheck(kind, detail ?? null, setting, materials);
    if (clamps.missing.length) issues.push('clampMissing');
    if (clamps.out.length) issues.push('clampOut');
    if (clamps.overlaps.length) issues.push('clampOverlap');
    if (clamps.wide.length) issues.push('clampWide');
    if (clamps.outside.length) issues.push('clampProfile');
    const ends = ordered.map((e) => environment(point(e.a === nodeId ? e.b : e.a)));
    const rules = checkEarthRules(work?.rules ?? [], {
      joints: ruleJoints(kind, detail ?? null, ordered.at(-1)!.material),
      places: ruleEnvironment(env, ends),
      lps: ordered.some(
        (e) =>
          e.medium === 'airTermination' ||
          e.medium === 'downConductor' ||
          (e.medium === 'electrode' && p.earthing?.lps === true),
      ),
      ...{ detail: detail ?? null, materials, clamps },
    });
    const must = rules.results.filter((x) => x.level === 'must');
    if (must.some((x) => x.state === 'under')) issues.push('ruleUnder');
    if (must.some((x) => x.state === 'unknown')) issues.push('ruleUnknown');
    if (rules.conflict.length) issues.push('ruleConflict');
    const state = jointState({ kind, detail: detail ?? null, materials, clamps, rules });
    const old = setting?.checked;
    const changed = ASPECTS.filter((k) => old && old.state[k] !== state[k]);
    if (changed.length) issues.push('stale');
    joints.push({
      nodeId,
      kind,
      at: here,
      edgeIds: ordered.map((e) => e.id),
      materials,
      environment: env,
      detail: detail ?? null,
      own,
      overId: list.find((e) => e.id === setting?.over)?.id ?? null,
      ...{ clamps, rules },
      checked: old ? { on: old.on, by: old.by, changed } : null,
      issues,
    });
  }

  roundBends(p, edges, passes);
  for (const x of bends) x.arc = passes.find((v) => v.nodeId === x.nodeId)?.arc ?? null;

  // ---- křížení bez spojení
  const crossings: EarthCrossing[] = [];
  edges.forEach((e, i) => {
    for (const g of edges.slice(i + 1)) {
      if ([e.a, e.b].some((n) => n === g.a || n === g.b)) continue;
      const [a, b, c, d] = [e.a, e.b, g.a, g.b].map(point) as [
        EarthPoint,
        EarthPoint,
        EarthPoint,
        EarthPoint,
      ];
      if (a.floorId !== b.floorId || a.floorId !== c.floorId || a.floorId !== d.floorId) continue;
      const hit = segmentIntersection(a, b, c, d);
      if (!hit) continue;
      const z1 = a.zMm + (b.zMm - a.zMm) * hit.t;
      const z2 = c.zMm + (d.zMm - c.zMm) * hit.u;
      crossings.push({
        edgeIds: [e.id, g.id],
        at: { floorId: a.floorId, ...hit.point, zMm: z1 },
        gapMm: Math.abs(z1 - z2),
      });
    }
  });

  // smyčka zemniče: po odříznutí odboček musí něco zůstat
  const ring = new Map<Id, Set<Id>>();
  for (const e of edges)
    if (e.medium === 'electrode' && e.a !== e.b)
      for (const [x, y] of [
        [e.a, e.b],
        [e.b, e.a],
      ] as const)
        ring.set(x, (ring.get(x) ?? new Set()).add(y));
  const closed = ring.size ? hasLoop(ring) : null;
  joints.sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1));
  return { edges, joints, crossings, openEnds, bends, passes, leads, closed };
}

const ASPECTS: readonly EarthJointAspect[] = [
  'kind',
  'place',
  'conductor',
  'product',
  'geometry',
  'protection',
  'rules',
];
/** Otisk toho, co rozhoduje o provedení spoje; ukládá se s kontrolou a pozná pozdější změnu. */
export function jointState(
  j: Pick<EarthJoint, 'kind' | 'detail' | 'materials' | 'clamps' | 'rules'>,
): Record<EarthJointAspect, string> {
  const { clamp, protection } = j.detail ?? {};
  const r = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
  const parts: Record<EarthJointAspect, unknown> = {
    kind: j.kind,
    place: [j.rules.case.places, j.rules.case.lps],
    conductor: j.materials.map((m) => m && earthMaterialKey(m)),
    product: clamp
      ? [clamp.name, clamp.code, clamp.lengthMm ?? null, ...(clamp.profile ? [clamp.profile] : [])]
      : null,
    geometry: [
      r(j.clamps.lapMm),
      j.clamps.bodies.map((x) => [x.mark, x.fitted, x.axisMm === null ? null : r(x.axisMm)]),
    ],
    protection:
      protection?.kind === 'product' ? protectionNames(j.detail) : (protection?.kind ?? null),
    rules: j.rules.results.map((x) => [x.origin, x.param, x.level, x.want]),
  };
  return Object.fromEntries(
    Object.entries(parts).map(([k, v]) => [k, JSON.stringify(v).slice(0, 4000)]),
  ) as Record<EarthJointAspect, string>;
}

/** Doložené zakulacení: z obou ramen ubude tečna a přibude polovina oblouku. */
function roundBends(p: Project, edges: EarthEdge[], passes: EarthNetwork['passes']) {
  const radius = new Map(
    p.earthwork?.stock.flatMap((x) =>
      x.bendRadiusMm ? [[earthMaterialKey(x.material), x.bendRadiusMm] as const] : [],
    ),
  );
  if (!radius.size) return;
  const byId = new Map(edges.map((e) => [e.id, e]));
  const taken = new Map<Id, number>();
  const bent = passes.flatMap((x) => {
    const material = byId.get(x.edgeIds[0])!.material;
    const r = material && radius.get(earthMaterialKey(material));
    if (!r || x.deg <= 1) return [];
    const rad = (x.deg * Math.PI) / 180;
    // u obrácení směru o 180° tečna neexistuje
    const tangent = x.deg > 179 ? Infinity : r * Math.tan(rad / 2);
    for (const e of x.edgeIds) taken.set(e, (taken.get(e) ?? 0) + tangent);
    return [{ pass: x, r, saved: 2 * tangent - r * rad }];
  });
  const room = new Map(
    [...taken].map(([id, mm]) => [id, mm <= byId.get(id)!.lengthM * 1000 + 1e-6]),
  );
  for (const { pass, r, saved } of bent) {
    const fits = pass.edgeIds.every((e) => room.get(e));
    pass.arc = { radiusMm: r, savedMm: fits ? saved : 0, fits };
    if (fits) for (const e of pass.edgeIds) byId.get(e)!.lengthM -= saved / 2000;
  }
}

/** Shoda označení vodiče bez ohledu na mezery a znak násobení. */
const fits = (list: readonly string[], material: string) =>
  list.some((x) => earthMaterialKey(x) === earthMaterialKey(material));

/** Přípojnice, vývod pospojování nebo rozvaděč, ke kterému vodič vede. */
function atDevice(p: Project, v: EarthPoint): boolean {
  const own = new Set(
    p.catalogItems.flatMap((x) =>
      x['symbol'] === 'met' || x['symbol'] === 'bonding' ? [x.code] : [],
    ),
  );
  const panels = new Set(Object.values(p.panels).map((x) => x.deviceId));
  return Object.values(p.devices).some((d) => {
    if (d.floorId !== v.floorId) return false;
    if (!/^GEN-(MET|POSP)$/.test(d.catalogCode) && !own.has(d.catalogCode) && !panels.has(d.id))
      return false;
    const pose = resolveDevice(p, d)?.pose;
    return !!pose && Math.hypot(pose.x - v.x, pose.y - v.y) <= CONNECT_MM;
  });
}

function hasLoop(links: Map<Id, Set<Id>>): boolean {
  const next = [...links].filter(([, v]) => v.size === 1).map(([k]) => k);
  for (const n of next) {
    const [to] = links.get(n) ?? [];
    links.delete(n);
    if (!to) continue;
    const rest = links.get(to);
    rest?.delete(n);
    if (rest?.size === 1) next.push(to);
    if (!rest?.size) links.delete(to);
  }
  return links.size > 0;
}
