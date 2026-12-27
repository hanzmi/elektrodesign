import type { Id, Project } from '@ed/core';
import { masonryCorners, masonryPlan } from './masonry';
import { masonryView } from './masonry-view';
import { roomFloors } from './resolve';

/** Jeden druh stavebního materiálu. Rozměry v mm. */
export type MasonryMaterial =
  | { group: 'masonry'; name: string; length: number; height: number; depth: number }
  | { group: 'lintel'; length: number; height: number; depth: number }
  | { group: 'ring'; height: number; depth: number }
  | { group: 'insulation'; thickness: number }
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

export interface MasonryQuantities {
  quantities: MasonryQuantity[];
  /** Stěny, u kterých je výkaz neúplný nebo se má zkontrolovat. */
  issues: MasonryIssue[];
}

const INPUTS = ['floors', 'walls', 'wallNodes', 'openings', 'rooms'] as const;
let last: { project: Project; result: MasonryQuantities } | undefined;

/**
 * Výměry zdiva celé stavby z kladečských plánů. Průběžná stěna rozdělená na úseky se počítá jednou
 * a každý díl patří právě jednomu úseku. Dořez se počítá jako celá tvárnice (zbytky se nevyužívají).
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
        for (const piece of plan.pieces) {
          const { id } = partAt(piece.x + piece.w / 2).wall;
          const sum = blocks.get(id) ?? { qty: 0, cuts: 0 };
          sum.qty += 1;
          if (!piece.full) sum.cuts += 1;
          blocks.set(id, sum);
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
      } else if (planned && w.type === 'exterior' && w.thicknessMm > draft.depth)
        add({
          material: { group: 'insulation', thickness: w.thicknessMm - draft.depth },
          wallId: w.id,
          qty,
        });
    }
  }
  return { quantities, issues };
}
