import { type Id, type Project, effectiveRouteNodes } from '@ed/core';
import { type EarthEdge, type EarthJoint, earthingNetwork } from './earthing-network';

/** Jeden souvislý vodič od spoje ke spoji. */
export interface EarthRun {
  /** Stálé pořadí v rámci sítě od 1. */
  no: number;
  material: string | null;
  /** Úseky v pořadí; reverse = vodič jde od b k a. */
  edges: { id: Id; reverse: boolean; mm: number }[];
  /** Uzly v pořadí, o jeden víc než úseků; u smyčky se první opakuje na konci. */
  nodeIds: Id[];
  /** Smyčka bez jediného spoje. */
  closed: boolean;
  /** Délka osy a přesahy ve spojích na začátku a na konci. */
  mm: number;
  startLapMm: number;
  endLapMm: number;
  /** Největší ohyb bez spoje. */
  bendDeg: number;
}

interface End {
  edgeId: Id;
  nodeId: Id;
  mm: number;
}
/**
 * Přesahy podle provedení spojů, každý právě jednou: na konci odbočky, u spoje bez průběžného
 * vodiče na všech koncích kromě prvního.
 */
function lapEnds(p: Project): End[] {
  const net = earthingNetwork(p);
  const through = new Set(net.passes.flatMap((x) => x.edgeIds.map((e) => x.nodeId + e)));
  // přídavky vývodů na zakončení a servisní délku
  const extras = net.leads.flatMap((path): End[] => {
    const lead = p.earthwork!.leads.find((x) => x.id === path.id)!;
    if (lead.extraIncluded) return [];
    return [
      { edgeId: path.edges[0]!.id, nodeId: path.startNodeId, mm: lead.startExtraMm },
      { edgeId: path.edges.at(-1)!.id, nodeId: path.endNodeId, mm: lead.endExtraMm },
    ].filter((x) => x.mm > 0);
  });
  const laps = net.joints.flatMap((j) => {
    const mm = j.detail?.lapMm ?? 0;
    const { nodeId } = j;
    const own = lapEdges(j, through);
    // část přesahu může u podélného spoje nést druhý vodič
    const otherMm = (j.kind === 'splice' && p.earthwork?.joints[nodeId]?.otherMm) || 0;
    const other = otherMm && j.edgeIds.find((e) => !own.includes(e));
    return [
      ...own.map((edgeId) => ({ edgeId, nodeId, mm: mm - (other ? otherMm : 0) })),
      ...(other ? [{ edgeId: other, nodeId, mm: otherMm }] : []),
    ].filter((x) => x.mm);
  });
  return [...laps, ...extras];
}
/** Úseky, jejichž díl je kvůli přesahu delší. */
function lapEdges(j: EarthJoint, through: ReadonlySet<string>): Id[] {
  if (j.kind === 'splice' && j.overId) return [j.overId];
  const ends = [...j.edgeIds].sort().filter((e) => !through.has(j.nodeId + e));
  return ends.length < j.edgeIds.length || ends.length === 1 ? ends : ends.slice(1);
}
/** Které díly přesah nesou, který z nich je zamčený a kdo změnu u podélného spoje může převzít. */
export function lapBearer(
  p: Project,
  nodeId: Id,
): { edgeIds: Id[]; lockedId: Id | null; otherId: Id | null } {
  const net = earthingNetwork(p);
  const j = net.joints.find((x) => x.nodeId === nodeId);
  if (!j) return { edgeIds: [], lockedId: null, otherId: null };
  const edgeIds = lapEdges(
    j,
    new Set(net.passes.flatMap((x) => x.edgeIds.map((e) => x.nodeId + e))),
  );
  const free = (id: Id) => !p.routeEdges[id]!.locked;
  const other = j.kind === 'splice' ? j.edgeIds.find((e) => !edgeIds.includes(e)) : undefined;
  return {
    edgeIds,
    lockedId: edgeIds.find((e) => !free(e)) ?? null,
    otherId: other && free(other) ? other : null,
  };
}
/** Přesahy a přídavky v mm přičtené k úsekům. */
export function earthLaps(p: Project): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const x of lapEnds(p)) out.set(x.edgeId, (out.get(x.edgeId) ?? 0) + x.mm);
  return out;
}

/** Souvislé vodiče sítě uzemnění: rohem i odbočkou procházejí, končí ve spoji nebo na konci. */
export function earthRuns(p: Project): EarthRun[] {
  const net = earthingNetwork(p);
  const byId = new Map(net.edges.map((e) => [e.id, e]));
  const next = new Map<string, { edgeId: Id; deg: number }>();
  for (const { nodeId, edgeIds, deg } of net.passes) {
    next.set(edgeIds[0] + nodeId, { edgeId: edgeIds[1], deg });
    next.set(edgeIds[1] + nodeId, { edgeId: edgeIds[0], deg });
  }
  const laps = new Map<string, number>();
  for (const x of lapEnds(p)) {
    const key = x.edgeId + x.nodeId;
    laps.set(key, (laps.get(key) ?? 0) + x.mm);
  }
  const used = new Set<Id>();
  const runs: EarthRun[] = [];
  const walk = (first: EarthEdge, from: Id) => {
    const run: EarthRun = {
      no: runs.length + 1,
      material: first.material,
      edges: [],
      nodeIds: [from],
      closed: false,
      mm: 0,
      startLapMm: laps.get(first.id + from) ?? 0,
      endLapMm: 0,
      bendDeg: 0,
    };
    let e = first;
    let at = from;
    for (;;) {
      used.add(e.id);
      const to = e.a === at ? e.b : e.a;
      run.edges.push({ id: e.id, reverse: e.a !== at, mm: e.lengthM * 1000 });
      run.mm += e.lengthM * 1000;
      run.nodeIds.push(to);
      const step = next.get(e.id + to);
      if (!step) {
        run.endLapMm = laps.get(e.id + to) ?? 0;
        break;
      }
      run.bendDeg = Math.max(run.bendDeg, step.deg);
      if (used.has(step.edgeId)) {
        run.closed = true;
        break;
      }
      [e, at] = [byId.get(step.edgeId)!, to];
    }
    runs.push(run);
  };
  // nejdřív vodiče s konci, zbylé jsou smyčky
  for (const e of net.edges) {
    if (used.has(e.id)) continue;
    const start = [e.a, e.b].find((n) => !next.has(e.id + n));
    if (start) walk(e, start);
  }
  for (const e of net.edges) if (!used.has(e.id)) walk(e, e.a);
  return inOrder(p, runs);
}

const flip = (r: EarthRun): EarthRun => ({
  ...r,
  edges: r.edges.map((e) => ({ ...e, reverse: !e.reverse })).reverse(),
  nodeIds: [...r.nodeIds].reverse(),
  startLapMm: r.endLapMm,
  endLapMm: r.startLapMm,
});
/** Pořadí a směr jen podle polohy, ať stejná síť má stejná čísla dílů; díly jdou za sebou. */
function inOrder(p: Project, runs: EarthRun[]): EarthRun[] {
  const nodes = effectiveRouteNodes(p);
  const place = (id: Id) => {
    const n = nodes[id]!;
    return [p.floorOrder.indexOf(n.floorId), n.x, n.y, n.zMm].map(Math.round);
  };
  const compare = (a: Id[], b: Id[]) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const [u, v] = [place(a[i]!), place(b[i]!)];
      for (let k = 0; k < u.length; k++) if (u[k] !== v[k]) return u[k]! - v[k]!;
    }
    return 0;
  };
  const both = (r: EarthRun): EarthRun[] => {
    if (!r.closed) return [r, flip(r)];
    const [first] = r.nodeIds.slice(1).sort((a, b) => compare([a], [b]));
    const at = r.nodeIds.indexOf(first!);
    const edges = [...r.edges.slice(at), ...r.edges.slice(0, at)];
    const nodeIds = [...r.nodeIds.slice(at), ...r.nodeIds.slice(1, at + 1)];
    const turned = { ...r, edges, nodeIds };
    return [turned, flip(turned)];
  };
  const left = runs.map(both);
  const out: EarthRun[] = [];
  while (left.length) {
    const end = out.at(-1)?.nodeIds.at(-1);
    let best: { i: number; run: EarthRun; next: boolean } | null = null;
    left.forEach((list, i) => {
      for (const run of list) {
        const next = run.nodeIds[0] === end;
        if (best && (next === best.next ? compare(run.nodeIds, best.run.nodeIds) >= 0 : best.next))
          continue;
        best = { i, run, next };
      }
    });
    const { i, run } = best!;
    left.splice(i, 1);
    out.push({ ...run, no: out.length + 1 });
  }
  return out;
}
