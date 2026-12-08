import { type Project, isId } from '@ed/core';
import { z } from 'zod';

const id = z.string().refine(isId, { message: 'Neplatné ID (ULID).' });
const entity = { id, origin: z.enum(['auto', 'manual']), locked: z.boolean() };

export const floorSchema = z.strictObject({
  ...entity,
  name: z.string(),
  elevationMm: z.number(),
  clearHeightMm: z.number().positive(),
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
  })
  .superRefine((p, ctx) => {
    const keys = Object.keys(p.floors);
    for (const key of keys) {
      if (p.floors[key]?.id !== key) {
        ctx.addIssue({
          code: 'custom',
          path: ['floors', key],
          message: 'Klíč neodpovídá ID podlaží.',
        });
      }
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
