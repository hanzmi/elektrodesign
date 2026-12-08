import {
  ACTUATOR_CHANNEL_TYPES,
  CONTROL_FUNCTIONS,
  IMPORT_STYLE_CLASSES,
  PANEL_DEVICE_KINDS,
  type Project,
  REVIEW_STATES,
  isId,
} from '@ed/core';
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

const side = z.enum(['left', 'right']);
const anchorPlacement = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('free'),
    x: z.number(),
    y: z.number(),
    rotationDeg: z.number(),
  }),
  z.strictObject({ kind: z.literal('wall'), wallId: id, offsetMm: z.number(), side }),
  z.strictObject({ kind: z.literal('opening'), openingId: id, alongMm: z.number(), side }),
]);

export const deviceSchema = z.strictObject({
  ...entity,
  ...provenance,
  floorId: id,
  catalogCode: z.string().min(1),
  placement: z.union([
    anchorPlacement,
    z.strictObject({ kind: z.literal('assembly'), assemblyId: id }),
  ]),
  mounting: z.enum(['wall', 'ceiling', 'floor']),
  heightMm: z.number().nullable(),
  label: z.string(),
});

export const assemblySchema = z.strictObject({
  ...entity,
  floorId: id,
  placement: anchorPlacement,
  orientation: z.enum(['horizontal', 'vertical']),
  members: z.array(id).min(1),
  heightMm: z.number().nullable(),
  pitchMm: z.number().positive(),
  boxType: z.string().nullable(),
});

export const panelSchema = z.strictObject({
  ...entity,
  deviceId: id,
  label: z.string(),
  fedFrom: id.nullable(),
});

const positive = z.number().positive().nullable();

export const panelDeviceSchema = z.strictObject({
  ...entity,
  panelId: id,
  label: z.string(),
  kind: z.enum(PANEL_DEVICE_KINDS),
  characteristic: z.string().nullable(),
  ratedCurrentA: positive,
  poles: z.number().int().positive().nullable(),
  residualMa: positive,
  rcdType: z.string().nullable(),
  rcdId: id.nullable(),
  channelType: z.enum(ACTUATOR_CHANNEL_TYPES).nullable(),
  channels: z.number().int().positive().nullable(),
  supplyId: id.nullable(),
});

const channel = z.number().int().positive();

export const connectionSchema = z.strictObject({
  ...entity,
  deviceId: id,
  to: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('panelDevice'), panelDeviceId: id, channel }),
    z.strictObject({ kind: z.literal('device'), deviceId: id }),
  ]),
});

export const controlLinkSchema = z.strictObject({
  ...entity,
  controllerId: id,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('device'), deviceId: id }),
    z.strictObject({ kind: z.literal('channel'), panelDeviceId: id, channel }),
  ]),
  function: z.enum(CONTROL_FUNCTIONS),
  groupAddress: z.string().nullable(),
});

/** Kopie katalogové položky: jádro zná jen kód, strukturu ověřuje @ed/catalog. */
const catalogItemSnapshotSchema = z.looseObject({ code: z.string().min(1) });

export const placementDefaultsSchema = z.strictObject({
  heightsMm: z.record(z.string(), z.number().nullable()),
  boxType: z.string().nullable(),
  drywallBoxType: z.string().nullable(),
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
    devices: z.record(z.string(), deviceSchema),
    assemblies: z.record(z.string(), assemblySchema),
    panels: z.record(z.string(), panelSchema),
    panelDevices: z.record(z.string(), panelDeviceSchema),
    connections: z.record(z.string(), connectionSchema),
    controlLinks: z.record(z.string(), controlLinkSchema),
    catalogItems: z.array(catalogItemSnapshotSchema),
    placementDefaults: placementDefaultsSchema,
  })
  .superRefine((p, ctx) => {
    const keys = Object.keys(p.floors);
    const ref = (ok: boolean, path: (string | number)[], message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path, message });
    };
    for (const coll of [
      'floors',
      'wallNodes',
      'walls',
      'openings',
      'rooms',
      'devices',
      'assemblies',
      'panels',
      'panelDevices',
      'connections',
      'controlLinks',
    ] as const) {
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
    const placementRef = (
      pl: z.infer<typeof anchorPlacement> | { kind: 'assembly'; assemblyId: string },
      path: (string | number)[],
    ) => {
      if (pl.kind === 'wall')
        ref(pl.wallId in p.walls, path, 'Prvek odkazuje na neexistující stěnu.');
      if (pl.kind === 'opening')
        ref(pl.openingId in p.openings, path, 'Prvek odkazuje na neexistující otvor.');
      if (pl.kind === 'assembly')
        ref(
          (p.assemblies[pl.assemblyId]?.members as string[] | undefined)?.includes(
            path[1] as string,
          ) ?? false,
          path,
          'Prvek odkazuje na rámeček, který ho neobsahuje.',
        );
    };
    for (const d of Object.values(p.devices)) {
      ref(
        d.floorId in p.floors,
        ['devices', d.id, 'floorId'],
        'Prvek odkazuje na neexistující podlaží.',
      );
      placementRef(d.placement, ['devices', d.id, 'placement']);
    }
    for (const a of Object.values(p.assemblies)) {
      ref(
        a.floorId in p.floors,
        ['assemblies', a.id, 'floorId'],
        'Rámeček odkazuje na neexistující podlaží.',
      );
      placementRef(a.placement, ['assemblies', a.id, 'placement']);
      for (const m of a.members) {
        const d = p.devices[m];
        ref(
          d?.placement.kind === 'assembly' && d.placement.assemblyId === a.id,
          ['assemblies', a.id, 'members'],
          'Člen rámečku neodkazuje zpět na rámeček.',
        );
      }
    }
    for (const pn of Object.values(p.panels)) {
      ref(pn.deviceId in p.devices, ['panels', pn.id, 'deviceId'], 'Rozvaděč nemá prvek.');
      ref(
        pn.fedFrom === null || pn.fedFrom in p.panels,
        ['panels', pn.id, 'fedFrom'],
        'Rozvaděč je napájen z neexistujícího rozvaděče.',
      );
    }
    for (const pd of Object.values(p.panelDevices)) {
      ref(pd.panelId in p.panels, ['panelDevices', pd.id, 'panelId'], 'Přístroj nemá rozvaděč.');
      for (const k of ['rcdId', 'supplyId'] as const) {
        const r = pd[k];
        ref(
          r === null || r in p.panelDevices,
          ['panelDevices', pd.id, k],
          'Přístroj odkazuje na neexistující přístroj.',
        );
      }
    }
    const channelOk = (pdId: string, ch: number) => {
      const pd = p.panelDevices[pdId];
      if (!pd) return false;
      if (pd.kind === 'knxActuator') return pd.channels === null || ch <= pd.channels;
      return pd.kind !== 'rcd' && ch === 1;
    };
    const connected = new Set<string>();
    for (const c of Object.values(p.connections)) {
      const path = ['connections', c.id];
      ref(c.deviceId in p.devices, path, 'Připojení odkazuje na neexistující prvek.');
      ref(!connected.has(c.deviceId), path, 'Prvek má víc než jedno připojení.');
      connected.add(c.deviceId);
      if (c.to.kind === 'device')
        ref(
          c.to.deviceId in p.devices && c.to.deviceId !== c.deviceId,
          [...path, 'to'],
          'Připojení vede na neexistující prvek.',
        );
      else
        ref(
          channelOk(c.to.panelDeviceId, c.to.channel),
          [...path, 'to'],
          'Připojení vede na neexistující vývod nebo kanál.',
        );
    }
    for (const l of Object.values(p.controlLinks)) {
      const path = ['controlLinks', l.id];
      ref(l.controllerId in p.devices, path, 'Vazba nemá ovladač.');
      ref(
        l.target.kind === 'device'
          ? l.target.deviceId in p.devices
          : channelOk(l.target.panelDeviceId, l.target.channel),
        [...path, 'target'],
        'Vazba ovládá neexistující prvek nebo kanál.',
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
