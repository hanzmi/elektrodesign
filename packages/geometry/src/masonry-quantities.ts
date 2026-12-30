import type { Id, Project } from '@ed/core';
import { masonryCorners, masonryPlan } from './masonry';
import { masonryView } from './masonry-view';
import {
  type BlockUse,
  type MasonryAuxItem,
  type MasonryOrder,
  blockKey,
  cutEnds,
  masonryAux,
  masonryOrder,
  ringBarLength,
  ringStirrups,
} from './masonry-order';
import { roomFloors } from './resolve';

/** Jeden druh stavebního materiálu. Rozměry v mm. */
export type MasonryMaterial =
  | { group: 'masonry'; name: string; length: number; height: number; depth: number }
  | { group: 'lintel'; length: number; height: number; depth: number }
  | { group: 'ring'; height: number; depth: number }
  | { group: 'insulation'; thickness: number }
  | { group: 'masonryAux'; item: MasonryAuxItem; size: number | null }
  | { group: 'layer'; material: string; thickness: number };

export interface MasonryQuantity {
  material: MasonryMaterial;
  wallId: Id;
  /** Překlad patří otvoru, ostatní stěně. */
  openingId?: Id;
  /** Kusy tvárnic a překladů, metry věnce, m² izolace a vrstev. */
  qty: number;
  /** Kolik z počtu tvárnic jsou dořezy. */
  cuts?: number;
}

export interface MasonryIssue {
  code: 'noPlan' | 'invalid' | 'check';
  wallId: Id;
  message?: string;
}

interface RingRun {
  key: string;
  wallId: Id;
  floorId: Id;
  start: Id;
  end: Id;
  bottomMm: number;
  heightMm: number;
  depthMm: number;
  lengthM: number;
  corners: number;
  concreteM3: number | null;
  formworkM2: number;
  barsM: number | null;
  stirrups: number | null;
  stirrupsM: number | null;
}
export interface MasonryQuantities {
  rings: (RingRun & { cornerPieces: number | null; cornerM: number | null })[];
  quantities: MasonryQuantity[];
  /** Objednávka po druzích tvárnic. */
  orders: MasonryOrder[];
  /** Stěny, u kterých je výkaz neúplný nebo se má zkontrolovat. */
  issues: MasonryIssue[];
}

const INPUTS = ['floors', 'walls', 'wallNodes', 'openings', 'rooms', 'masonrySpecs'] as const;
let last: { project: Project; result: MasonryQuantities } | undefined;

/**
 * Výměry zdiva celé stavby z kladečských plánů. Průběžná stěna rozdělená na úseky se počítá jednou
 * a každý díl patří právě jednomu úseku. Dořez se počítá jako celá tvárnice, pokud
 * u ní není zapnuté sdílení dořezů.
 * Změna mimo geometrii (cena, zapojení) výsledek nepřepočítává.
 */
export function masonryQuantities(p: Project): MasonryQuantities {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = calculate(p);
  last = { project: p, result };
  return result;
}

function calculate(p: Project): MasonryQuantities {
  const quantities: MasonryQuantity[] = [];
  const issues: MasonryIssue[] = [];
  const uses = new Map<string, BlockUse>();
  const runs: RingRun[] = [];
  const seen = new Set<Id>();
  const floors = new Map<Id, ReturnType<typeof roomFloors>>();
  for (const wall of Object.values(p.walls)) {
    if (seen.has(wall.id) || wall.type === 'drywall') continue;
    let levels = floors.get(wall.floorId);
    if (!levels) floors.set(wall.floorId, (levels = roomFloors(p, wall.floorId)));
    const { view, draft } = masonryView(p, wall, levels);
    const parts = view.parts.filter((part) => !seen.has(part.wall.id));
    for (const part of parts) seen.add(part.wall.id);
    const planned = !!view.settings;
    // Úsek zahrnutý do jiné průběžné stěny se podruhé nezapočte.
    const own = new Set(parts.map((part) => part.wall.id));
    const add = (q: MasonryQuantity) => {
      if (own.has(q.wallId)) quantities.push(q);
    };

    if (planned) {
      try {
        const plan = masonryPlan(
          view.length,
          wall.heightMm,
          view.openings,
          draft,
          masonryCorners(view.context, view.wall, draft),
          levels.base,
        );
        // Kraje plánu přesahují osu, patří proto krajním úsekům.
        const partAt = (x: number) =>
          view.parts.filter((part) => part.offset <= x - plan.left).at(-1) ?? view.parts[0]!;
        const { name, length, height, depth } = draft;
        const blocks = new Map<Id, { qty: number; cuts: number }>();
        const key = blockKey(draft);
        const spec = p.masonrySpecs?.[key] ?? {};
        const use = uses.get(key) ?? {
          block: { name, length, height, depth },
          full: 0,
          cuts: [],
          netM3: 0,
          aux: [],
        };
        uses.set(key, use);
        const endOf = cutEnds(plan.pieces, draft.joint);
        const aux = (item: MasonryAuxItem, size: number | null, qty: number) => {
          use.aux.push({ item, size, qty });
          add({ material: { group: 'masonryAux', item, size }, wallId: wall.id, qty });
        };
        const needs = masonryAux(plan, draft, spec);
        for (const a of needs) aux(a.item, a.size, a.qty);
        if (plan.ring) {
          const r = plan.ring;
          const stirrups = spec.stirrupStepMm ? ringStirrups(r.w, spec.stirrupStepMm) : null;
          runs.push({
            key,
            wallId: wall.id,
            floorId: wall.floorId,
            start: view.wall.startNode,
            end: view.wall.endNode,
            bottomMm: r.y,
            heightMm: r.h,
            depthMm: depth,
            lengthM: r.w / 1000,
            corners: 0,
            concreteM3: needs.find((x) => x.item === 'concrete')?.qty ?? null,
            formworkM2: spec.uProfileMm ? 0 : (r.w * r.h * (2 - (spec.ringFaces ?? 0))) / 1e6,
            barsM: ringBarLength(r.w, spec),
            stirrups,
            stirrupsM:
              stirrups && spec.stirrupLengthMm ? (stirrups * spec.stirrupLengthMm) / 1000 : null,
          });
        }
        for (const piece of plan.pieces) {
          const { id } = partAt(piece.x + piece.w / 2).wall;
          const sum = blocks.get(id) ?? { qty: 0, cuts: 0 };
          sum.qty += 1;
          if (!piece.full) sum.cuts += 1;
          blocks.set(id, sum);
          if (!own.has(id)) continue;
          const notched = piece.notches.reduce((s, n) => s + n.w * n.h, 0);
          use.netM3 += (piece.w * piece.h - notched) * depth * 1e-9;
          if (piece.full) use.full += 1;
          else
            use.cuts.push({
              wallId: id,
              row: piece.row,
              w: piece.w,
              from: piece.cutLeft ?? null,
              end: endOf(piece),
            });
        }
        const block = { group: 'masonry', name, length, height, depth } as const;
        for (const [wallId, sum] of blocks) add({ material: block, wallId, ...sum });
        plan.lintels.forEach((beam, i) => {
          const opening = view.openings[i]!;
          add({
            material: { group: 'lintel', length: beam.w, height: beam.h, depth },
            wallId: opening.wallId,
            openingId: opening.id,
            qty: 1,
          });
        });
        const { ring } = plan;
        if (ring)
          view.parts.forEach((part, i) => {
            const from = i === 0 ? ring.x : Math.max(ring.x, part.offset + plan.left);
            const next = view.parts[i + 1];
            const to = Math.min(ring.x + ring.w, next ? next.offset + plan.left : Infinity);
            if (to > from)
              add({
                material: { group: 'ring', height: ring.h, depth },
                wallId: part.wall.id,
                qty: (to - from) / 1000,
              });
          });
        for (const message of new Set([...plan.lintelWarnings, ...plan.ringWarnings]))
          issues.push({ code: 'check', wallId: wall.id, message });
      } catch (e) {
        issues.push({ code: 'invalid', wallId: wall.id, message: (e as Error).message });
      }
    } else for (const part of parts) issues.push({ code: 'noPlan', wallId: part.wall.id });

    for (const { wall: w, length } of parts) {
      const holes = view.openings.reduce((sum, o) => {
        if (o.wallId !== w.id) return sum;
        const top = Math.min(w.heightMm, o.floorMm + o.sillMm + o.heightMm);
        // Pod dveřmi ani průchodem nezbývá izolace ve výšce skladby podlahy.
        const bottom = o.sillMm === 0 && o.kind !== 'window' ? 0 : o.floorMm + o.sillMm;
        return sum + o.widthMm * Math.max(0, top - bottom);
      }, 0);
      const qty = Math.max(0, length * w.heightMm - holes) / 1e6;
      if (!qty) continue;
      if (w.layers.length) {
        const layers = [...w.layers];
        if (planned) {
          // Zděnou vrstvu už pokrývají tvárnice, nepočítat ji podruhé.
          const off = (l: (typeof layers)[number]) => Math.abs(l.thicknessMm - draft.depth);
          layers.splice(layers.indexOf(layers.reduce((a, b) => (off(b) < off(a) ? b : a))), 1);
        }
        for (const { material, thicknessMm } of layers)
          add({
            material: { group: 'layer', material, thickness: thicknessMm },
            wallId: w.id,
            qty,
          });
      } else if (planned && w.type === 'exterior' && w.thicknessMm > draft.depth) {
        add({
          material: { group: 'insulation', thickness: w.thicknessMm - draft.depth },
          wallId: w.id,
          qty,
        });
        const perM2 = p.masonrySpecs?.[blockKey(draft)]?.insulationAnchorsPerM2;
        const use = uses.get(blockKey(draft));
        if (perM2 && use) {
          const need = { item: 'insulationAnchor', size: null } as const;
          const anchors = Math.ceil(qty * perM2 - 1e-9);
          use.aux.push({ ...need, qty: anchors });
          add({ material: { group: 'masonryAux', ...need }, wallId: w.id, qty: anchors });
        }
      }
    }
  }
  // Stejný uzel ve stejné výšce tvoří nejvýš jeden roh. Průběžné stěny jsou již spojené.
  const nodes = new Map<string, { id: Id; list: RingRun[] }>();
  for (const run of runs)
    for (const id of [run.start, run.end]) {
      const key = run.floorId + '/' + id + '/' + Math.round(run.bottomMm);
      const node = nodes.get(key) ?? { id, list: [] as RingRun[] };
      node.list.push(run);
      nodes.set(key, node);
    }
  for (const { id, list } of nodes.values()) {
    if (list.length !== 2) continue;
    const origin = p.wallNodes[id]!;
    const vector = (r: RingRun) => {
      const q = p.wallNodes[r.start === id ? r.end : r.start]!;
      return { x: q.x - origin.x, y: q.y - origin.y };
    };
    const a = vector(list[0]!),
      b = vector(list[1]!);
    if (Math.abs(a.x * b.y - a.y * b.x) < 1e-6) continue;
    list.sort((a, b) => b.depthMm - a.depthMm || a.key.localeCompare(b.key, 'cs'))[0]!.corners++;
  }
  const rings = runs.map((run) => {
    const s = p.masonrySpecs?.[run.key] ?? {};
    const cornerPieces = !run.corners
      ? 0
      : s.cornerBars === undefined
        ? null
        : s.cornerBars * run.corners;
    const cornerM =
      cornerPieces === 0
        ? 0
        : cornerPieces && s.cornerLengthMm
          ? (cornerPieces * s.cornerLengthMm) / 1000
          : null;
    if (cornerM && s.cornerDiameterMm) {
      const item = 'rebar',
        size = s.cornerDiameterMm;
      uses.get(run.key)!.aux.push({ item, size, qty: cornerM });
      quantities.push({
        material: { group: 'masonryAux', item, size },
        wallId: run.wallId,
        qty: cornerM,
      });
    }
    return { ...run, cornerPieces, cornerM };
  });
  const orders = [...uses].map(([key, use]) => masonryOrder(use, p.masonrySpecs?.[key] ?? {}));
  for (const order of orders) {
    if (!order.spec.shareCuts) continue;
    // Společnou tvárnici nese stěna většího dílu.
    const opened = new Map<Id, number>();
    for (const { pieces } of order.shared) {
      const id = pieces[0]!.wallId;
      opened.set(id, (opened.get(id) ?? 0) + 1);
    }
    for (const q of quantities)
      if (q.material.group === 'masonry' && blockKey(q.material) === order.key)
        q.qty += (opened.get(q.wallId) ?? 0) - (q.cuts ?? 0);
  }
  return { quantities, orders, issues, rings };
}

/** Neúplné výměry se nesčítají do zdánlivě kompletní objednávky. */
export function ringTotals(rows: MasonryQuantities['rings']) {
  const sum = (
    field: 'cornerM' | 'cornerPieces' | 'barsM' | 'stirrups' | 'stirrupsM' | 'concreteM3',
  ) => (rows.some((r) => r[field] === null) ? null : rows.reduce((n, r) => n + r[field]!, 0));
  const cornerM = sum('cornerM'),
    barsM = sum('barsM'),
    stirrupsM = sum('stirrupsM');
  return {
    lengthM: rows.reduce((n, r) => n + r.lengthM, 0),
    corners: rows.reduce((n, r) => n + r.corners, 0),
    formworkM2: rows.reduce((n, r) => n + r.formworkM2, 0),
    concreteM3: sum('concreteM3'),
    cornerPieces: sum('cornerPieces'),
    stirrups: sum('stirrups'),
    cornerM,
    barsM,
    stirrupsM,
    steelM:
      cornerM === null || barsM === null || stirrupsM === null ? null : cornerM + barsM + stirrupsM,
  };
}
