import { z } from 'zod';

/** Lokalizovaný text: povinně čeština, další jazyky volitelně. */
const localized = z.object({ cs: z.string().min(1) }).catchall(z.string());

/**
 * Hodnota parametru z normy. `null` = zatím nevyplněno uživatelem (hodnoty z norem nevymýšlíme).
 */
const paramValue = z.union([z.number(), z.string(), z.boolean(), z.null()]);

export const ruleSchema = z.strictObject({
  id: z.string().regex(/^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)+$/, 'ID pravidla ve tvaru OBLAST.NAZEV'),
  title: localized,
  source: z.strictObject({
    standard: z.string().min(1),
    clause: z.string().nullable(),
  }),
  appliesTo: z.strictObject({ entity: z.string().min(1), kind: z.string().optional() }),
  params: z.record(z.string(), paramValue),
  severity: z.enum(['error', 'warning', 'info']),
  enabled: z.boolean(),
  /** Poznámky k doplnění (TODO) – co a odkud má uživatel vyplnit. */
  todo: z.array(z.string()).optional(),
});

export const profileSchema = z
  .strictObject({
    profile: z.string().regex(/^[A-Z]{2}-\d{4}-\d{2}$/, 'Profil ve tvaru CZ-RRRR-MM'),
    country: z.string().length(2),
    language: z.string().min(2),
    defaults: z.strictObject({ network: z.string(), voltageV: z.number().positive() }),
    rules: z.array(ruleSchema),
  })
  .superRefine((p, ctx) => {
    const seen = new Set<string>();
    p.rules.forEach((r, i) => {
      if (seen.has(r.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', i, 'id'],
          message: `Duplicitní pravidlo ${r.id}`,
        });
      }
      seen.add(r.id);
    });
  });

export type Rule = z.infer<typeof ruleSchema>;
export type RulesProfile = z.infer<typeof profileSchema>;
