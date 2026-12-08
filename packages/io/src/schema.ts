import { IMPORT_STYLE_CLASSES, type Project, REVIEW_STATES, isId } from '@ed/core';
import { z } from 'zod';

const id = z.string().refine(isId, { message: 'Neplatné ID (ULID).' });
const entity = { id, origin: z.enum(['auto', 'manual']), locked: z.boolean() };

const point = z.strictObject({ x: z.number(), y: z.number() });
const provenance = {
  confidence: z.number().min(0).max(1).nullable(),
  reason: z.string().nullable(),
  review: z.enum(REVIEW_STATES).nullable(),
};

export const underlaySchema = z.strictObject({
  assetId: z.string().min(1),
  kind: z.enum(['pdf', 'image']),
  page: z.number().int().positive(),
  crop: z
    .strictObject({
      x: z.number(),
      y: z.number(),
      width: z.number().positive(),
      height: z.number().positive(),
    })
    .nullable(),
  mmPerUnit: z.number().positive().nullable(),
  rotationDeg: z.number(),
  offsetMm: point,
  opacity: z.number().min(0).max(1),
  locked: z.boolean(),
  visible: z.boolean(),
});

export const floorSchema = z.strictObject({
  ...entity,
  name: z.string(),
  elevationMm: z.number(),
  clearHeightMm: z.number().positive(),
  underlay: underlaySchema.nullable(),
  placement: z.strictObject({ offsetMm: point, rotationDeg: z.number() }),
});

export const wallNodeSchema = z.strictObject({
  ...entity,
  floorId: id,
  x: z.number(),
  y: z.number(),
});

export const wallSchema = z.strictObject({
  ...entity,
  ...provenance,
  floorId: id,
  startNode: id,
  endNode: id,
  thicknessMm: z.number().positive(),
  heightMm: z.number().positive(),
  type: z.enum(['exterior', 'loadBearing', 'partition', 'drywall']),
  layers: z.array(z.strictObject({ material: z.string(), thicknessMm: z.number().positive() })),
});

export const openingSchema = z.strictObject({
  ...entity,
  ...provenance,
  wallId: id,
  kind: z.enum([
    'window',
    'door',
    'frenchDoor',
    'pocketDoor',
    'liftSlide',
    'tiltSlide',
    'gate',
    'passage',
  ]),
  offsetMm: z.number(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  sillMm: z.number().nonnegative(),
  swing: z
    .strictObject({ hinge: z.enum(['start', 'end']), side: z.enum(['left', 'right']) })
    .nullable(),
  panels: z
    .array(
      z.strictObject({
        share: z.number().positive().max(1),
        slide: z.enum(['start', 'end']).nullable(),
      }),
    )
    .min(1)
    .nullable(),
  code: z.string().nullable(),
  blindCode: z.string().nullable(),
});

/** Importní profil (kopie v projektu i export/import JSON z knihovny prohlížeče). */
export const importProfileSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  generator: z.string().optional(),
  styleRules: z.array(z.strictObject({ key: z.string(), class: z.enum(IMPORT_STYLE_CLASSES) })),
  wallThicknessesMm: z.array(z.number().positive()),
  scaleHint: z.number().positive().optional(),
  roomTableHeaders: z
    .strictObject({
      number: z.array(z.string()),
      name: z.array(z.string()),
      height: z.array(z.string()),
      area: z.array(z.string()),
    })
    .optional(),
});

export const roomSchema = z.strictObject({
  ...entity,
  ...provenance,
  floorId: id,
  boundary: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('auto'), seed: point }),
    z.strictObject({ kind: z.literal('manual'), polygon: z.array(point).min(3) }),
  ]),
  number: z.string(),
  name: z.string(),
  type: z.enum([
    'room',
    'living-kitchen',
    'kitchen',
    'bedroom',
    'bathroom',
    'wc',
    'hall',
    'storage',
    'technical',
    'garage',
    'outdoor',
    'other',
  ]),
  clearHeightMm: z.number().positive(),
  areaTableM2: z.number().positive().nullable(),
});

/** Schéma projektu ve verzi SCHEMA_VERSION. Při změně modelu přidej migraci v migrations.ts. */
export const projectSchema = z
  .strictObject({
    id,
    schemaVersion: z.number().int(),
    name: z.string(),
    rulesProfile: z.string().min(1),
    network: z.enum(['TN-C-S', 'TN-S', 'TN-C', 'TT', 'IT']),
    voltageV: z.number().positive(),
    mainBreakerA: z.number().positive().nullable(),
    floors: z.record(z.string(), floorSchema),
    floorOrder: z.array(id),
    wallNodes: z.record(z.string(), wallNodeSchema),
    walls: z.record(z.string(), wallSchema),
    openings: z.record(z.string(), openingSchema),
    rooms: z.record(z.string(), roomSchema),
    importProfiles: z.array(importProfileSchema),
  })
  .superRefine((p, ctx) => {
    const keys = Object.keys(p.floors);
    const ref = (ok: boolean, path: (string | number)[], message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path, message });
    };
    for (const coll of ['floors', 'wallNodes', 'walls', 'openings', 'rooms'] as const) {
      for (const [key, value] of Object.entries(p[coll])) {
        ref(value.id === key, [coll, key], 'Klíč neodpovídá ID entity.');
      }
    }
    for (const n of Object.values(p.wallNodes)) {
      ref(
        n.floorId in p.floors,
        ['wallNodes', n.id, 'floorId'],
        'Uzel odkazuje na neexistující podlaží.',
      );
    }
    for (const w of Object.values(p.walls)) {
      ref(
        w.floorId in p.floors,
        ['walls', w.id, 'floorId'],
        'Stěna odkazuje na neexistující podlaží.',
      );
      for (const end of ['startNode', 'endNode'] as const) {
        const node = p.wallNodes[w[end]];
        ref(
          node?.floorId === w.floorId,
          ['walls', w.id, end],
          'Stěna odkazuje na neexistující uzel.',
        );
      }
      ref(w.startNode !== w.endNode, ['walls', w.id], 'Stěna má stejný počáteční a koncový uzel.');
    }
    for (const o of Object.values(p.openings)) {
      ref(
        o.wallId in p.walls,
        ['openings', o.id, 'wallId'],
        'Otvor odkazuje na neexistující stěnu.',
      );
    }
    for (const r of Object.values(p.rooms)) {
      ref(
        r.floorId in p.floors,
        ['rooms', r.id, 'floorId'],
        'Místnost odkazuje na neexistující podlaží.',
      );
    }
    if (p.floorOrder.length !== keys.length || !p.floorOrder.every((f) => f in p.floors)) {
      ctx.addIssue({
        code: 'custom',
        path: ['floorOrder'],
        message: 'Pořadí podlaží nesedí s podlažími.',
      });
    }
  });

export const manifestSchema = z.object({
  format: z.literal('edc'),
  formatVersion: z.literal(1),
  schemaVersion: z.number().int().nonnegative(),
  appVersion: z.string(),
  savedAt: z.string(),
});

export type EdcManifest = z.infer<typeof manifestSchema>;

/** Kontrola za běhu, že schéma odpovídá typu z jádra. */
export function parseProject(raw: unknown): Project {
  return projectSchema.parse(raw) as Project;
}
