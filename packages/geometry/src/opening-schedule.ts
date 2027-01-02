import { type Id, type Opening, type Project, openingMarks } from '@ed/core';
import { roomFloors } from './resolve';

export interface OpeningRow {
  id: Id;
  mark: string;
  kind: Opening['kind'];
  widthMm: number;
  heightMm: number;
  sillMm: number;
  floorId: Id;
  rooms: string[];
  /** Pravé = závěsy vpravo při pohledu ze strany, na kterou se otevírá; null bez zadaného otevírání. */
  hand: 'left' | 'right' | null;
  /** Místnost, do které se otevírá; prázdné = ven nebo do nezařazené plochy. */
  into: string | null;
  code: string | null;
  blindCode: string | null;
}
export interface OpeningGroup {
  /** Kód z výpisu prvků, když ho mají všechny kusy stejný, jinak pořadové písmeno. */
  name: string;
  rows: OpeningRow[];
}
const HAND: readonly Opening['kind'][] = ['door', 'pocketDoor'];

/** Výpis oken a dveří. Stejný typ jsou jen kusy, které se shodnou ve všech rozměrech i otevírání. */
export function openingSchedule(p: Project): OpeningGroup[] {
  const marks = openingMarks(p);
  const levels = new Map(p.floorOrder.map((id) => [id, roomFloors(p, id)]));
  const groups = new Map<string, { rows: OpeningRow[]; prefix: string }>();
  for (const [id, mark] of marks) {
    const o = p.openings[id]!;
    const w = p.walls[o.wallId];
    const level = w && levels.get(w.floorId);
    if (!w || !level) continue;
    const near = (side: 'left' | 'right') => level.adjacent(w, o.offsetMm, side);
    const names = (['left', 'right'] as const).flatMap((s) => near(s).map((z) => z.name));
    const { swing } = o;
    const hand =
      swing && HAND.includes(o.kind)
        ? (swing.side === 'left') === (swing.hinge === 'start')
          ? 'right'
          : 'left'
        : null;
    const row: OpeningRow = {
      ...{ id, mark, kind: o.kind, widthMm: o.widthMm, heightMm: o.heightMm, sillMm: o.sillMm },
      ...{ floorId: w.floorId, rooms: [...new Set(names.filter(Boolean))], hand },
      into: swing && o.kind !== 'pocketDoor' ? (near(swing.side)[0]?.name ?? null) : null,
      ...{ code: o.code, blindCode: o.blindCode },
    };
    const key = JSON.stringify([
      ...[o.kind, o.widthMm, o.heightMm, o.sillMm, hand, o.panels, o.code, o.blindCode],
      o.doorSize ?? null,
    ]);
    const group = groups.get(key) ?? { rows: [], prefix: mark.replace(/\d+$/, '') };
    group.rows.push(row);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  const count = new Map<string, number>();
  for (const g of list) {
    const code = g.rows[0]!.code;
    if (code) count.set(code, (count.get(code) ?? 0) + 1);
  }
  const letters = new Map<string, number>();
  return list.map(({ rows, prefix }) => {
    const code = rows[0]!.code;
    if (code && count.get(code) === 1) return { name: code, rows };
    const n = letters.get(prefix) ?? 0;
    letters.set(prefix, n + 1);
    return { name: `${prefix}-${letter(n)}`, rows };
  });
}
/** A až Z, pak AA, AB a dál. */
const letter = (n: number): string =>
  (n >= 26 ? letter(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
