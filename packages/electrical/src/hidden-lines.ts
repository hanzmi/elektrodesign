import { type Id, type Project, type Route, effectiveRouteNodes } from '@ed/core';
import {
  applyPlacement,
  foundationMeshes,
  foundationRebar,
  pipeAssemblies,
  pipeCentre,
  pipeClashes,
  visualScene,
} from '@ed/geometry';
import { floorHeating } from '@ed/services';
import { HIDDEN_LAYERS, type HiddenLayer } from './hidden-layers';
import type { RoutedCable } from './routing/route';
import { type SpaceItem, isCollision } from './routing/space-check';

/**
 * Rozvody a výztuž ukryté v konstrukcích, v souřadnicích projektu. Jen se čtou z návrhu: řez,
 * průhlednost ani výběr vrstev nic nezakládají a množství se odtud nebere.
 */
/** Osy projektu v mm: x, y výkresu a výška nad ±0. */
export type V3 = [number, number, number];
/**
 * confirmed = zamčené nebo zmrazené uživatelem, planned = zakreslené, estimate = cesta navržená
 * programem nebo kabel vedený přímo bez trasy.
 */
export type HiddenState = 'confirmed' | 'planned' | 'estimate';
export interface HiddenPart {
  key: string;
  layer: HiddenLayer;
  kind: 'route' | 'pipe' | 'cable' | 'bar';
  /** ID, které se vybírá ve výkresu: úsek trasy, díl sestavy, skupina prutů nebo prvek kabelu. */
  sourceId: Id;
  floorId: Id;
  label: string;
  a: V3;
  b: V3;
  lengthMm: number;
  /** null = rozměr není zadaný, kreslí se jen osa. */
  diameterMm: number | null;
  state: HiddenState;
  /** Odkud je délka ve výkazu: z trasy, ze sestavy dílů, z kabelu, nebo z rozpisu výztuže. */
  quantity: 'route' | 'assembly' | 'cable' | 'rebar';
  /** Koliduje s jiným dílem nebo s konstrukcí. */
  conflict: boolean;
  /** Spoje podle ID uzlů a dílů. Stejné místo v půdorysu bez společného spoje nespojuje. */
  joints: string[];
}
export interface HiddenLines {
  parts: HiddenPart[];
  /** Co v návrhu je, ale nemá prostorový tvar. */
  unsupported: { kind: 'floorHeating' | 'rebarGroups' | 'meshes' | 'noDiameter'; n: number }[];
}
const LAYER: Record<Route['discipline'], HiddenLayer> = {
  all: 'conduit',
  electrical: 'conduit',
  lowVoltage: 'lowVoltage',
  water: 'water',
  waste: 'sewage',
  heating: 'heating',
  ventilation: 'ventilation',
  gas: 'gas',
  earthing: 'earthing',
};
const length = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function hiddenLines(
  p: Project,
  cables: readonly RoutedCable[],
  space: readonly SpaceItem[] = [],
): HiddenLines {
  const parts: HiddenPart[] = [];
  const place = (floorId: Id, x: number, y: number, z: number): V3 => {
    const q = applyPlacement({ x, y }, p.floors[floorId]!.placement);
    return [q.x, q.y, z];
  };
  const above = (q: { floorId: Id; x: number; y: number; zMm: number }) =>
    place(q.floorId, q.x, q.y, p.floors[q.floorId]!.elevationMm + q.zMm);
  const add = (x: Omit<HiddenPart, 'lengthMm'>) => {
    const lengthMm = length(x.a, x.b);
    if (lengthMm > 0.5) parts.push({ ...x, lengthMm });
  };
  const hits = space.filter(isCollision);

  const nodes = effectiveRouteNodes(p);
  const assemblies = pipeAssemblies(p);
  const replaced = new Set(assemblies.flatMap((a) => a.run.replaces));
  const routeHit = new Set(hits.flatMap((x) => x.routeIds));
  for (const e of Object.values(p.routeEdges)) {
    const [a, b, r] = [nodes[e.a], nodes[e.b], p.routes[e.routeId]];
    if (!a || !b || !r || !p.floors[a.floorId] || !p.floors[b.floorId]) continue;
    const [from, to] = [above(a), above(b)];
    const near = (x: SpaceItem) => {
      if (!p.floors[x.floorId]) return false;
      const q = place(x.floorId, x.x, x.y, 0);
      const d = [to[0] - from[0], to[1] - from[1]] as const;
      const l2 = d[0] ** 2 + d[1] ** 2;
      const t = l2
        ? Math.min(1, Math.max(0, ((q[0] - from[0]) * d[0] + (q[1] - from[1]) * d[1]) / l2))
        : 0;
      return Math.hypot(from[0] + d[0] * t - q[0], from[1] + d[1] * t - q[1]) < 300;
    };
    add({
      ...{ key: `route:${e.id}`, layer: LAYER[r.discipline], kind: 'route', sourceId: e.id },
      ...{ floorId: a.floorId, label: r.label, a: from, b: to },
      diameterMm: r.diameterMm ?? null,
      state: e.locked ? 'confirmed' : e.origin === 'auto' ? 'estimate' : 'planned',
      quantity: replaced.has(e.id) ? 'assembly' : 'route',
      conflict: routeHit.has(r.id) && hits.some((x) => x.routeIds.includes(r.id) && near(x)),
      joints: [`node:${e.a}`, `node:${e.b}`],
    });
  }

  const clash = new Set(
    pipeClashes(p)
      .filter((x) => x.overlapMm !== null)
      .map((x) => x.partId),
  );
  for (const { run, parts: list } of assemblies)
    for (const x of list) {
      const mid = pipeCentre(x);
      x.ends.forEach((end, i) => {
        // spoj nese menší dvojice díl a konec, oba díly ho tak pojmenují stejně
        const own = `${x.part.id}:${end.index}`;
        const other = end.mate && `${end.mate.partId}:${end.mate.end}`;
        add({
          ...{ key: `pipe:${x.part.id}:${i}`, layer: run.use, kind: 'pipe', sourceId: x.part.id },
          ...{ floorId: run.floorId, label: `${run.name} ${x.mark}` },
          a: place(run.floorId, ...end.at),
          b: place(run.floorId, ...mid),
          diameterMm: end.odMm,
          state: run.locked || x.part.locked ? 'confirmed' : 'planned',
          ...{ quantity: 'assembly', conflict: clash.has(x.part.id) },
          joints: [`part:${x.part.id}`, `end:${other && other < own ? other : own}`],
        });
      });
    }

  for (const c of cables) {
    // kabel přes překlad nemá platnou trasu, ale kudy vede, je vidět
    if (c.status === 'noRoute' && !c.findings.includes('lintelConflict')) continue;
    const id = `${c.deviceId}:${c.kind}:${c.port}:${c.toDeviceId}`;
    const conflicted =
      c.findings.includes('lintelConflict') ||
      hits.some((x) =>
        x.cables.some(
          (k) => k.deviceId === c.deviceId && k.toDeviceId === c.toDeviceId && k.kind === c.kind,
        ),
      );
    c.points.slice(1).forEach((to, i) => {
      const from = c.points[i]!;
      if (!p.floors[from.floorId] || !p.floors[to.floorId]) return;
      add({
        ...{ key: `cable:${id}:${i}`, layer: 'cable', kind: 'cable', sourceId: c.deviceId },
        ...{ floorId: from.floorId, a: above(from), b: above(to), diameterMm: null },
        label: [p.devices[c.deviceId]?.label, c.cableType].filter(Boolean).join(' · '),
        state: c.status === 'frozen' ? 'confirmed' : c.status !== 'route' ? 'estimate' : 'planned',
        ...{ quantity: 'cable', conflict: conflicted, joints: [`cable:${id}`] },
      });
    });
  }

  const steel = foundationRebar(p);
  steel.verticalModel.bars.forEach((x, i) => {
    if (!p.floors[x.floorId]) return;
    add({
      ...{ key: `bar:${x.groupId}:${i}`, layer: 'rebar', kind: 'bar', sourceId: x.groupId },
      ...{ floorId: x.floorId, label: x.mark, diameterMm: x.diameterMm },
      ...{ a: place(x.floorId, x.x, x.y, x.z0), b: place(x.floorId, x.x, x.y, x.z1) },
      ...{
        state: 'planned',
        quantity: 'rebar',
        conflict: x.conflict,
        joints: [`bar:${x.groupId}`],
      },
    });
  });

  const count = (kind: HiddenLines['unsupported'][number]['kind'], n: number) =>
    n ? [{ kind, n }] : [];
  return {
    parts,
    unsupported: [
      // smyčky mají jen délku a rozteč, ne polohu trubky
      ...count('floorHeating', floorHeating(p).loops.length),
      ...count('rebarGroups', steel.verticalModel.omitted.length),
      ...count('meshes', foundationMeshes(p).length),
      ...count(
        'noDiameter',
        parts.filter((x) => x.kind !== 'cable' && x.diameterMm === null).length,
      ),
    ],
  };
}

/** Všechny díly spojené s vybraným přes uzly a spoje, ne podle blízkosti. */
export function hiddenBranch(parts: readonly HiddenPart[], key: string): Set<string> {
  const start = parts.find((x) => x.key === key);
  const out = new Set<string>();
  if (!start) return out;
  const by = new Map<string, HiddenPart[]>();
  for (const x of parts)
    if (x.layer === start.layer && x.kind === start.kind)
      for (const j of x.joints) by.set(j, [...(by.get(j) ?? []), x]);
  const stack = [start];
  out.add(start.key);
  while (stack.length)
    for (const j of stack.pop()!.joints)
      for (const x of by.get(j) ?? [])
        if (!out.has(x.key)) {
          out.add(x.key);
          stack.push(x);
        }
  return out;
}

/** Co se v předvolbě ukazuje. Jen nastavení obrazu. */
export const HIDDEN_PRESETS = {
  finished: { layers: [], opacity: 1, finishes: true, furniture: true },
  rough: {
    layers: ['rebar', 'sewage', 'radon', 'earthing'],
    opacity: 1,
    finishes: false,
    furniture: false,
  },
  installations: { layers: HIDDEN_LAYERS, opacity: 0.15, finishes: false, furniture: false },
} as const satisfies Record<
  string,
  { layers: readonly HiddenLayer[]; opacity: number; finishes: boolean; furniture: boolean }
>;
export type HiddenPreset = keyof typeof HIDDEN_PRESETS;
/** Výškový rozsah scény pro posuvník řezu. */
export const sectionRange = (p: Project) => {
  const { min, max } = visualScene(p);
  return { low: min[1], high: max[1] };
};
