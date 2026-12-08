import type { Id, OpeningKind, Point, WallType } from '@ed/core';
import type { ImportPlanPayload } from '@ed/geometry';
import type { ImportProposal } from './import';
import type { OpeningProposal } from './openings';

/** Strukturovaný důvod návrhu; text z něj skládá UI přes i18n. */
export type ImportReason =
  | { entity: 'wall'; thicknessMm: number; measuredMm: number; snapped: boolean }
  | { entity: 'opening'; kind: OpeningKind; code: string | null; arc: boolean }
  | { entity: 'room'; number: string | null; areaM2: number; tableM2: number | null };

/**
 * Druh stěny odhadnutý z tloušťky (uživatel ho v kontrole návrhu může změnit):
 * od 300 mm obvodová, od 250 mm nosná vnitřní, jinak příčka.
 */
export function wallTypeFor(thicknessMm: number): WallType {
  if (thicknessMm >= 300) return 'exterior';
  if (thicknessMm >= 250) return 'loadBearing';
  return 'partition';
}

/**
 * Převede návrh importu na payload příkazu `plan.import`: souřadnice posune tak, aby levý horní
 * roh výřezu byl počátkem podlaží, a vynechá otvory, které se na stěnu nevejdou.
 */
export function buildImportPlan(
  proposal: ImportProposal,
  opts: { floorId: Id; originMm: Point; reason: (r: ImportReason) => string },
): { payload: ImportPlanPayload; skipped: OpeningProposal[] } {
  const { nodes, walls } = proposal.walls;
  const length = (i: number) => {
    const w = walls[i]!;
    const a = nodes[w.start]!;
    const b = nodes[w.end]!;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const skipped: OpeningProposal[] = [];
  const openings: ImportPlanPayload['openings'] = [];
  for (const o of proposal.openings) {
    const fits =
      walls[o.wall] !== undefined &&
      o.offsetMm - o.widthMm / 2 >= 0 &&
      o.offsetMm + o.widthMm / 2 <= length(o.wall);
    if (!fits) {
      skipped.push(o);
      continue;
    }
    openings.push({
      wall: o.wall,
      kind: o.kind,
      offsetMm: o.offsetMm,
      widthMm: o.widthMm,
      ...(o.swing ? { swing: o.swing } : {}),
      code: o.code,
      blindCode: o.blindCode,
      confidence: o.confidence,
      reason: opts.reason({ entity: 'opening', kind: o.kind, code: o.code, arc: o.swing !== null }),
    });
  }
  return {
    payload: {
      floorId: opts.floorId,
      nodes: nodes.map((p) => ({ x: p.x - opts.originMm.x, y: p.y - opts.originMm.y })),
      walls: walls.map((w) => ({
        start: w.start,
        end: w.end,
        thicknessMm: w.thicknessMm,
        type: wallTypeFor(w.thicknessMm),
        confidence: w.confidence,
        reason: opts.reason({
          entity: 'wall',
          thicknessMm: w.thicknessMm,
          measuredMm: w.measuredThicknessMm,
          snapped: w.snapped,
        }),
      })),
      openings,
      rooms: proposal.rooms.map((r) => ({
        seed: { x: r.seed.x - opts.originMm.x, y: r.seed.y - opts.originMm.y },
        number: r.number,
        name: r.name,
        type: r.type,
        // bez výšky z tabulky převezme místnost výšku podlaží
        ...(r.clearHeightMm !== null ? { clearHeightMm: r.clearHeightMm } : {}),
        areaTableM2: r.areaTableM2,
        confidence: r.confidence,
        reason: opts.reason({
          entity: 'room',
          number: r.number || null,
          areaM2: r.areaM2,
          tableM2: r.areaTableM2,
        }),
      })),
    },
    skipped,
  };
}
