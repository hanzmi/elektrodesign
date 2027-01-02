import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Id } from './ids';
import type { Opening, OpeningKind, Project } from './model';

/**
 * Sada stavebních výkresů. Výkresy se vždy odvozují z návrhu, tady je jen to, co z něj odvodit
 * nejde: volby listu, čáry řezů, ruční poznámky, razítko a vydané revize.
 */
const key = z.string().min(1).max(80);
const text = z.string().trim().max(200);
const coord = z.number().min(-1e7).max(1e7);
const point = z.strictObject({ x: coord, y: coord });
export const DRAWING_FORMATS = ['A4', 'A3', 'A2', 'A1'] as const;
export type DrawingFormat = (typeof DRAWING_FORMATS)[number];
export const DRAWING_SCALES = [50, 75, 100, 200] as const;
export const NOTE_ANCHORS = ['opening', 'wall', 'room', 'stair', 'roof'] as const;
export type NoteAnchor = (typeof NOTE_ANCHORS)[number];

const section = z.strictObject({
  id: key,
  name: text.min(1).max(20),
  /** Čára řezu v mm projektu; pohled je vpravo od směru a → b. */
  a: point,
  b: point,
});
const note = z.strictObject({
  id: key,
  text: text.min(1),
  /** Poznámka drží na prvku. Když prvek zmizí, zůstane v seznamu ke kontrole. */
  anchor: z.strictObject({ kind: z.enum(NOTE_ANCHORS), id: key }),
  /** Posun textu od prvku, mm ve skutečnosti. */
  dxMm: coord,
  dyMm: coord,
});
const stamp = z.strictObject({ author: text, checker: text, client: text, address: text });
const issue = z.strictObject({
  id: key,
  rev: z.int().positive(),
  date: z.iso.date(),
  note: text,
  /** Otisk obsahu listů při vydání, podle čísla listu. */
  sheets: z.record(z.string().max(12), z.string().max(40)),
});
export const drawingSetSchema = z.strictObject({
  format: z.enum(DRAWING_FORMATS),
  /** null = první měřítko, do kterého se obsah vejde. */
  scale: z.union(DRAWING_SCALES.map((x) => z.literal(x))).nullable(),
  stamp,
  sections: z.array(section).max(6),
  notes: z.array(note).max(500),
  /** Značky otvorů zafixované vydáním, podle ID otvoru. */
  marks: z.record(key, z.string().max(20)),
  issues: z.array(issue).max(200),
});
export type DrawingSet = z.infer<typeof drawingSetSchema>;
export type DrawingNote = z.infer<typeof note>;
export type DrawingSection = z.infer<typeof section>;
export type DrawingIssue = z.infer<typeof issue>;
export const emptyDrawingSet = (): DrawingSet => ({
  ...{ format: 'A3', scale: null, sections: [], notes: [], marks: {}, issues: [] },
  stamp: { author: '', checker: '', client: '', address: '' },
});
const own = (d: Project) => (d.drawings ??= emptyDrawingSet());

const PREFIX: Record<OpeningKind, string> = {
  ...{ window: 'O', liftSlide: 'O', tiltSlide: 'O', door: 'D', frenchDoor: 'D', pocketDoor: 'D' },
  ...{ gate: 'V', passage: 'P' },
};
/** Značka každého otvoru. Vydané značky zůstávají, nové dostanou další volné číslo. */
export function openingMarks(
  p: Pick<Project, 'openings' | 'walls' | 'floorOrder' | 'drawings'>,
): Map<Id, string> {
  const fixed = p.drawings?.marks ?? {};
  const used = new Set(Object.values(fixed));
  const floor = (o: Opening) => p.floorOrder.indexOf(p.walls[o.wallId]?.floorId as Id);
  const list = Object.values(p.openings).sort(
    (a, b) => floor(a) - floor(b) || (a.id < b.id ? -1 : 1),
  );
  const next = new Map<string, number>();
  return new Map(
    list.map((o) => {
      if (fixed[o.id]) return [o.id, fixed[o.id]!];
      const prefix = PREFIX[o.kind];
      let n = next.get(prefix) ?? 1;
      let mark: string;
      do mark = prefix + String(n++).padStart(2, '0');
      while (used.has(mark));
      next.set(prefix, n);
      return [o.id, mark];
    }),
  );
}
/** Existuje ještě prvek, na kterém poznámka drží? */
export const noteAnchored = (p: Project, { anchor: { kind, id } }: DrawingNote): boolean =>
  kind === 'opening'
    ? id in p.openings
    : kind === 'wall'
      ? id in p.walls
      : kind === 'room'
        ? id in p.rooms
        : (p[kind === 'stair' ? 'stairs' : 'roofs'] ?? []).some((x) => x.id === id);

const options = z.strictObject({
  format: drawingSetSchema.shape.format.optional(),
  scale: drawingSetSchema.shape.scale.optional(),
  stamp: stamp.partial().optional(),
});
export const setDrawingOptions = defineCommand<z.infer<typeof options>>(
  'drawing.setOptions',
  (d, v) => {
    const set = own(d);
    if (v.format) set.format = v.format;
    if (v.scale !== undefined) set.scale = v.scale;
    Object.assign(set.stamp, v.stamp);
  },
  options,
);
export const saveDrawingSection = defineCommand<DrawingSection>(
  'drawing.saveSection',
  (d, row) => {
    if (Math.hypot(row.a.x - row.b.x, row.a.y - row.b.y) < 100)
      throw new CommandError('Čára řezu je kratší než 100 mm.');
    const list = own(d).sections;
    const i = list.findIndex((x) => x.id === row.id);
    if (i >= 0) list[i] = row;
    else if (list.length >= 6) throw new CommandError('Sada může mít nejvýš šest řezů.');
    else list.push(row);
  },
  section,
);
export const saveDrawingNote = defineCommand<DrawingNote>(
  'drawing.saveNote',
  (d, row) => {
    const list = own(d).notes;
    const i = list.findIndex((x) => x.id === row.id);
    if (!noteAnchored(d as Project, row))
      throw new CommandError('Prvek, ke kterému poznámka patří, v projektu není.');
    if (i >= 0) list[i] = row;
    else list.push(row);
  },
  note,
);
const removal = z.strictObject({ list: z.enum(['sections', 'notes']), id: key });
export const removeDrawingRow = defineCommand<z.infer<typeof removal>>(
  'drawing.remove',
  (d, { list, id }) => {
    const rows: { id: string }[] = own(d)[list];
    const i = rows.findIndex((x) => x.id === id);
    if (i < 0) throw new CommandError('Řez nebo poznámka už neexistuje.');
    rows.splice(i, 1);
  },
  removal,
);
const issuing = z.strictObject({
  id: key,
  date: issue.shape.date,
  note: text,
  sheets: issue.shape.sheets,
});
/** Vydá revizi: zapíše otisky listů a zafixuje značky otvorů. */
export const issueDrawings = defineCommand<z.infer<typeof issuing>>(
  'drawing.issue',
  (d, v) => {
    if (!Object.keys(v.sheets).length) throw new CommandError('Sada nemá žádný list.');
    const set = own(d);
    if (set.issues.some((x) => x.id === v.id)) throw new CommandError('Revize už je vydaná.');
    set.marks = Object.fromEntries(openingMarks(d as Project));
    set.issues.push({ ...v, rev: (set.issues.at(-1)?.rev ?? 0) + 1 });
  },
  issuing,
);
