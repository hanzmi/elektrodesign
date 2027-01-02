import { z } from 'zod';

/**
 * Prezentace domu: scény za sebou a nastavení klipu. Kamery a kresba se počítají z projektu, tady je
 * jen to, co volí uživatel.
 */
export const PRESENTATION_SCENES = [
  'plan',
  'sheets',
  'rise',
  'build',
  'orbit',
  'walk',
  'dusk',
] as const;
export type PresentationScene = (typeof PRESENTATION_SCENES)[number];
export const PRESENTATION_MAX_S = 300;

const key = z.string().min(1).max(64);
export const presentationSchema = z
  .strictObject({
    scenes: z
      .array(
        z.strictObject({
          id: key,
          kind: z.enum(PRESENTATION_SCENES),
          seconds: z.number().min(1).max(60),
          /** Titulek přes obraz; prázdný = bez titulku. */
          title: z.string().trim().max(80),
        }),
      )
      .min(1)
      .max(20),
    format: z.enum(['16:9', '9:16']),
    /** Kratší strana obrazu v bodech. */
    size: z.union([z.literal(720), z.literal(1080)]),
    fps: z.union([z.literal(24), z.literal(25), z.literal(30)]),
    /** Bez názvu stavby, adresy, jmen místností a poznámek. */
    anonymous: z.boolean(),
    /** Okamžik denních scén; null = letní odpoledne letošního roku. */
    at: z.iso.datetime().nullable(),
  })
  .refine(
    (v) => new Set(v.scenes.map((s) => s.id)).size === v.scenes.length,
    'Dvě scény se stejným ID',
  )
  .refine(
    (v) => v.scenes.reduce((n, s) => n + s.seconds, 0) <= PRESENTATION_MAX_S,
    'Prezentace je delší než 5 minut',
  );
export type Presentation = z.infer<typeof presentationSchema>;

const scene = (kind: PresentationScene, seconds: number, title: string) => ({
  ...{ id: kind, kind, seconds, title },
});
/** Šablona 36 s: od os půdorysu po rozsvícený dům. */
export const DEFAULT_PRESENTATION: Presentation = {
  scenes: [
    scene('plan', 8, 'Půdorys'),
    scene('sheets', 7, 'Kóty a výkresy'),
    scene('rise', 8, 'Od výkresu k domu'),
    scene('orbit', 8, 'Dům'),
    scene('dusk', 5, 'Večer'),
  ],
  ...{ format: '16:9', size: 1080, fps: 30, anonymous: true, at: null },
};

/** Rozměr obrazu. */
export const presentationSize = ({ format, size }: Pick<Presentation, 'format' | 'size'>) => {
  const long = (size * 16) / 9;
  return format === '16:9' ? { width: long, height: size } : { width: size, height: long };
};
/** První snímek každé scény a počet všech snímků; zaokrouhluje se součet, ne jednotlivé scény. */
export function presentationFrames({ scenes, fps }: Pick<Presentation, 'scenes' | 'fps'>) {
  const ends = scenes.reduce<number[]>((n, s) => [...n, (n.at(-1) ?? 0) + s.seconds], []);
  const starts = [0, ...ends].map((s) => Math.round(s * fps));
  return { starts: starts.slice(0, -1), total: starts.at(-1)! };
}
