import { z } from 'zod';
const pct = z.number().min(0).max(100);
const id = z.string().min(1);
export const features = {
  list_editor_commands: {
    mode: 'read',
    description:
      'Dynamické příkazy editoru a schémata payload pro preview_edit, entity command, action update, data {type,payload}.',
    schema: z.strictObject({}),
  },
  simulate_lighting: {
    mode: 'read',
    description:
      'Orientační přímé osvětlení místnosti bez odrazů a denního světla. ID z list_geometry. Volitelné levelPct pro skupinu, warmPct a coolPct pro společné CCT výstupy. Výchozí jas 100 %. Simulace se neukládá.',
    schema: z.strictObject({
      roomId: id,
      planeMm: z.number().nonnegative().optional(),
      settings: z
        .array(
          z.strictObject({
            deviceId: id,
            levelPct: pct.optional(),
            warmPct: pct.optional(),
            coolPct: pct.optional(),
          }),
        )
        .max(500)
        .optional(),
    }),
  },
  preview_light_group: {
    mode: 'proposal',
    description:
      'Navrhne společný jas LED pásků. Pro rozdělení nastav split=true. Stejný fyzický výstup zůstává spojený. Potvrzuje uživatel.',
    schema: z.strictObject({
      deviceIds: z.array(id).min(2).max(100),
      split: z.boolean().optional(),
    }),
  },
} as const;
export type Feature = keyof typeof features;
export function isFeature(name: string): name is Feature {
  return Object.hasOwn(features, name);
}
export const featureTools = Object.entries(features).map(([name, f]) => ({
  name,
  description: f.description,
  inputSchema: z.toJSONSchema(f.schema, { target: 'draft-7' }),
  annotations: { readOnlyHint: f.mode === 'read', destructiveHint: false },
}));
