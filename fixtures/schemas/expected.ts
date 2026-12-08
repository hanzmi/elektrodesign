/**
 * Schémata očekávaných výstupů (golden testy) pro fixtures/<dům>-expected/.
 * JSON Schema soubory vedle se generují z těchto definic testem expected.test.ts.
 */
import { z } from 'zod';

const sha256 = z.union([z.string().regex(/^[0-9a-f]{64}$/), z.null()]);
const source = z.strictObject({
  file: z.string().min(1),
  sha256,
  page: z.number().int().positive(),
});
const match = z.enum(['exact', 'contains']);

const base = {
  $schema: z.string().optional(),
  fixture: z.string().min(1),
  /** false = hodnoty zatím neověřil člověk proti výkresu. */
  verified: z.boolean(),
  todo: z.array(z.string()).optional(),
};

export const floorplanExpected = z.strictObject({
  ...base,
  source,
  scale: z.strictObject({
    ratio: z.number().positive(),
    sheetMm: z.tuple([z.number(), z.number()]),
  }),
  tolerances: z.strictObject({
    roomAreaPct: z.number().nonnegative(),
    outlineMm: z.number().nonnegative(),
    wallThicknessMm: z.number().nonnegative(),
  }),
  outline: z.strictObject({ widthMm: z.number().positive(), depthMm: z.number().positive() }),
  wallTypes: z.array(
    z.strictObject({
      thicknessMm: z.number().positive(),
      layers: z
        .array(z.strictObject({ material: z.string(), mm: z.number().positive() }))
        .optional(),
    }),
  ),
  rooms: z.strictObject({
    match,
    items: z.array(
      z.strictObject({
        number: z.string().min(1),
        name: z.string().min(1),
        type: z.string().optional(),
        clearHeightMm: z.number().positive(),
        areaM2: z.number().positive(),
      }),
    ),
  }),
  openings: z.strictObject({
    match,
    byCode: z.record(
      z.string().regex(/^[a-z]\.\d{2}$/),
      z.strictObject({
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
        count: z.number().int().positive(),
      }),
    ),
  }),
  blinds: z.strictObject({
    match,
    byCode: z.record(z.string().regex(/^r\.\d{2}$/), z.number().int().positive()),
  }),
});

const breaker = z.strictObject({
  curve: z.enum(['B', 'C', 'D']),
  ratedA: z.number().positive(),
  poles: z.enum(['1', '1+N', '3', '3+N']),
  breakingKa: z.number().positive().optional(),
});

const cable = z.strictObject({
  type: z.string().min(1),
  cores: z.number().int().positive(),
  crossSectionMm2: z.number().positive(),
});

const rcdType = z.enum(['AC', 'A', 'F', 'B']);

const output = z.strictObject({
  number: z.string().nullable(),
  designation: z.string().min(1),
  /** null = popis zatím neověřen. */
  description: z.string().nullable(),
  kind: z.enum(['circuit', 'reserve', 'feeder']).optional(),
  breaker: breaker.nullable(),
  /** null = bez chrániče, string = označení chrániče skupiny, objekt = chránič s jističem (RCBO). */
  rcd: z.union([
    z.null(),
    z.string(),
    z.strictObject({
      integrated: z.literal(true),
      residualMa: z.number().positive(),
      type: rcdType,
    }),
  ]),
  cable: cable.nullable(),
  note: z.string().optional(),
});

export const panelExpected = z.strictObject({
  ...base,
  source,
  panel: z.strictObject({
    designation: z.string().min(1),
    fedFrom: z
      .strictObject({
        panel: z.string(),
        output: z.string().nullable(),
        cable: z.string().nullable(),
      })
      .nullable(),
    network: z.string().nullable(),
    enclosure: z.strictObject({
      manufacturer: z.string(),
      type: z.string(),
      mounting: z.enum(['flush', 'surface']).nullable(),
      modulesMin: z.number().int().positive(),
      modulesExtra: z.number().int().nonnegative().nullable(),
      dimensionsMm: z.tuple([z.number(), z.number(), z.number()]).nullable(),
      ip: z.string().nullable(),
      maxCurrentA: z.number().positive().nullable(),
      reserveNotes: z.array(z.string()),
    }),
    mainSwitch: z.strictObject({
      designation: z.string(),
      poles: z.number().int().positive(),
      ratedA: z.number().positive(),
    }),
    spd: z.strictObject({ type: z.string() }).nullable(),
  }),
  rcds: z.strictObject({
    match,
    items: z.array(
      z.strictObject({
        designation: z.string(),
        ratedA: z.number().positive(),
        poles: z.number().int().positive(),
        residualMa: z.number().positive(),
        type: rcdType,
        outputs: z.array(z.string()),
      }),
    ),
  }),
  outputs: z.strictObject({ match, items: z.array(output) }),
});

export const linksExpected = z.strictObject({
  ...base,
  source,
  labels: z.strictObject({
    total: z.number().int().nonnegative(),
    byPanel: z.record(z.string(), z.number().int().nonnegative()),
  }),
  unmatched: z.strictObject({
    match,
    items: z.array(z.strictObject({ panel: z.string(), designation: z.string() })),
  }),
});

const issue = z.strictObject({
  ruleId: z.string().regex(/^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)+$/),
  severity: z.enum(['error', 'warning', 'info']).optional(),
  subject: z.record(z.string(), z.unknown()),
  relatedTo: z.array(z.record(z.string(), z.unknown())).optional(),
});

export const issuesExpected = z.strictObject({
  ...base,
  profile: z.string(),
  match,
  items: z.array(issue),
  mustNotContain: z.array(issue.partial({ subject: true })).optional(),
});

/** Přípona souboru → schéma. */
export const schemasBySuffix = {
  'floorplan.expected.json': floorplanExpected,
  'panel.expected.json': panelExpected,
  'links.expected.json': linksExpected,
  'issues.expected.json': issuesExpected,
} as const;
