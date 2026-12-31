import type { FinishSlot, Id, Project, Wall } from '@ed/core';
import { FINISH_SLOTS } from '@ed/core';
import { floorWalls } from './plan';
import { areaM2, pointInPolygon } from './polygon';
import { resolveFloorRooms, roomFloors } from './resolve';
import { type RoomOutline, roomWallPieces } from './room-walls';
import { distance } from './vec2';

/** Výměry povrchů jedné místnosti bez ohledu na to, zda má zadanou skladbu. */
export interface RoomSurfaces {
  roomId: Id;
  floorId: Id;
  /** Plocha podlahy i stropu. */
  floorM2: number;
  /** Stěny bez otvorů a s ostěním. */
  wallM2: number;
  /** Z toho plocha, která se omítá: bez sádrokartonových příček. */
  wallBaseM2: number;
  tileM2: number;
  /** Stěny bez obkladu. */
  wallPaintM2: number;
  revealM2: number;
  skirtingM: number;
}
export interface FinishQuantity {
  slot: FinishSlot;
  name: string;
  roomId: Id;
  /** Sokl v metrech, ostatní v m². */
  qty: number;
}
/** Sádrokartonová příčka, nebo její vrstva, pokud je má zadané. */
export interface DrywallQuantity {
  wallId: Id;
  material: string | null;
  thickness: number;
  /** Plocha bez otvorů, m². */
  qty: number;
}
export interface FinishIssue {
  code:
    /** Místnost nemá uzavřený obrys, výměry chybí. */
    | 'noOutline'
    /** Za částí obrysu není stěna, do ploch se nepočítá. */
    | 'openEdge'
    /** Stěna má omítku ve vrstvách, v rozpočtu by byla dvakrát. */
    | 'plasterLayer';
  roomId: Id;
  lengthMm?: number;
}
export interface FinishQuantities {
  rooms: RoomSurfaces[];
  quantities: FinishQuantity[];
  drywall: DrywallQuantity[];
  issues: FinishIssue[];
}

const INPUTS = ['floors', 'floorOrder', 'walls', 'wallNodes', 'openings', 'rooms'] as const;
let last: { project: Project; result: FinishQuantities } | undefined;

/** Výměry dokončovacích prací celé stavby. Změna mimo geometrii a místnosti je nepřepočítává. */
export function finishQuantities(p: Project): FinishQuantities {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = calculate(p);
  last = { project: p, result };
  return result;
}

/** Délka společné části dvou úseků. */
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function calculate(p: Project): FinishQuantities {
  const rooms: RoomSurfaces[] = [];
  const quantities: FinishQuantity[] = [];
  const issues: FinishIssue[] = [];
  const openings = new Map<Id, Project['openings'][Id][]>();
  for (const o of Object.values(p.openings))
    openings.set(o.wallId, [...(openings.get(o.wallId) ?? []), o]);

  for (const floorId of p.floorOrder) {
    const walls = floorWalls(p, floorId);
    const found = resolveFloorRooms(p, floorId).rooms;
    const outlines = found.flatMap((r): RoomOutline[] =>
      r.polygon ? [{ id: r.id, polygon: r.polygon }] : [],
    );
    for (const r of found)
      if (!r.polygon && p.rooms[r.id]!.finish) issues.push({ code: 'noOutline', roomId: r.id });

    for (const outline of outlines) {
      const { finish = {}, clearHeightMm: clear } = p.rooms[outline.id]!;
      const { pieces, bareMm } = roomWallPieces(walls, outline, outlines);
      // Stěna stojící celá uvnitř obrys nedělí, má ale dva líce.
      const known = new Set(pieces.map((s) => s.wallId));
      const faces = pieces.map((s) => ({ ...s, top: clear, sides: 1 }));
      for (const w of walls) {
        const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
        if (known.has(w.id) || !pointInPolygon(mid, outline.polygon)) continue;
        faces.push({
          wallId: w.id,
          from: 0,
          to: distance(w.a, w.b),
          toRoomId: null,
          top: Math.min(clear, p.walls[w.id]!.heightMm),
          sides: 2,
        });
      }

      const bandTop = Math.min(clear, finish.tileHeightMm ?? clear);
      const around = finish.tileLengthMm === undefined;
      const reveal = finish.revealMm ?? 0;
      // všechno v mm a mm²
      let wall = 0,
        base = 0,
        band = 0,
        reveals = 0,
        skirting = 0;
      for (const s of faces) {
        const w = p.walls[s.wallId]!;
        const length = s.to - s.from;
        let net = length * s.top;
        let tiled = length * Math.min(s.top, bandTop);
        let foot = length;
        for (const o of openings.get(s.wallId) ?? []) {
          const [left, right] = [o.offsetMm - o.widthMm / 2, o.offsetMm + o.widthMm / 2];
          const width = overlap(s.from, s.to, left, right);
          if (!width) continue;
          const head = o.sillMm + o.heightMm;
          net -= width * overlap(0, s.top, o.sillMm, head);
          tiled -= width * overlap(0, Math.min(s.top, bandTop), o.sillMm, head);
          if (o.sillMm <= 0) foot -= width;
          if (!reveal || w.type !== 'exterior') continue;
          const jambs = [left, right].filter((x) => x >= s.from - 1 && x <= s.to + 1).length;
          const above = head < s.top ? width : 0;
          const all = (jambs * overlap(0, s.top, o.sillMm, head) + above) * reveal;
          reveals += all;
          net += all;
          tiled +=
            (jambs * overlap(0, bandTop, o.sillMm, head) + (head <= bandTop ? above : 0)) * reveal;
        }
        wall += net * s.sides;
        if (w.type !== 'drywall') base += net * s.sides;
        band += tiled * s.sides;
        skirting += foot * s.sides;
      }
      const floorM2 = areaM2(outline.polygon);
      const wallM2 = wall / 1e6;
      const tileM2 = !finish.tile
        ? 0
        : around
          ? band / 1e6
          : Math.min(wallM2, (finish.tileLengthMm! * bandTop) / 1e6);
      const row: RoomSurfaces = {
        roomId: outline.id,
        floorId,
        floorM2,
        wallM2,
        wallBaseM2: base / 1e6,
        tileM2,
        wallPaintM2: Math.max(0, wallM2 - tileM2),
        revealM2: reveals / 1e6,
        skirtingM: skirting / 1000,
      };
      rooms.push(row);

      const size: Record<FinishSlot, number> = {
        floor: floorM2,
        skirting: row.skirtingM,
        wallBase: row.wallBaseM2,
        tile: tileM2,
        wallPaint: row.wallPaintM2,
        ceilingBase: floorM2,
        ceilingPaint: floorM2,
      };
      for (const slot of FINISH_SLOTS) {
        const name = finish[slot];
        // plocha pod cm² je jen zaokrouhlení
        if (name && size[slot] > 1e-4)
          quantities.push({ slot, name, roomId: outline.id, qty: size[slot] });
      }
      if (
        bareMm > 50 &&
        (finish.wallBase || finish.wallPaint || finish.skirting || (finish.tile && around))
      )
        issues.push({ code: 'openEdge', roomId: outline.id, lengthMm: bareMm });
      const layered = (id: Id) =>
        p.walls[id]!.layers.some((l) => l.material.toLowerCase().includes('omít'));
      if (finish.wallBase && faces.some((s) => layered(s.wallId)))
        issues.push({ code: 'plasterLayer', roomId: outline.id });
    }
  }
  return { rooms, quantities, drywall: drywall(p, openings), issues };
}

function drywall(p: Project, openings: Map<Id, Project['openings'][Id][]>): DrywallQuantity[] {
  const levels = new Map<Id, ReturnType<typeof roomFloors>>();
  return Object.values(p.walls).flatMap((w: Wall): DrywallQuantity[] => {
    if (w.type !== 'drywall') return [];
    const [a, b] = [p.wallNodes[w.startNode], p.wallNodes[w.endNode]];
    if (!a || !b) return [];
    let level = levels.get(w.floorId);
    if (!level) levels.set(w.floorId, (level = roomFloors(p, w.floorId)));
    let area = distance(a, b) * w.heightMm;
    for (const o of openings.get(w.id) ?? []) {
      // výšky otvoru jsou od čisté podlahy, stěna stojí na hrubé
      const floor = level.at(w, o.offsetMm, o.floorRoomId);
      const bottom = o.sillMm <= 0 ? 0 : floor + o.sillMm;
      area -= o.widthMm * overlap(0, w.heightMm, bottom, floor + o.sillMm + o.heightMm);
    }
    const qty = Math.max(0, area) / 1e6;
    if (!qty) return [];
    return w.layers.length
      ? w.layers.map((l) => ({
          wallId: w.id,
          material: l.material,
          thickness: l.thicknessMm,
          qty,
        }))
      : [{ wallId: w.id, material: null, thickness: w.thicknessMm, qty }];
  });
}
