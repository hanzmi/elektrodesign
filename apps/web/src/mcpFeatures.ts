import { z } from 'zod';
const channel = z.strictObject({ watts: z.number().positive(), lumens: z.number().positive() });
export const stripInput = z.strictObject({
  name: z.string().trim().min(1).max(180),
  voltage: z.union([z.literal(12), z.literal(24)]),
  priceCzk: z.number().nonnegative().nullable(),
  url: z
    .string()
    .regex(/^https:\/\/[^\s]+$/i)
    .max(2048)
    .optional(),
  profile: channel.extend({ cool: channel.optional() }),
});
const pct = z.number().min(0).max(100);
const id = z.string().min(1);
export const features = {
  read_strip_product: {
    mode: 'read',
    description:
      'Předvyplní parametry LED pásku z veřejné stránky e-shopu. Ověř údaje před uložením.',
    schema: z.strictObject({ url: z.string().max(2048) }),
  },
  preview_strip_type: {
    mode: 'proposal',
    description:
      'Přidá typ pásku do katalogu projektu. Cena Kč/m, výkon W/m a tok lm/m. U CCT je první kanál teplý a cool studený. Po potvrzení použij kód z list_catalog pro device.create.',
    schema: stripInput,
  },
  list_editor_commands: {
    mode: 'read',
    description:
      'Příkazy editoru (search podle názvu, schemas=true pro detaily, příznak private vyžaduje samostatný souhlas) a schémata payload pro preview_edit, entity command, action update, data {type,payload}.',
    schema: z.strictObject({ search: z.string().optional(), schemas: z.boolean().optional() }),
  },
  read_project_section: {
    mode: 'read',
    description:
      'Položky projektu včetně racků, vybavení, nastavení, vazeb a importů. Bez section vrátí dostupné sekce. Pro mapy lze vybrat id.',
    schema: z.strictObject({
      section: z.string().optional(),
      id: id.optional(),
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(100).optional(),
    }),
  },
  masonry_plan: {
    mode: 'read',
    description:
      'Kladečský plán průběžné stěny v mm včetně otvorů, vazby rohů, překladů a dořezů. Volitelně pouze jedna řada.',
    schema: z.strictObject({ wallId: id, row: z.int().positive().optional() }),
  },
  export_ets: {
    mode: 'read',
    description: 'Skupinové adresy KNX pro ETS jako CSV nebo XML.',
    schema: z.strictObject({ format: z.enum(['csv', 'xml']) }),
  },
  power_report: {
    mode: 'read',
    description: 'Bilance LED zdrojů a PoE, volitelně zatížení kanálů aktoru.',
    schema: z.strictObject({ panelDeviceId: id.optional() }),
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
      'Spojí jas i kabeláž LED pásků. wire=false spojí pouze jas. split=true ponechá kabeláž. Stejný fyzický výstup zůstává spojený. Potvrzuje uživatel.',
    schema: z.strictObject({
      deviceIds: z.array(id).min(2).max(100),
      wire: z.boolean().optional(),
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
