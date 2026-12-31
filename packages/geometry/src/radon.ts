import {
  type Id,
  type PipeRun,
  type Project,
  type RadonDistance,
  type RadonField,
  type RadonRecord,
  emptyRadon,
  isPipeStick,
} from '@ed/core';
import { type FoundationLayerTakeoff, foundationTakeoff } from './foundation';
import { type PipeClash, pipeCentre, pipeClashes, segmentGap } from './pipe-clash';
import { floorWalls } from './plan';
import { type PlacedPipe, type V3, betweenFloors, pipeAssemblies } from './pipes';
import { pointInPolygon } from './polygon';
import { type Trap, regionParts, regionTraps } from './region';
import { planeZ, roofTakeoff } from './roof';
import type { Vec2 } from './vec2';

/** Souvislá část propustné vrstvy mezi pasy, stěnami z tvárnic a ručními předěly. */
export interface RadonRegion {
  index: number;
  traps: Trap[];
  areaM2: number;
  /** Místo uvnitř, kterým se pole potvrdí. */
  at: Vec2;
  fieldId: Id | null;
}
export interface RadonStep {
  partId: Id;
  /** Konec, kterým trasa do dílu vstoupí a kterým z něj pokračuje; null = začátek nebo vyústění. */
  from: number | null;
  to: number | null;
}
/** Děrovaná trubka nebo odsávací místo. */
export interface RadonCollector {
  partId: Id;
  runId: Id;
  mark: string;
  at: V3;
  regionIndex: number | null;
  /** Leží výškou v propustné vrstvě; null = vrstva není vybraná. */
  inLayer: boolean | null;
  /** Cesta až ven; null = žádná není. */
  path: RadonStep[] | null;
  /** Kde větev bez cesty končí. */
  stop: { partId: Id; end: number; at: V3 } | null;
}
export interface RadonFieldState {
  field: RadonField;
  regionIndex: number | null;
  areaM2: number | null;
  collectors: Id[];
  /**
   * connected = sběrné místo má cestu ven, linked = odvětrá se přes schválené propojení,
   * blocked = sběrné místo cestu nemá, empty = v poli nic není, exempt = výjimka s důvodem,
   * lost = místo pole už v žádné části vrstvy neleží.
   */
  state: 'connected' | 'linked' | 'blocked' | 'empty' | 'exempt' | 'lost';
}
export type RadonPassageGap = 'solution' | 'seal' | 'barrier';
export interface RadonOutlet {
  partId: Id;
  runId: Id;
  mark: string;
  at: V3;
  /** Výška nad skladbou střechy; null = nad místem střecha není. */
  aboveRoofMm: number | null;
  /** Nejkratší vzdálenost k oknu nebo dveřím v obvodové stěně a k sání vzduchu. */
  windowMm: number | null;
  intakeMm: number | null;
}
export interface RadonDistanceCheck extends RadonDistance {
  outlet: RadonOutlet | null;
  actualMm: number | null;
  ok: boolean | null;
}
export type RadonIssueCode =
  | 'mode'
  | 'survey'
  | 'design'
  | 'layer'
  /** Část vrstvy, kterou nikdo nepotvrdil jako pole. */
  | 'region'
  | 'fieldLost'
  /** Dvě potvrzená pole leží v jedné souvislé části vrstvy. */
  | 'fieldTwice'
  | 'fieldEmpty'
  | 'fieldBlocked'
  /** Sběrné místo leží výškou mimo propustnou vrstvu. */
  | 'offLayer'
  /** Děrovaná trubka mimo pole: v pasu, desce nebo za hranicí vrstvy. */
  | 'drainPlace'
  | 'passage'
  | 'lowPoint'
  | 'fanMissing'
  | 'fanExtra'
  | 'fanReserve'
  | 'fanDirection'
  /** Odvětrávané pole ventilátor míjí. */
  | 'fanBypass'
  | 'fanData'
  | 'fanPower'
  | 'fanService'
  | 'distance'
  | 'distanceUnknown'
  | 'record';
export interface RadonIssue {
  code: RadonIssueCode;
  runId: Id | null;
  partId: Id | null;
  at: V3 | null;
  fieldId: Id | null;
  regionIndex: number | null;
  /** Značka dílu, název pole nebo dokladu. */
  name: string;
  value?: number;
  limit?: number;
  gaps?: RadonPassageGap[];
  recordId?: Id;
}
export interface RadonReport {
  floorId: Id | null;
  layer: FoundationLayerTakeoff | null;
  regions: RadonRegion[];
  fields: RadonFieldState[];
  /** Kolik potvrzených polí bez výjimky má cestu k vyústění. */
  connected: number;
  total: number;
  collectors: RadonCollector[];
  outlets: RadonOutlet[];
  /** Prostupy; navazující díly v téže konstrukci jsou jeden prostup. */
  passages: {
    clash: PipeClash;
    use: PipeRun['use'];
    marks: string[];
    partIds: Id[];
    gaps: RadonPassageGap[];
    done: boolean;
  }[];
  distances: RadonDistanceCheck[];
  lowPoints: { partId: Id; runId: Id; mark: string; at: V3 }[];
  /** Kde stoupačka prochází úrovněmi podlaží. */
  levels: { floorId: Id; name: string; partId: Id; mark: string; zMm: number }[];
  /** Skutečné délky namontovaných kusů, každý jednou. */
  lengths: { drainMm: number; solidMm: number };
  records: { record: RadonRecord; mark: string | null; state: 'valid' | 'changed' | 'gone' }[];
  /** Co se dá doložit; koncentraci radonu aplikace neposuzuje. */
  proof: {
    survey: boolean;
    design: boolean;
    inspection: boolean;
    effect: 'unverified' | 'measured' | 'recheck';
  };
  issues: RadonIssue[];
}

const at2 = (v: V3): Vec2 => ({ x: v[0], y: v[1] });
const inTrap = (t: Trap, q: Vec2) => {
  if (q.y < t.v0 || q.y > t.v1) return false;
  const k = (q.y - t.v0) / (t.v1 - t.v0);
  return q.x >= t.l0 + (t.l1 - t.l0) * k && q.x <= t.r0 + (t.r1 - t.r0) * k;
};
export const inRadonRegion = (r: Pick<RadonRegion, 'traps'>, q: Vec2) =>
  r.traps.some((t) => inTrap(t, q));

/** Menší kousky vznikají jen přesahem vrstvy za líc pasu. */
const SLIVER_MM2 = 100_000;
/** Části propustné vrstvy v souřadnicích nejnižšího podlaží. */
export function radonRegions(p: Project): Pick<RadonReport, 'floorId' | 'layer' | 'regions'> {
  const t = foundationTakeoff(p);
  const r = p.radon;
  const layer = (r?.layer && t.layers.find((x) => x.name === r.layer)) || null;
  if (!layer || !t.floorId) return { floorId: t.floorId, layer, regions: [] };
  const cuts = (x: { z0: number; z1: number }) => x.z1 > layer.z0 + 1 && x.z0 < layer.z1 - 1;
  const walls = [
    ...t.pieces.filter(cuts).map((x) => x.polygon),
    ...t.blockWalls.flatMap((x) => (cuts({ z0: x.baseMm, z1: x.topMm }) ? x.polygons : [])),
    ...r!.dividers.map(({ a, b }) => {
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const [nx, ny] = [(a.y - b.y) / l, (b.x - a.x) / l];
      return [
        { x: a.x + nx, y: a.y + ny },
        { x: b.x + nx, y: b.y + ny },
        { x: b.x - nx, y: b.y - ny },
        { x: a.x - nx, y: a.y - ny },
      ];
    }),
  ];
  const n = layer.polygons.length;
  const traps = regionTraps([...layer.polygons, ...walls], (inside) => {
    const first = inside.indexOf(true);
    return first >= 0 && first < n && inside.indexOf(true, n) < 0;
  });
  const parts = regionParts(traps)
    .filter((x) => x.areaMm2 > SLIVER_MM2)
    .sort((a, b) => a.v0 - b.v0 || a.u0 - b.u0);
  const regions = parts.map((x, index): RadonRegion => {
    const size = (v: Trap) => (v.r0 - v.l0 + v.r1 - v.l1) * (v.v1 - v.v0);
    const big = x.traps.reduce((a, b) => (size(b) > size(a) ? b : a));
    return {
      index,
      traps: x.traps,
      areaM2: x.areaMm2 / 1e6,
      at: { x: (big.l0 + big.l1 + big.r0 + big.r1) / 4, y: (big.v0 + big.v1) / 2 },
      fieldId: null,
    };
  });
  for (const x of regions) x.fieldId = r!.fields.find((f) => inRadonRegion(x, f.at))?.id ?? null;
  return { floorId: t.floorId, layer, regions };
}

/** Otisk provedení dílu nebo celé soustavy; mění se s polohou, výrobkem i řešením prostupů. */
export function radonBasis(p: Project, partId: Id | null): string {
  const own = pipeAssemblies(p).filter((a) => a.run.use === 'radon');
  const rows = own
    .flatMap((a) => a.parts)
    .filter((x) => !partId || x.part.id === partId)
    .map((x) => [
      ...[x.part.id, x.part.productId, x.part.trimMm, x.part.plainMm],
      x.ends.map((e) => e.at.map((v) => Math.round(v))),
      (p.pipework?.passages ?? [])
        .filter((v) => v.partId === x.part.id)
        .map((v) => [v.kind, v.stripId, v.solution, v.seal, v.barrier]),
    ]);
  const r = p.radon;
  const text = JSON.stringify([
    rows,
    partId ? null : [r?.mode, r?.layer, r?.fields.map((x) => [x.id, x.at, x.exempt]), r?.links],
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

interface Node {
  x: PlacedPipe;
  run: PipeRun;
}
const INPUTS = [
  'radon',
  'pipework',
  'foundation',
  'floors',
  'floorOrder',
  'walls',
  'wallNodes',
  'rooms',
  'openings',
  'units',
  'roofs',
  'devices',
  'routes',
  'routeEdges',
  'routeNodes',
  'panels',
] as const;
let last: { project: Project; result: RadonReport } | undefined;
/** Jediná kontrola odvětrání podloží pro nákres, výkaz, listy i MCP. */
export function radonReport(p: Project): RadonReport {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p);
  last = { project: p, result };
  return result;
}

function compute(p: Project): RadonReport {
  const r = p.radon ?? emptyRadon();
  const { floorId, layer, regions } = radonRegions(p);
  const assemblies = pipeAssemblies(p);
  const own = assemblies.filter((a) => a.run.use === 'radon');
  const nodes = new Map<Id, Node>(
    own.flatMap((a) => a.parts.map((x) => [x.part.id, { x, run: a.run }] as const)),
  );
  const issues: RadonIssue[] = [];
  const push = (code: RadonIssueCode, name: string, rest: Partial<RadonIssue> = {}) =>
    issues.push({
      ...{ code, name, runId: null, partId: null, at: null, fieldId: null, regionIndex: null },
      ...rest,
    });
  const ofPart = ({ x, run }: Node, at: V3 = pipeCentre(x)) => ({
    ...{ runId: run.id, partId: x.part.id, at },
  });
  const toBase = (run: PipeRun, v: V3): V3 => {
    const w = floorId ? betweenFloors(p, run.floorId, floorId, at2(v)) : at2(v);
    return [w.x, w.y, v[2]];
  };

  // ---- cesty ven
  // spoj se špatným koncem nebo mimo dosah cestu nevytváří
  const broken = new Set(
    own.flatMap((a) =>
      a.issues.flatMap((i) =>
        ['joint', 'profile', 'target', 'targetGone', 'targetProfile'].includes(i.code) && i.partId
          ? [`${i.partId}/${i.end}`]
          : [],
      ),
    ),
  );
  const joins = new Map<string, { partId: Id; end: number }>();
  const join = (a: { partId: Id; end: number }, b: { partId: Id; end: number }) => {
    joins.set(`${a.partId}/${a.end}`, b);
    joins.set(`${b.partId}/${b.end}`, a);
  };
  const exits = new Set<string>();
  for (const { x, run } of nodes.values())
    for (const e of x.ends) {
      const key = `${x.part.id}/${e.index}`;
      const here = { partId: x.part.id, end: e.index };
      if (broken.has(key)) continue;
      if (e.mate) join(here, e.mate);
      else if (e.start) {
        // začátek sestavy: navazuje na jinou, nebo je to zadané místo vyústění
        const target = run.startTarget;
        if (target?.kind === 'end' && nodes.has(target.partId)) join(here, target);
        else if (target?.kind === 'place' && run.from === 'outlet') exits.add(key);
      } else if (e.mark?.target?.kind === 'end') {
        // napojení na odvětrání, jiné médium se sloučit nesmí
        if (nodes.has(e.mark.target.partId)) join(here, e.mark.target);
      } else if (e.mark?.state === 'outlet') exits.add(key);
      if (x.product.family === 'outlet') exits.add(`${x.part.id}/-`);
    }
  const wayOut = (start: Id) => {
    const seen = new Map<Id, { prev: Id | null; from: number | null; out: number | null }>();
    seen.set(start, { prev: null, from: null, out: null });
    let found: { partId: Id; to: number | null } | null = null;
    let stop: RadonCollector['stop'] = null;
    for (const [partId] of seen) {
      const { x, run } = nodes.get(partId)!;
      if (exits.has(`${partId}/-`)) {
        found = { partId, to: null };
        break;
      }
      const out = x.ends.find((e) => exits.has(`${partId}/${e.index}`));
      if (out) {
        found = { partId, to: out.index };
        break;
      }
      for (const e of x.ends) {
        const next = joins.get(`${partId}/${e.index}`);
        if (!next) {
          // zaslepený konec není příčina, chybějící spoj ano
          const known = e.mark?.state === 'closed' || (e.start && run.from === 'inlet');
          if (!known) stop = { partId, end: e.index, at: e.at };
        } else if (!seen.has(next.partId))
          seen.set(next.partId, { prev: partId, from: next.end, out: e.index });
      }
    }
    if (!found) return { path: null, stop };
    const path: RadonStep[] = [];
    let step: { partId: Id; to: number | null } | null = found;
    while (step) {
      const { prev, from, out }: { prev: Id | null; from: number | null; out: number | null } =
        seen.get(step.partId)!;
      path.unshift({ ...step, from });
      step = prev ? { partId: prev, to: out } : null;
    }
    return { path, stop: null };
  };

  // ---- pole a sběrná místa
  const collectors: RadonCollector[] = [];
  for (const node of nodes.values()) {
    const { x, run } = node;
    if (x.product.family !== 'drain' && x.product.family !== 'suction') continue;
    const at = toBase(run, pipeCentre(x));
    const inLayer = layer ? at[2] >= layer.z0 - 0.5 && at[2] <= layer.z1 + 0.5 : null;
    const spots =
      x.product.family === 'drain' ? [at, ...x.ends.map((e) => toBase(run, e.at))] : [at];
    const regionIndex = regions.find((v) => inRadonRegion(v, at2(at)))?.index ?? null;
    collectors.push({
      ...{ partId: x.part.id, runId: run.id, mark: x.mark, at, regionIndex, inLayer },
      ...wayOut(x.part.id),
    });
    if (layer && !spots.every((v) => regions.some((g) => inRadonRegion(g, at2(v)))))
      push('drainPlace', x.mark, ofPart(node));
    else if (inLayer === false) push('offLayer', x.mark, { ...ofPart(node), value: at[2] });
  }
  const linkedTo = (id: Id) => {
    const group = new Set([id]);
    for (const x of group)
      for (const l of r.links) {
        if (l.a === x) group.add(l.b);
        if (l.b === x) group.add(l.a);
      }
    return group;
  };
  const serving = (f: RadonField) => {
    const region = regions.find((x) => inRadonRegion(x, f.at));
    return {
      region,
      list: collectors.filter((c) => region && c.regionIndex === region.index && c.inLayer),
    };
  };
  const open = new Set(
    r.fields.filter((f) => serving(f).list.some((c) => c.path)).map((f) => f.id),
  );
  const fields = r.fields.map((field): RadonFieldState => {
    const { region, list } = serving(field);
    const state = !region
      ? 'lost'
      : open.has(field.id)
        ? 'connected'
        : [...linkedTo(field.id)].some((x) => open.has(x))
          ? 'linked'
          : field.exempt
            ? 'exempt'
            : list.length
              ? 'blocked'
              : 'empty';
    const spot: V3 | null = layer ? [field.at.x, field.at.y, (layer.z0 + layer.z1) / 2] : null;
    const where = { fieldId: field.id, regionIndex: region?.index ?? null, at: spot };
    if (state === 'lost' && layer) push('fieldLost', field.name, where);
    if (state === 'empty') push('fieldEmpty', field.name, where);
    if (state === 'blocked') {
      const c = list.find((x) => !x.path)!;
      push('fieldBlocked', field.name, {
        ...where,
        ...{ runId: c.stop ? nodes.get(c.stop.partId)!.run.id : c.runId },
        ...{ partId: c.stop?.partId ?? c.partId, at: c.stop?.at ?? c.at },
      });
    }
    return {
      ...{ field, regionIndex: region?.index ?? null, areaM2: region?.areaM2 ?? null, state },
      collectors: list.map((c) => c.partId),
    };
  });
  // sběrné místo bez cesty i v poli, které jinak napojené je
  for (const c of collectors) {
    const f = fields.find((x) => x.collectors.includes(c.partId));
    if (c.path || (f && f.state === 'blocked')) continue;
    push('fieldBlocked', c.mark, {
      ...{ fieldId: f?.field.id ?? null, regionIndex: c.regionIndex },
      ...{ runId: c.runId, partId: c.stop?.partId ?? c.partId, at: c.stop?.at ?? c.at },
    });
  }
  for (const x of regions) {
    const mid: V3 = [x.at.x, x.at.y, (layer!.z0 + layer!.z1) / 2];
    const inside = r.fields.filter((f) => inRadonRegion(x, f.at));
    if (!inside.length) push('region', '', { regionIndex: x.index, at: mid, value: x.areaM2 });
    if (inside.length > 1)
      push('fieldTwice', inside.map((f) => f.name).join(' + '), {
        ...{ regionIndex: x.index, at: mid, fieldId: inside[1]!.id },
      });
  }
  const counted = fields.filter((x) => x.state !== 'exempt');
  const connected = counted.filter((x) => x.state === 'connected' || x.state === 'linked').length;

  // ---- vyústění a výška trasy
  const paths = collectors.flatMap((c) => (c.path ? [c.path] : []));
  const outlets: RadonOutlet[] = [...exits].map((key) => {
    const [partId, end] = key.split('/') as [Id, string];
    const { x, run } = nodes.get(partId)!;
    const e = end === '-' ? x.ends[0]! : x.ends[Number(end)]!;
    return { partId, runId: run.id, mark: x.mark, at: e.at, ...around(p, run, e.at) };
  });
  const levels: RadonReport['levels'] = [];
  for (const { x } of nodes.values()) {
    const zs = x.ends.map((e) => e.at[2]);
    for (const id of p.floorOrder) {
      const f = p.floors[id]!;
      if (levels.some((v) => v.floorId === id && Math.abs(v.zMm - f.elevationMm) < 1)) continue;
      if (Math.min(...zs) < f.elevationMm && Math.max(...zs) >= f.elevationMm)
        levels.push({
          ...{ floorId: id, name: f.name, partId: x.part.id, mark: x.mark, zMm: f.elevationMm },
        });
    }
  }
  levels.sort((a, b) => a.zMm - b.zMm);
  const lowPoints = lowestPoints(paths, nodes);

  // ---- prostupy: u odvětrání každý, u kanalizace jen deska s izolací
  const passages: RadonReport['passages'] = [];
  const mates = new Map(
    assemblies.flatMap((a) =>
      a.parts.map((x) => [x.part.id, new Set(x.ends.map((e) => e.mate?.partId))] as const),
    ),
  );
  const useOf = new Map(assemblies.map((a) => [a.run.id, a.run.use]));
  for (const clash of pipeClashes(p)) {
    const use = useOf.get(clash.runId)!;
    if (clash.kind !== 'slab' && (clash.kind !== 'strip' || use !== 'radon')) continue;
    if (use !== 'radon' && !p.radon) continue;
    const same = passages.find(
      (v) =>
        v.clash.kind === clash.kind &&
        v.clash.stripId === clash.stripId &&
        v.partIds.some((x) => mates.get(x)?.has(clash.partId)),
    );
    if (same) {
      same.partIds.push(clash.partId);
      same.marks.push(clash.mark);
      if (!same.clash.passage && clash.passage) same.clash = clash;
    } else
      passages.push({
        ...{ clash, use, marks: [clash.mark], partIds: [clash.partId], gaps: [], done: false },
      });
  }
  for (const x of passages) {
    const v = x.clash.passage;
    x.done = !!v?.done;
    x.gaps = (['solution', 'seal', 'barrier'] as const).filter(
      (k) => !(v?.[k] || (k === 'barrier' && x.clash.kind === 'strip')),
    );
    if (x.gaps.length)
      push('passage', x.marks.join(' + '), {
        ...{ runId: x.clash.runId, partId: x.clash.partId, at: x.clash.at, gaps: x.gaps },
      });
  }

  // ---- podklady
  if (own.length || p.radon) {
    if (!r.mode) push('mode', '');
    if (!r.survey.date || !r.survey.author) push('survey', '');
    if (!r.design) push('design', '');
    if (!layer) push('layer', r.layer ?? '');
  }
  if (!r.condensate)
    for (const x of lowPoints)
      push('lowPoint', x.mark, { runId: x.runId, partId: x.partId, at: x.at, value: x.at[2] });

  // ---- ventilátor
  const fans = [...nodes.values()].filter(({ x }) => x.product.family === 'fan');
  if (r.mode === 'active' && own.length) {
    if (!fans.length) push('fanMissing', '');
    else {
      const [first] = fans;
      const where = ofPart(first!);
      const { mark } = first!.x;
      if (!r.fan.airflowM3h || !r.fan.pressurePa || !r.fan.source) push('fanData', mark, where);
      if (!r.fan.deviceId || !p.devices[r.fan.deviceId]) push('fanPower', mark, where);
      if (!r.fan.service || !r.fan.monitoring) push('fanService', mark, where);
      const turned = new Set<Id>();
      for (const c of collectors) {
        const steps = c.path?.filter((s) => fans.some(({ x }) => x.part.id === s.partId));
        if (steps && !steps.length)
          push('fanBypass', c.mark, { runId: c.runId, partId: c.partId, at: c.at });
        for (const s of steps ?? []) {
          // druhý konec výrobku je výtlak
          if (s.to !== 0 || turned.has(s.partId)) continue;
          turned.add(s.partId);
          const fan = nodes.get(s.partId)!;
          push('fanDirection', fan.x.mark, ofPart(fan));
        }
      }
    }
  } else if (r.mode) for (const fan of fans) push('fanExtra', fan.x.mark, ofPart(fan));
  if (r.mode === 'prepared' && own.length && !(r.fan.partId && nodes.has(r.fan.partId)))
    push('fanReserve', '');

  // ---- odstupy jen proti doložené hodnotě
  const field = { aboveRoof: 'aboveRoofMm', window: 'windowMm', intake: 'intakeMm' } as const;
  const distances = r.distances.flatMap((x): RadonDistanceCheck[] =>
    (outlets.length ? outlets : [null]).map((outlet) => {
      const actualMm = outlet?.[field[x.kind]] ?? null;
      const ok = actualMm === null ? null : actualMm >= x.minMm - 0.5;
      if (outlet && ok !== true)
        push(ok === null ? 'distanceUnknown' : 'distance', x.kind, {
          ...{ runId: outlet.runId, partId: outlet.partId, at: outlet.at, limit: x.minMm },
          ...(actualMm !== null && { value: actualMm }),
        });
      return { ...x, outlet, actualMm, ok };
    }),
  );

  // ---- doklady
  const records = r.records.map((record) => {
    const node = record.partId ? nodes.get(record.partId) : null;
    const state =
      record.partId && !node
        ? 'gone'
        : radonBasis(p, record.partId) === record.basis
          ? 'valid'
          : 'changed';
    if (state !== 'valid')
      push('record', record.date, {
        ...(node && ofPart(node)),
        recordId: record.id,
      });
    return { record, mark: node?.x.mark ?? null, state } as const;
  });
  const of = (kind: RadonRecord['kind']) => records.filter((x) => x.record.kind === kind);
  const measured = of('measurement').filter((x) => x.record.value !== null);
  const lengths = { drainMm: 0, solidMm: 0 };
  for (const { x } of nodes.values())
    if (isPipeStick(x.product.family))
      lengths[x.product.family === 'drain' ? 'drainMm' : 'solidMm'] += x.lengthMm ?? x.gainMm;
  return {
    ...{ floorId, layer, regions, fields, connected, total: counted.length },
    ...{ collectors, outlets, passages, distances, lowPoints, levels, lengths, records },
    proof: {
      survey: !!r.survey.date && !!r.survey.author,
      design: !!r.design,
      inspection: of('inspection').some((x) => x.state === 'valid'),
      effect: !measured.length
        ? 'unverified'
        : measured.some((x) => x.state === 'valid')
          ? 'measured'
          : 'recheck',
    },
    issues,
  };
}

/** Místa, kde trasa klesne a znovu stoupá; děrovaná trubka se odvodní sama. */
function lowestPoints(paths: RadonStep[][], nodes: Map<Id, Node>) {
  const out = new Map<Id, RadonReport['lowPoints'][number]>();
  for (const path of paths) {
    // stačí výstupy dílů, vstup dalšího se od výstupu liší jen zasunutím
    const line = path.flatMap(({ partId, to }, i) => {
      const { x, run } = nodes.get(partId)!;
      const first = i ? undefined : x.ends.find((e) => e.index !== to);
      return [first, to === null ? undefined : x.ends[to]].flatMap((e) =>
        e ? [{ x, run, at: e.at, z: e.invertMm ?? e.at[2] }] : [],
      );
    });
    let low: (typeof line)[number] | null = null;
    let fell = false;
    for (const [i, v] of line.entries()) {
      const before = line[i - 1];
      if (before && v.z < before.z - 1) [low, fell] = [v, true];
      else if (before && low && fell && v.z > low.z + 1) {
        // z vodorovné roviny patří nález kolenu, ze kterého trasa stoupá
        const spot = before;
        if (spot.x.product.family !== 'drain')
          out.set(spot.x.part.id, {
            ...{ partId: spot.x.part.id, runId: spot.run.id, mark: spot.x.mark, at: spot.at },
          });
        fell = false;
      }
    }
  }
  return [...out.values()];
}

/** Okolí vyústění: střecha pod ním, okna a dveře v obvodových stěnách a sání vzduchu. */
function around(
  p: Project,
  run: PipeRun,
  at: V3,
): Pick<RadonOutlet, 'aboveRoofMm' | 'windowMm' | 'intakeMm'> {
  const on = (floorId: Id): V3 => {
    const w = betweenFloors(p, run.floorId, floorId, at2(at));
    return [w.x, w.y, at[2]];
  };
  const roofs = roofTakeoff(p).faces.flatMap((f) => {
    const v = at2(on(f.floorId));
    return pointInPolygon(v, f.polygon) ? [planeZ(f.plane, v) + f.thickMm] : [];
  });
  const nearest = (list: number[]) => (list.length ? Math.min(...list) : null);
  const axes = new Map(p.floorOrder.flatMap((id) => floorWalls(p, id)).map((a) => [a.id, a]));
  const windows = Object.values(p.openings).flatMap((o) => {
    const wall = p.walls[o.wallId];
    const axis = axes.get(o.wallId);
    if (!wall || !axis || wall.type !== 'exterior') return [];
    const l = Math.hypot(axis.b.x - axis.a.x, axis.b.y - axis.a.y) || 1;
    const u = [(axis.b.x - axis.a.x) / l, (axis.b.y - axis.a.y) / l] as const;
    const v = on(wall.floorId);
    const along = (v[0] - axis.a.x) * u[0] + (v[1] - axis.a.y) * u[1] - o.offsetMm;
    const side = Math.max(
      0,
      Math.abs((v[1] - axis.a.y) * u[0] - (v[0] - axis.a.x) * u[1]) - wall.thicknessMm / 2,
    );
    const z0 = p.floors[wall.floorId]!.elevationMm + o.sillMm;
    const up = Math.max(0, z0 - at[2], at[2] - z0 - o.heightMm);
    return [Math.hypot(Math.max(0, Math.abs(along) - o.widthMm / 2), side, up)];
  });
  const intakes = Object.values(p.units).flatMap((u) => {
    if (u.kind !== 'outdoorGrille') return [];
    const v = on(u.floorId);
    const z = p.floors[u.floorId]!.elevationMm + (u.ports[0]?.zMm ?? 0);
    const spot: V3 = [u.x, u.y, z];
    return [segmentGap(v, v, spot, spot).mm];
  });
  return {
    aboveRoofMm: roofs.length ? at[2] - Math.max(...roofs) : null,
    windowMm: nearest(windows),
    intakeMm: nearest(intakes),
  };
}

/** Díly cesty ven z daného dílu, pro zvýraznění; bez cesty větev až po místo, kde končí. */
export function radonBranch(p: Project, partId: Id): { parts: Id[]; fields: Id[]; out: boolean } {
  const report = radonReport(p);
  const through = report.collectors.filter(
    (c) => c.partId === partId || c.path?.some((s) => s.partId === partId),
  );
  const paths = through.flatMap((c) => c.path ?? []);
  const run = report.collectors.find((c) => c.partId === partId && !c.path)?.runId;
  const branch = run
    ? pipeAssemblies(p)
        .find((a) => a.run.id === run)!
        .parts.map((x) => x.part.id)
    : [];
  return {
    parts: [...new Set([partId, ...paths.map((s) => s.partId), ...branch])],
    fields: report.fields
      .filter((f) => through.some((c) => f.collectors.includes(c.partId)))
      .map((f) => f.field.id),
    out: paths.length > 0,
  };
}
