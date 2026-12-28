import type { Id } from '@ed/core';
import type { WallAxis } from './plan';
import { pointInPolygon, signedArea } from './polygon';
import { lineIntersection, projectOnSegment, segmentIntersection } from './segment';
import { type Vec2, add, angle, cross, distance, normalize, perpLeft, scale, sub } from './vec2';

/** Oblast uzavřená stěnami. */
export interface DetectedRoom {
  /** Polygon po osách stěn. */
  axisPolygon: Vec2[];
  /** Polygon světlých rozměrů (líce stěn). */
  clearPolygon: Vec2[];
  /** Plocha světlých rozměrů, m². */
  areaM2: number;
  /** Stěny, které oblast ohraničují. */
  wallIds: Id[];
  /** Identifikátor stěny pro každou hranu axisPolygon v pořadí obvodu. */
  edgeWallIds: Id[];
}

export interface FloorRooms {
  rooms: DetectedRoom[];
  /** Vnější obrys (líc obvodových stěn) jednotlivých souvislých částí. */
  outlines: Vec2[][];
}

const EPS = 1; // mm – tolerance spojení a T-styků

interface GNode {
  p: Vec2;
}
interface GEdge {
  u: number;
  v: number;
  wallId: Id;
  half: number; // polovina tloušťky
}

/**
 * Najde místnosti jako omezené stěny rovinného grafu os stěn.
 * - T-styky a křížení rozdělí osy na hrany grafu,
 * - konec stěny, který leží v tělese jiné stěny, se napojí na její osu,
 * - volné konce (stěny, které nic neuzavírají) se před hledáním stěn odstraní,
 * - světlý polygon vznikne posunem každé hrany o polovinu tloušťky do místnosti.
 */
export function detectRooms(walls: readonly WallAxis[]): FloorRooms {
  const nodes: GNode[] = [];
  const nodeAt = (p: Vec2): number => {
    const i = nodes.findIndex((n) => distance(n.p, p) <= EPS);
    if (i >= 0) return i;
    nodes.push({ p });
    return nodes.length - 1;
  };

  // body na každé ose (parametr t), kde je potřeba ji rozdělit
  const cuts = walls.map((w) => [
    { t: 0, p: w.a },
    { t: 1, p: w.b },
  ]);
  // Konzervativní obálky: přesné geometrické výpočty mají význam jen u blízkých stěn.
  const bounds = walls.map((wall) => {
    const { a, b } = wall;
    // 1 mm pro T-styky, plus rezerva na relativní toleranci segmentIntersection.
    const pad =
      EPS +
      Math.max(0, wall.thicknessMm / 2) +
      1e-8 * Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    return {
      minX: Math.min(a.x, b.x) - pad,
      maxX: Math.max(a.x, b.x) + pad,
      minY: Math.min(a.y, b.y) - pad,
      maxY: Math.max(a.y, b.y) + pad,
    };
  });

  for (let i = 0; i < walls.length; i++) {
    const box = bounds[i]!;
    for (let j = i + 1; j < walls.length; j++) {
      const other = bounds[j]!;
      if (
        box.maxX < other.minX ||
        other.maxX < box.minX ||
        box.maxY < other.minY ||
        other.maxY < box.minY
      ) {
        continue;
      }
      const a = walls[i]!;
      const b = walls[j]!;
      const hit = segmentIntersection(a.a, a.b, b.a, b.b);
      if (hit) {
        cuts[i]!.push({ t: hit.t, p: hit.point });
        cuts[j]!.push({ t: hit.u, p: hit.point });
      }
    }
  }
  // konce ležící v tělese jiné stěny (např. příčka ukončená na líci obvodové stěny)
  const extra: GEdge[] = [];
  const extraPairs: { from: Vec2; to: Vec2; wallId: Id; half: number }[] = [];
  walls.forEach((w, i) => {
    for (const end of [w.a, w.b]) {
      walls.forEach((o, j) => {
        if (i === j) return;
        const box = bounds[j]!;
        if (end.x < box.minX || end.x > box.maxX || end.y < box.minY || end.y > box.maxY) {
          return;
        }
        const pr = projectOnSegment(end, o.a, o.b);
        if (pr.distance <= EPS) {
          cuts[j]!.push({ t: pr.t, p: pr.point });
        } else if (pr.distance <= o.thicknessMm / 2 + EPS && pr.t > 0 && pr.t < 1) {
          cuts[j]!.push({ t: pr.t, p: pr.point });
          extraPairs.push({ from: end, to: pr.point, wallId: w.id, half: w.thicknessMm / 2 });
        }
      });
    }
  });

  const edges: GEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (u: number, v: number, wallId: Id, half: number, list: GEdge[]) => {
    if (u === v) return;
    const key = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ u, v, wallId, half });
  };
  walls.forEach((w, i) => {
    const pts = cuts[i]!.sort((p, q) => p.t - q.t);
    for (let k = 0; k + 1 < pts.length; k++) {
      addEdge(nodeAt(pts[k]!.p), nodeAt(pts[k + 1]!.p), w.id, w.thicknessMm / 2, edges);
    }
  });
  for (const e of extraPairs) addEdge(nodeAt(e.from), nodeAt(e.to), e.wallId, e.half, extra);
  const all = pruneDangling([...edges, ...extra], nodes.length);

  // polohrany a průchod stěnami grafu
  type Half = { from: number; to: number; edge: GEdge; used: boolean };
  const halves: Half[] = [];
  const out = new Map<number, Half[]>();
  for (const e of all) {
    for (const [from, to] of [
      [e.u, e.v],
      [e.v, e.u],
    ] as const) {
      const h: Half = { from, to, edge: e, used: false };
      halves.push(h);
      const list = out.get(from) ?? [];
      list.push(h);
      out.set(from, list);
    }
  }
  const dirAngle = (h: Half) => angle(sub(nodes[h.to]!.p, nodes[h.from]!.p));
  for (const list of out.values()) list.sort((a, b) => dirAngle(a) - dirAngle(b));

  const faces: Half[][] = [];
  for (const start of halves) {
    if (start.used) continue;
    const face: Half[] = [];
    let h = start;
    let guard = 0;
    while (!h.used && guard++ < halves.length + 1) {
      h.used = true;
      face.push(h);
      const list = out.get(h.to)!;
      const twinIdx = list.findIndex((x) => x.to === h.from && x.edge === h.edge);
      // další polohrana: nejbližší ve směru hodinových ručiček od dvojčete → oblast vlevo
      h = list[(twinIdx - 1 + list.length) % list.length]!;
    }
    faces.push(face);
  }

  const rooms: DetectedRoom[] = [];
  const outlines: Vec2[][] = [];
  for (const face of faces) {
    const axis = face.map((h) => nodes[h.from]!.p);
    const a = signedArea(axis);
    if (Math.abs(a) < 1) continue;
    if (a > 0) {
      // omezená stěna: vnitřek je vlevo od polohran
      const clear = offsetFace(
        face.map((h) => ({ a: nodes[h.from]!.p, b: nodes[h.to]!.p, d: h.edge.half })),
      );
      rooms.push({
        axisPolygon: axis,
        edgeWallIds: face.map((h) => h.edge.wallId),
        clearPolygon: clear,
        areaM2: Math.abs(signedArea(clear)) / 1e6,
        wallIds: [...new Set(face.map((h) => h.edge.wallId))],
      });
    } else {
      // vnější stěna souvislé části: obrys posunutý ven (vnitřek grafu je vpravo)
      outlines.push(
        offsetFace(face.map((h) => ({ a: nodes[h.from]!.p, b: nodes[h.to]!.p, d: h.edge.half }))),
      );
    }
  }
  // největší první, stejně velké shora a zleva: nesmí rozhodovat náhodné pořadí stěn
  const order = rooms.map((room) => {
    const top = Math.min(...room.axisPolygon.map((c) => c.y));
    const left = Math.min(...room.axisPolygon.map((c) => c.x));
    return { room, size: Math.round(room.areaM2 * 100), top: Math.round(top), left };
  });
  order.sort((p, q) => q.size - p.size || p.top - q.top || p.left - q.left);
  return { rooms: order.map((x) => x.room), outlines };
}

/** Odstraní hrany s volným koncem (opakovaně), protože neohraničují žádnou oblast. */
function pruneDangling(edges: GEdge[], nodeCount: number): GEdge[] {
  let current = edges;
  for (;;) {
    const deg = new Array<number>(nodeCount).fill(0);
    for (const e of current) {
      deg[e.u]!++;
      deg[e.v]!++;
    }
    const next = current.filter((e) => deg[e.u]! > 1 && deg[e.v]! > 1);
    if (next.length === current.length) return next;
    current = next;
  }
}

/** Posune každou hranu o d doleva a protne sousední posunuté přímky. */
function offsetFace(edges: { a: Vec2; b: Vec2; d: number }[]): Vec2[] {
  const lines = edges.map((e) => {
    const dir = normalize(sub(e.b, e.a));
    const n = scale(perpLeft(dir), e.d);
    return { p: add(e.a, n), q: add(e.b, n), dir, node: e.b };
  });
  const out: Vec2[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i]!;
    const next = lines[(i + 1) % lines.length]!;
    if (Math.abs(cross(cur.dir, next.dir)) < 1e-9) {
      // pokračování ve stejném směru (příp. změna tloušťky): schod přes kolmici v uzlu
      out.push(cur.q);
      if (distance(cur.q, next.p) > 1e-6) out.push(next.p);
      continue;
    }
    const hit = lineIntersection(cur.p, cur.dir, next.p, next.dir);
    out.push(hit ? hit.point : cur.q);
  }
  return dedupe(out);
}

function dedupe(points: Vec2[]): Vec2[] {
  return points.filter(
    (p, i) => distance(p, points[(i + points.length - 1) % points.length]!) > 1e-6,
  );
}

/** Najde místnost, jejíž oblast (po osách) obsahuje bod. */
export function roomAt(rooms: readonly DetectedRoom[], p: Vec2): DetectedRoom | undefined {
  // nejmenší oblast, která bod obsahuje (vnořené oblasti)
  return [...rooms]
    .filter((r) => pointInPolygon(p, r.axisPolygon))
    .sort((a, b) => Math.abs(signedArea(a.axisPolygon)) - Math.abs(signedArea(b.axisPolygon)))[0];
}
