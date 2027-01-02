import {
  type BuildPart,
  type BuildStep,
  type Id,
  type Project,
  buildOrder,
  buildPlanOf,
} from '@ed/core';
import {
  type SolidKind,
  type VisualPatch,
  foundationMeshes,
  applyPlacement,
  foundationTakeoff,
  meshToPlan,
  area as areaOf,
  roofTakeoff,
  sceneModel,
} from '@ed/geometry';
import type { HiddenLayer } from './hidden-layers';
import { type HiddenPart, hiddenLines } from './hidden-lines';
import type { RoutedCable } from './routing';

/**
 * Stavba v čase: kterým krokem který prvek vznikne. Je to jen čtení projektu, posun v čase nic
 * neukládá a součet přes všechny kroky je při každém postavení stejný.
 */
export interface BuildAmount {
  pieces: number;
  lengthM: number;
  volumeM3: number;
}
export interface BuildItem extends BuildAmount {
  part: BuildPart;
  /** ID prvku v projektu; u společné vrstvy ID podlaží. */
  sourceId: string;
  floorId: Id;
}
/**
 * documented = etapa je hotová a má v deníku zápis, done = označená za hotovou bez zápisu,
 * planned = má termín, undated = termín chybí, a proto se nikdy nebere za hotový.
 */
export type BuildState = 'documented' | 'done' | 'active' | 'planned' | 'undated';
export interface BuildRow {
  step: BuildStep;
  state: BuildState;
  from: string | null;
  to: string | null;
  /** Název etapy; null = krok není spojený nebo etapa zanikla. */
  stage: { id: string; name: string } | null;
  /** Zápisy v deníku k etapě. */
  diaryIds: Id[];
  amount: BuildAmount;
  parts: Partial<Record<BuildPart, BuildAmount>>;
}
export interface BuildTimeline {
  rows: BuildRow[];
  /** Co v domě je, ale žádný krok to nemá. */
  unassigned: BuildItem[];
  total: BuildAmount;
  /** Krok podle prvku a části. */
  stepOf: (part: BuildPart, sourceId: string) => string | null;
  /** Termíny jdou proti pořadí kroků. */
  conflicts: { stepId: string; beforeId: string }[];
}

const SOLID: Record<SolidKind, BuildPart> = {
  ...{ footing: 'strips', formBlock: 'formwork', baseLayer: 'gravel', baseSlab: 'slab' },
  ...{ wall: 'walls', layer: 'walls', lintel: 'walls', ring: 'walls', slab: 'floors' },
  ...{ ceilingLayer: 'finishing', floorLayer: 'finishing', stair: 'stairs' },
};
export const LAYER_PART: Record<HiddenLayer, BuildPart> = {
  ...{ sewage: 'sewage', radon: 'radon', water: 'water', heating: 'heating', gas: 'gas' },
  ...{ ventilation: 'ventilation', earthing: 'earthing', rebar: 'rebar' },
  ...{ conduit: 'electrical', cable: 'electrical', lowVoltage: 'electrical' },
};
/** Část domu, ke které patří plocha obrazu; null = okolí, které tu stojí vždy. */
export function patchPart(x: Pick<VisualPatch, 'type' | 'solid'>): BuildPart | null {
  if (x.solid) return SOLID[x.solid];
  switch (x.type) {
    case 'ground':
      return 'terrain';
    case 'neighbour':
      return null;
    case 'paving':
    case 'fence':
    case 'plant':
      return 'outdoor';
    case 'wall':
    case 'tile':
    case 'facade':
      return 'walls';
    case 'ceiling':
      return 'floors';
    case 'foundation':
      return 'slab';
    case 'stair':
      return 'stairs';
    case 'floor':
      return 'finishing';
    case 'furniture':
      return 'furniture';
    case 'roof':
    case 'pv':
      return x.type;
    default:
      return 'windows';
  }
}

const none = (): BuildAmount => ({ pieces: 0, lengthM: 0, volumeM3: 0 });
const plus = (a: BuildAmount, b: BuildAmount) => {
  a.pieces += b.pieces;
  a.lengthM += b.lengthM;
  a.volumeM3 += b.volumeM3;
};

/** Všechny prvky domu s množstvím. Trubky a kabely jsou v metrech, tělesa v m³, ostatní v kusech. */
export function buildItems(p: Project, lines: readonly HiddenPart[]): BuildItem[] {
  const items = new Map<string, BuildItem>();
  const add = (part: BuildPart, sourceId: string, floorId: Id, amount: Partial<BuildAmount>) => {
    const key = part + sourceId;
    const row = items.get(key) ?? { part, sourceId, floorId, ...none() };
    plus(row, { ...none(), ...amount });
    items.set(key, row);
  };
  for (const s of sceneModel(p).solids) {
    const area = areaOf(s.polygon) - s.holes.reduce((a, h) => a + areaOf(h), 0);
    add(SOLID[s.kind], s.sourceId, s.floorId, { volumeM3: (area * (s.z1 - s.z0)) / 1e9 });
  }
  for (const x of items.values()) x.pieces = 1;
  for (const x of lines)
    add(LAYER_PART[x.layer], x.sourceId, x.floorId, { lengthM: x.lengthMm / 1000 });
  const lowest = p.floorOrder[0];
  if (lowest) {
    if (p.plot?.points.length) add('terrain', lowest, lowest, { pieces: 1 });
    const dug = foundationTakeoff(p).excavationM3;
    if (dug) add('excavation', lowest, lowest, { volumeM3: dug });
    for (const m of foundationMeshes(p))
      add('rebar', m.layer.id, lowest, { pieces: m.layer.pieces.length });
    for (const x of [...(p.plot?.areas ?? []).filter((a) => !a.cut), ...(p.plot?.objects ?? [])])
      if (!('kind' in x) || x.kind !== 'building') add('outdoor', x.id, lowest, { pieces: 1 });
  }
  for (const r of roofTakeoff(p).roofs) add('roof', r.roof.id, r.roof.floorId, { pieces: 1 });
  for (const o of Object.values(p.openings)) {
    const wall = p.walls[o.wallId];
    if (wall) add('windows', o.id, wall.floorId, { pieces: 1 });
  }
  for (const e of Object.values(p.equipment)) add('furniture', e.id, e.floorId, { pieces: 1 });
  for (const d of Object.values(p.devices)) add('electrical', d.id, d.floorId, { pieces: 1 });
  return [...items.values()];
}

/**
 * Sítě v desce jako obdélník s úhlopříčkou, stejně jako na kladečském plánu. Jen pro obraz stavby:
 * množství drží výkaz, dráty se tu nekreslí.
 */
export function meshOutlines(p: Project): HiddenPart[] {
  const slabs = sceneModel(p).solids.filter((s) => s.kind === 'baseSlab');
  const floor = p.floors[p.floorOrder[0]!];
  if (!slabs.length || !floor) return [];
  const low = Math.min(...slabs.map((s) => s.z0));
  const high = Math.max(...slabs.map((s) => s.z1));
  return foundationMeshes(p).flatMap(({ layer }) => {
    const cover = layer.faceCoverMm ?? 0;
    const z = layer.position === 'top' ? high - cover : low + cover;
    return layer.pieces.flatMap((m) => {
      const [du, dv] = m.rotated ? [m.w, m.l] : [m.l, m.w];
      const at = (u: number, v: number): HiddenPart['a'] => {
        const q = applyPlacement(meshToPlan({ x: m.u + u, y: m.v + v }, layer), floor.placement);
        return [q.x, q.y, z];
      };
      const [a, b, c, d] = [at(0, 0), at(du, 0), at(du, dv), at(0, dv)];
      return [
        [a, b],
        [b, c],
        [c, d],
        [d, a],
        [a, c],
      ].map(([from, to], i): HiddenPart => ({
        ...{ key: `mesh:${m.id}:${i}`, layer: 'rebar', kind: 'bar', sourceId: layer.id },
        ...{ floorId: floor.id, label: layer.name, a: from!, b: to!, lengthMm: 0 },
        ...{ diameterMm: null, state: m.locked ? 'confirmed' : 'planned', quantity: 'rebar' },
        ...{ conflict: false, joints: [] },
      }));
    });
  });
}

const INPUTS = ['siteStages', 'diary', 'buildPlan'] as const;
let last: { p: Project; cables: readonly RoutedCable[]; items: BuildItem[] } | undefined;
function itemsOf(p: Project, cables: readonly RoutedCable[]): BuildItem[] {
  const same =
    last?.cables === cables &&
    (Object.keys({ ...p, ...last.p }) as (keyof Project)[]).every(
      (k) => (INPUTS as readonly string[]).includes(k) || last!.p[k] === p[k],
    );
  if (!same) last = { p, cables, items: buildItems(p, hiddenLines(p, cables).parts) };
  return last!.items;
}

export function buildTimeline(p: Project, cables: readonly RoutedCable[] = []): BuildTimeline {
  const plan = buildPlanOf(p);
  const order = buildOrder(plan.steps) ?? plan.steps;
  const home = new Map(order.flatMap((s) => s.parts.map((x) => [x, s.id] as const)));
  const moved = new Map(plan.moves.map((m) => [m.part + m.id, m.stepId]));
  const stepOf = (part: BuildPart, sourceId: string) =>
    moved.get(part + sourceId) ?? home.get(part) ?? null;
  const rows = order.map((step): BuildRow => {
    const stage = p.siteStages?.find((s) => s.id === step.stageId);
    const diaryIds = (p.diary ?? [])
      .filter((e) => !e.draft && stage && e.stageId === stage.id)
      .map((e) => e.id);
    const state = !stage
      ? 'undated'
      : stage.state === 'done'
        ? diaryIds.length
          ? 'documented'
          : 'done'
        : stage.state === 'active'
          ? 'active'
          : stage.from || stage.to
            ? 'planned'
            : 'undated';
    return {
      ...{ step, state, diaryIds, amount: none(), parts: {} },
      ...{ from: stage?.from || null, to: stage?.to || null },
      stage: stage ? { id: stage.id, name: stage.name } : null,
    };
  });
  const byId = new Map(rows.map((r) => [r.step.id, r]));
  const total = none();
  const unassigned: BuildItem[] = [];
  for (const x of itemsOf(p, cables)) {
    plus(total, x);
    const row = byId.get(stepOf(x.part, x.sourceId) ?? '');
    if (!row) {
      unassigned.push(x);
      continue;
    }
    plus(row.amount, x);
    plus((row.parts[x.part] ??= none()), x);
  }
  const conflicts = rows.flatMap((r) =>
    r.step.after.flatMap((id) => {
      const before = byId.get(id)?.to;
      const start = r.from ?? r.to;
      return before && start && start < before ? [{ stepId: r.step.id, beforeId: id }] : [];
    }),
  );
  return { rows, unassigned, total, stepOf, conflicts };
}

export type BuildMoment =
  /** Po dokončení kroku s tímhle pořadím; −1 = před začátkem. */
  | { kind: 'step'; index: number }
  /** Konec dne. */
  | { kind: 'day'; day: string }
  /** Jen kroky, které má harmonogram označené za hotové. */
  | { kind: 'actual' };
export interface BuildView {
  /** Hotové kroky. */
  built: Set<string>;
  /** Krok, který zrovna běží nebo je poslední hotový. */
  current: string | null;
  /** Kroky bez termínu, které den nemůže zařadit; ve 3D jsou vidět jen podle pořadí. */
  undated: string[];
  /** Kroky, které je potřeba zkontrolovat, než je následující zakryje. */
  check: string[];
}
/**
 * Co je v daném okamžiku postavené. Podle pořadí jsou hotové kroky až po zvolený. Podle dne jen ty
 * s termínem do toho dne; krok bez termínu se za hotový nebere. Podle skutečnosti jen ty, které má
 * někdo označené za hotové.
 */
export function buildView(t: BuildTimeline, at: BuildMoment): BuildView {
  const built = new Set<string>();
  let current: string | null = null;
  const undated: string[] = [];
  t.rows.forEach((r, i) => {
    const end = r.to ?? r.from;
    if (at.kind === 'step') {
      if (i <= at.index) {
        built.add(r.step.id);
        current = r.step.id;
      }
    } else if (at.kind === 'actual') {
      if (r.state === 'done' || r.state === 'documented') {
        built.add(r.step.id);
        current = r.step.id;
      } else if (r.state === 'active') current = r.step.id;
    } else if (!end) undated.push(r.step.id);
    else if (end <= at.day) {
      built.add(r.step.id);
      current = r.step.id;
    } else if (r.from && r.from <= at.day) current = r.step.id;
  });
  const covered = (id: string) =>
    t.rows.some((r) => built.has(r.step.id) && r.step.after.includes(id));
  return {
    ...{ built, current, undated },
    check: t.rows
      .filter((r) => r.step.hold && built.has(r.step.id) && !covered(r.step.id))
      .map((r) => r.step.id),
  };
}
/** Je prvek v tom okamžiku vidět? `lifted` jsou části, které uživatel dočasně odkryl. */
export function builtAt(
  t: BuildTimeline,
  view: BuildView,
  lifted: ReadonlySet<BuildPart>,
): (part: BuildPart | null, sourceId: string) => boolean {
  return (part, sourceId) => {
    if (!part) return true;
    if (lifted.has(part)) return false;
    const step = t.stepOf(part, sourceId);
    return !!step && view.built.has(step);
  };
}
