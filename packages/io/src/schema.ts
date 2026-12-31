import {
  PROCUREMENT_STEPS,
  costStatuses,
  expandedBounds,
  EQUIPMENT_TYPES,
  ZONE_TARGETS,
  ACTUATOR_CHANNEL_TYPES,
  CABLE_KINDS,
  LV_SEPARATIONS,
  PIPE_MEDIA,
  UNIT_KINDS,
  RACK_DEVICE_KINDS,
  RACK_LINK_MEDIA,
  ROUTE_DISCIPLINES,
  KEY_ACTIONS,
  CONTROL_FUNCTIONS,
  ENCLOSURE_MOUNTINGS,
  GROUP_ADDRESS_SCHEMES,
  GA_AREAS,
  GA_ROLES,
  KNX_BUS_KINDS,
  gaRoleOf,
  knxSchemeIssue,
  CENTRAL_ROLES,
  SCENE_ROLES,
  knxFunctionIssue,
  photometryIssue,
  knxFunctionRole,
  foundationSchema,
  roofSchema,
  stairSchema,
  roomFinishSchema,
  IMPORT_STYLE_CLASSES,
  INSTALL_MODES,
  SOCKET_LOAD_TYPES,
  LINE_PHASES,
  PANEL_DEVICE_KINDS,
  PHASES,
  type KnxFunction,
  type Project,
  REVIEW_STATES,
  ROUTE_LAYINGS,
  AUTO_ROUTE_MODES,
  SOCKET_TOPOLOGIES,
  SIZING_GROUPS,
  cableSizingPatch,
  deviceProtectionSchema,
  protectionDefaultsSchema,
  protectionSettingsSchema,
  demandFactorSchema,
  loadSettingsSchema,
  isId,
  ALARM_CONNECTIONS,
  ALARM_TAMPERS,
  ALARM_ZONE_TYPES,
  diaryEntrySchema,
  inspectionSchema,
  siteCostsSchema,
  tenderSchema,
  contactSchema,
  contractSchema,
  defectSchema,
  stageSchema,
  siteSchema,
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

const conduitLayer = z
  .strictObject({ thicknessMm: z.number().nonnegative(), depthMm: z.number().nonnegative() })
  .refine((l) => l.depthMm <= l.thicknessMm);
export const floorSchema = z.strictObject({
  conduitLayers: z.strictObject({ floor: conduitLayer, ceiling: conduitLayer }).optional(),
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
  masonry: z
    .strictObject({
      name: z.string().max(80),
      length: z.number().positive(),
      height: z.number().positive(),
      depth: z.number().positive(),
      bed: z.number().nonnegative(),
      baseJoint: z.number().nonnegative().optional(),
      joint: z.number().nonnegative(),
      ringRow: z.number().int().positive().optional(),
      lintelSizes: z
        .record(
          z.string(),
          z.strictObject({ length: z.number().positive(), height: z.number().positive() }),
        )
        .optional(),
      lintelHeight: z.number().positive().optional(),
      bearing: z.number().positive().optional(),
      minBond: z.number().nonnegative().optional(),
      balanceEnds: z.boolean().optional(),
      shift: z.number().nonnegative(),
      leftJoin: z.enum(['butt', 'bond']).optional(),
      rightJoin: z.enum(['butt', 'bond']).optional(),
      left: z.number(),
      right: z.number(),
      base: z.number().nonnegative(),
      top: z.number().nonnegative(),
      reverse: z.boolean(),
    })
    .optional(),
  horizontalDepthMm: z
    .strictObject({
      left: z.number().positive().optional(),
      right: z.number().positive().optional(),
    })
    .optional(),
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
  floorRoomId: id.nullable().optional(),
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
  doorSize: z
    .strictObject({ widthMm: z.number().positive(), heightMm: z.number().positive() })
    .nullable()
    .optional(),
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

const pos = z.number().positive().optional();
const masonrySpecSchema = z.strictObject({
  shareCuts: z.boolean().optional(),
  profiled: z.boolean().optional(),
  kerfMm: z.number().nonnegative().optional(),
  reservePct: z.number().nonnegative().optional(),
  ringFaces: z.union([z.literal(1), z.literal(2)]).optional(),
  palletPcs: pos,
  glueKgPerM3: pos,
  glueBagKg: pos,
  mortarKgPerM3: pos,
  mortarBagKg: pos,
  ringBlockMm: pos,
  ringBlockDepthMm: pos,
  ringInsulationMm: pos,
  uProfileMm: pos,
  uCoreCm2: pos,
  cornerBars: z.number().int().min(0).max(1000).optional(),
  cornerLengthMm: z.number().positive().max(100000).optional(),
  cornerDiameterMm: z.number().positive().max(100000).optional(),
  ringBars: pos,
  ringBarMm: pos,
  barStockM: pos,
  barLapMm: pos,
  stirrupStepMm: pos,
  stirrupLengthMm: pos,
  stirrupMm: pos,
  tieRows: pos,
  tieScrews: pos,
  insulationAnchorsPerM2: pos,
});
const lightPct = z.number().min(0).max(100).optional();
export const passageSchema = z.strictObject({
  ...entity,
  name: z.string(),
  floorId: id,
  x: z.number(),
  y: z.number(),
  zMm: z.number().nullable(),
  shape: z.enum(['round', 'rect']),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  approval: z.strictObject({ by: z.string().min(1), on: z.iso.date() }).nullable(),
});

// stejný tvar kontroluje i příkaz project.setServices
const pipeSizingSchema = z.strictObject({
  maxMs: z.number().positive().max(100).optional(),
  roughnessMm: z.number().nonnegative().max(10).optional(),
  localFactor: z.number().min(1).max(20).optional(),
  supply: z.number().nonnegative().optional(),
  outlet: z.number().nonnegative().optional(),
  device: z.number().nonnegative().optional(),
  sizes: z
    .array(z.strictObject({ outerMm: z.number().positive(), boreMm: z.number().positive() }))
    .max(50)
    .optional(),
  source: z.string().optional(),
});
export const serviceSettingsSchema = z.strictObject({
  minSlopePct: z.number().positive().max(100).optional(),
  waterDemand: z.enum(['sum', 'root']).optional(),
  sizing: z.partialRecord(z.enum(SIZING_GROUPS), pipeSizingSchema).optional(),
});

export const heatSettingsSchema = z.strictObject({
  outdoorC: z.number().min(-60).max(40).optional(),
  bridgeU: z.number().min(0).max(2).optional(),
  recoveryPct: z.number().min(0).max(100).optional(),
  surfaces: z
    .record(
      z.string().regex(/^(wall|opening|floor|ceiling):/),
      z.strictObject({
        u: z.number().positive().max(20),
        otherC: z.number().min(-60).max(60).optional(),
        source: z.string(),
      }),
    )
    .optional(),
  materials: z
    .record(
      z.string().trim().min(1).max(200),
      z.strictObject({ lambda: z.number().positive().max(500), source: z.string() }),
    )
    .optional(),
  assemblies: z
    .record(
      z.string().regex(/^(wall|floor|ceiling):/),
      z.strictObject({
        layers: z
          .array(
            z.strictObject({
              material: z.string().max(200),
              thicknessMm: z.number().positive().max(5000),
              r: z.number().positive().max(20).optional(),
              bridge: z
                .strictObject({
                  material: z.string().max(200),
                  pct: z.number().positive().lt(100).nullable(),
                })
                .optional(),
            }),
          )
          .max(20),
        outer: z.enum(['air', 'ground', 'room']).optional(),
        otherC: z.number().min(-60).max(60).optional(),
      }),
    )
    .optional(),
  floor: z
    .strictObject({
      supplyC: z.number().positive().max(90).optional(),
      returnC: z.number().positive().max(90).optional(),
      outerMm: z.number().positive().optional(),
      boreMm: z.number().positive().optional(),
      maxLoopM: z.number().positive().optional(),
      output: z
        .array(z.strictObject({ spacingMm: z.number().positive(), wPerM2: z.number().positive() }))
        .optional(),
      source: z.string().optional(),
    })
    .optional(),
  radiators: z
    .strictObject({
      supplyC: z.number().positive().max(110).optional(),
      returnC: z.number().positive().max(110).optional(),
      ratedSupplyC: z.number().positive().max(110).optional(),
      ratedReturnC: z.number().positive().max(110).optional(),
      ratedRoomC: z.number().min(0).max(40).optional(),
      types: z
        .array(
          z.strictObject({
            name: z.string().trim().min(1).max(100),
            watts: z.number().positive().max(100_000),
            exponent: z.number().min(1).max(2),
          }),
        )
        .max(200)
        .optional(),
      source: z.string().optional(),
    })
    .optional(),
  source: z
    .strictObject({
      points: z
        .array(z.strictObject({ outdoorC: z.number().min(-60).max(40), kw: z.number().positive() }))
        .max(50)
        .optional(),
      backupKw: z.number().nonnegative().optional(),
      seasonFactor: z.number().positive().max(20).optional(),
      seasonDays: z.number().positive().max(366).optional(),
      seasonMeanC: z.number().min(-60).max(40).optional(),
      correction: z.number().positive().max(2).optional(),
      waterLitres: z.number().nonnegative().optional(),
      hotC: z.number().positive().max(100).optional(),
      coldC: z.number().min(0).max(60).optional(),
      tankL: z.number().positive().optional(),
      bufferL: z.number().positive().optional(),
      bufferK: z.number().positive().max(80).optional(),
      source: z.string().optional(),
    })
    .optional(),
});
export const roomHeatSchema = z.strictObject({
  tempC: z.number().min(-30).max(60).optional(),
  airM3h: z.number().nonnegative().optional(),
  floor: z
    .strictObject({
      manifoldId: id,
      spacingMm: z.number().positive(),
      areaM2: z.number().positive().optional(),
      leadM: z.number().nonnegative().optional(),
    })
    .optional(),
});

const energyHour = z.number().min(0).max(24);
const energyKw = z.number().nonnegative().max(1000);
const energyKey = z.string().min(1);
const energyControlled = {
  id: energyKey,
  name: z.string(),
  backup: z.boolean(),
  kwh: z.number().nonnegative().max(1000),
  minKw: energyKw,
  maxKw: energyKw.positive(),
  from: energyHour,
  to: energyHour,
  control: z.enum(['direct', 'surplus']),
};
const sourceText = z.string().trim().min(1).max(500);
export const earthingSettingsSchema = z.strictObject({
  lps: z.boolean().optional(),
  lpsSource: sourceText.optional(),
  minDowns: z.int().positive().max(1000).optional(),
  maxSpacingM: z.number().positive().max(1000).optional(),
  maxOhm: z.number().positive().max(100_000).optional(),
  limitsSource: sourceText.optional(),
  measuredOhm: z.number().nonnegative().max(100_000).optional(),
  measuredBy: sourceText.optional(),
});
export const energySettingsSchema = z.strictObject({
  latitude: z.number().min(-66).max(66).optional(),
  source: z.string().optional(),
  pv: z
    .array(
      z.strictObject({
        id: energyKey,
        name: z.string(),
        kwp: z.number().positive().max(1000),
        tiltDeg: z.number().min(0).max(90),
        azimuthDeg: z.number().min(-180).max(180),
        lossPct: z.number().min(0).max(100),
      }),
    )
    .optional(),
  inverter: z.strictObject({ acKw: energyKw.positive(), backupKw: energyKw.optional() }).optional(),
  battery: z
    .strictObject({
      usableKwh: z.number().positive().max(10000),
      chargeKw: energyKw,
      dischargeKw: energyKw,
      roundTripPct: z.number().positive().max(100),
      reservePct: z.number().min(0).max(100),
    })
    .optional(),
  importKw: energyKw.positive().optional(),
  exportKw: energyKw.optional(),
  loads: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('profile'),
          id: energyKey,
          name: z.string(),
          backup: z.boolean(),
          hourlyKw: z.array(energyKw).length(24),
        }),
        z.strictObject({ kind: z.literal('appliance'), ...energyControlled }),
        z.strictObject({ kind: z.literal('ev'), ...energyControlled }),
      ]),
    )
    .optional(),
  days: z
    .array(
      z.strictObject({
        id: energyKey,
        name: z.string(),
        month: z.int().min(1).max(12),
        day: z.int().min(1).max(31),
        skyPct: z.number().min(0).max(100),
        pvKw: z.array(energyKw).length(24).optional(),
        startSocPct: z.number().min(0).max(100).optional(),
        outage: z.strictObject({ from: energyHour, to: energyHour }).optional(),
      }),
    )
    .max(12)
    .optional(),
});

export const roomSchema = z.strictObject({
  finish: roomFinishSchema.optional(),
  heat: roomHeatSchema.optional(),
  lighting: z
    .strictObject({
      ceilingPct: lightPct,
      wallsPct: lightPct,
      floorPct: lightPct,
      furniturePct: lightPct,
      glassPct: lightPct,
      groundPct: lightPct,
    })
    .optional(),
  lightScenes: z
    .array(
      z.strictObject({
        id,
        name: z.string().trim().min(1).max(80),
        hoursPerYear: z.number().min(0).max(8784).nullable(),
        levels: z.record(
          z.string(),
          z.strictObject({
            levelPct: z.number().min(0).max(100),
            warmPct: lightPct,
            coolPct: lightPct,
          }),
        ),
      }),
    )
    .max(50)
    .refine((v) => new Set(v.map((s) => s.id)).size === v.length, 'Scéna se opakuje.')
    .optional(),
  floorBuildUpMm: z.number().nonnegative().nullable().optional(),
  ceilingBuildUpMm: z.number().nonnegative().nullable().optional(),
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
  wireDepthMm: z.number().positive().nullable().optional(),
  frameDepthMm: z.number().positive().nullable().optional(),
  cableEntry: z.enum(['floorConduit', 'ceilingConduit']).nullable().optional(),
  lightGroupId: id.nullable().optional(),
  light: z
    .strictObject({
      watts: z.number().positive(),
      lumens: z.number().positive(),
      beamDeg: z.number().min(5).max(180),
      warmShare: z.number().min(0).max(1).optional(),
      photometryId: id.optional(),
      up: z.boolean().optional(),
      diffuserPct: z.number().min(1).max(100).optional(),
    })
    .optional(),
  led: z
    .strictObject({
      wattsPerM: z.number().positive().nullable(),
      lengthM: z.number().positive().nullable(),
      colorWattsPerM: z.array(z.number().positive().nullable()).optional(),
      feed: z.literal('both').optional(),
      profile: z.strictObject({ stickM: z.number().positive(), diffuser: z.boolean() }).optional(),
      connectors: z.literal(true).optional(),
    })
    .nullable()
    .optional(),
  supplyW: z.number().positive().nullable().optional(),
  socketLoad: z.enum(SOCKET_LOAD_TYPES).nullable().optional(),
  heightMm: z.number().nullable(),
  label: z.string(),
  installMode: z.enum(INSTALL_MODES).nullable(),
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

const count = z.number().int().positive().nullable();

export const panelSchema = z.strictObject({
  ...entity,
  deviceId: id,
  label: z.string(),
  fedFrom: id.nullable(),
  feedDeviceId: id.nullable(),
  floorIds: z.array(id).nullable(),
  demandFactor: demandFactorSchema.optional(),
  accessories: z.record(z.string().min(1), z.int().positive()).optional(),
  enclosure: z.strictObject({
    rows: count,
    modulesPerRow: count,
    mounting: z.enum(ENCLOSURE_MOUNTINGS).nullable(),
    reservePct: z.number().min(0).max(100).nullable(),
    manufacturer: z.string().nullable(),
    type: z.string().nullable(),
    dimensionsMm: z
      .tuple([z.number().positive(), z.number().positive(), z.number().positive()])
      .nullable(),
    ip: z.string().nullable(),
    maxCurrentA: z.number().positive().nullable(),
    maxLossW: z.number().positive().nullable().optional(),
    maxRiseK: z.number().positive().nullable().optional(),
    modulesExtra: count,
    reserveNotes: z.array(z.string()),
  }),
});

const positive = z.number().positive().nullable();

export const panelDeviceSchema = z.strictObject({
  modelCode: z.string().min(1).optional(),
  ...entity,
  ...provenance,
  panelId: id,
  label: z.string(),
  kind: z.enum(PANEL_DEVICE_KINDS),
  characteristic: z.string().nullable(),
  ratedCurrentA: positive,
  poles: z.number().int().positive().nullable(),
  phases: z.array(z.enum(LINE_PHASES)).min(1).max(3).nullable(),
  residualMa: positive,
  rcdType: z.string().nullable(),
  rcdId: id.nullable(),
  channelType: z.enum(ACTUATOR_CHANNEL_TYPES).nullable(),
  channels: z.number().int().positive().nullable(),
  supplyId: id.nullable(),
  channelSupplies: z.array(id.nullable()).optional(),
  busCurrentMa: positive,
  dcVoltageV: positive.optional(),
  dcPowerW: positive.optional(),
  parallel: z.boolean().optional(),
  channelMaxA: positive.optional(),
  inputMaxA: positive.optional(),
  fuseA: positive.optional(),
  fuseSlot: z
    .strictObject({
      row: z.number().int().min(0),
      index: z.number().multipleOf(0.5).min(0),
      manual: z.boolean(),
    })
    .nullable()
    .optional(),
  modules: z.number().positive().nullable(),
  slot: z
    .strictObject({
      row: z.number().int().min(0),
      index: z.number().int().min(0),
      manual: z.boolean(),
    })
    .nullable(),
  description: z.string().nullable(),
  breakingKa: positive,
  feederCable: z.string().nullable(),
  note: z.string().nullable(),
  protection: deviceProtectionSchema.optional(),
});

export const circuitLabelSchema = z.strictObject({
  ...entity,
  ...provenance,
  floorId: id,
  text: z.string(),
  panelLabel: z.string().min(1),
  deviceLabel: z.string().min(1),
  order: z.number().int().positive().nullable(),
  x: z.number().nullable(),
  y: z.number().nullable(),
});

const channel = z.number().int().positive();

export const connectionSchema = z.strictObject({
  ...entity,
  deviceId: id,
  to: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('panelDevice'),
      panelDeviceId: id,
      channel,
      more: z.array(channel).optional(),
    }),
    z.strictObject({ kind: z.literal('device'), deviceId: id }),
  ]),
  traveller: z.literal(true).optional(),
});

const controlTarget = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('device'), deviceId: id }),
  z.strictObject({ kind: z.literal('channel'), panelDeviceId: id, channel }),
  z.strictObject({ kind: z.literal('function'), functionId: id }),
]);

const knxScope = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('project') }),
  z.strictObject({ kind: z.literal('floor'), floorId: id }),
  z.strictObject({ kind: z.literal('room'), roomId: id }),
]);
const sunOffset = z.int().min(-720).max(720);
const photometrySchema = z.strictObject({
  ...entity,
  name: z.string().min(1),
  manufacturer: z.string(),
  format: z.enum(['ies', 'ldt']),
  fileName: z.string(),
  lumens: z.number().positive(),
  watts: z.number().positive().nullable(),
  cAngles: z.array(z.number().min(0).lt(360)).min(1),
  gammaAngles: z.array(z.number().min(0).max(180)).min(2),
  candelas: z.array(z.array(z.number().nonnegative())).min(1),
  luminous: z
    .strictObject({ lengthMm: z.number().positive(), widthMm: z.number().positive() })
    .nullable(),
});
export const knxFunctionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...entity,
    kind: z.literal('central'),
    name: z.string().min(1),
    scope: knxScope,
    role: z.enum(CENTRAL_ROLES),
    except: z.array(id),
  }),
  z.strictObject({
    ...entity,
    kind: z.literal('scenes'),
    name: z.string().min(1),
    scope: knxScope,
    scenes: z.array(
      z.strictObject({
        number: z.int().min(1).max(64),
        name: z.string().min(1),
        states: z.array(
          z.strictObject({
            deviceId: id,
            role: z.enum(SCENE_ROLES),
            value: z.union([z.number(), z.string()]),
          }),
        ),
      }),
    ),
  }),
  z.strictObject({
    ...entity,
    kind: z.literal('offDelay'),
    deviceId: id,
    seconds: z.int().min(1).max(86400),
  }),
  z.strictObject({
    ...entity,
    kind: z.literal('schedule'),
    name: z.string().min(1),
    days: z.array(z.int().min(1).max(7)).min(1),
    at: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('time'), minutes: z.int().min(0).max(1439) }),
      z.strictObject({ kind: z.literal('sunrise'), offsetMin: sunOffset }),
      z.strictObject({ kind: z.literal('sunset'), offsetMin: sunOffset }),
    ]),
    functionId: id,
    value: z.number(),
  }),
]);

export const controlLinkSchema = z.strictObject({
  binding: z
    .strictObject({
      key: z.number().int().min(1).max(8),
      long: z.boolean(),
      action: z.enum(KEY_ACTIONS),
      scene: z.number().int().min(1).max(64).optional(),
    })
    .optional(),
  ...entity,
  controllerId: id,
  target: controlTarget,
  function: z.enum(CONTROL_FUNCTIONS),
  output: z.union([z.literal(1), z.literal(2)]).optional(),
});

export const circuitSchema = z.strictObject({
  ...entity,
  panelDeviceId: id,
  channel,
  phase: z.enum(PHASES).nullable(),
  installedW: z.number().nonnegative().optional(),
  demandFactor: demandFactorSchema.optional(),
});

export const busLineSchema = z.strictObject({
  topology: z.enum(['chain', 'star', 'tree']).optional(),
  ...entity,
  area: z.number().int().min(0).max(15),
  line: z.number().int().min(0).max(15),
  supplyMa: positive,
  panelId: id.nullable(),
  order: z.array(id).nullable(),
});

export const busMemberSchema = z.strictObject({
  ...entity,
  lineId: id,
  member: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('device'), deviceId: id }),
    z.strictObject({ kind: z.literal('panelDevice'), panelDeviceId: id }),
  ]),
  index: z.number().int().min(0).max(255),
});

const dpt = z.string().regex(/^\d{1,3}\.\d{3}$/, 'Datový typ ve tvaru 1.001');
const mainGroup = z.strictObject({
  main: z.number().int().min(0).max(31),
  name: z.string().trim().min(1),
});
/** Schéma skupinových adres: hlavní skupiny se nesmí krýt, role v oblasti také ne. */
export const knxSchemeSchema = z.strictObject({
  central: mainGroup,
  areas: z.record(z.enum(GA_AREAS), mainGroup),
  roles: z.record(
    z.enum(GA_ROLES),
    z.strictObject({
      middle: z.number().int().min(0).max(7),
      dpt,
      name: z.string().trim().min(1),
    }),
  ),
});

export const groupAddressSchema = z.strictObject({
  ...entity,
  target: controlTarget,
  function: z.enum(CONTROL_FUNCTIONS),
  address: z.string().regex(/^\d{1,2}\/\d\/\d{1,3}$/, 'Skupinová adresa ve tvaru H/S/P'),
  name: z.string(),
  role: z.enum(GA_ROLES).optional(),
  dpt: dpt.nullable().optional(),
  verify: z.literal(true).optional(),
});

export const routeNodeSchema = z.strictObject({
  ...entity,
  floorId: id,
  x: z.number(),
  y: z.number(),
  zMm: z.number(),
});

export const routeSchema = z.strictObject({
  ...entity,
  label: z.string().trim().min(1),
  discipline: z.enum(ROUTE_DISCIPLINES),
  lvSeparation: z.enum(LV_SEPARATIONS).nullable(),
  diameterMm: z.number().positive().optional(),
  boreMm: z.number().positive().optional(),
  medium: z.enum(PIPE_MEDIA).optional(),
  material: z.string().trim().min(1).optional(),
});
export const serviceUnitSchema = z.strictObject({
  ...entity,
  floorId: id,
  x: z.number(),
  y: z.number(),
  kind: z.enum(UNIT_KINDS),
  name: z.string(),
  ports: z.array(
    z.strictObject({
      medium: z.enum(PIPE_MEDIA),
      flow: z.number().positive().nullable(),
      zMm: z.number().nullable(),
    }),
  ),
  controlDeviceId: id.optional(),
  radiator: z.string().min(1).max(100).optional(),
});

export const routeEdgeSchema = z.strictObject({
  ...entity,
  routeId: id,
  a: id,
  b: id,
  laying: z.enum(ROUTE_LAYINGS),
  wallId: id.nullable(),
  maxCables: z.number().int().positive().nullable(),
  circuits: z.array(z.string().min(1)).optional(),
});

const pathPoint = z.strictObject({ floorId: id, x: z.number(), y: z.number(), zMm: z.number() });

export const cableSchema = z.strictObject({
  ...entity,
  deviceId: id,
  kind: z.enum(CABLE_KINDS),
  port: z.number().int().nonnegative(),
  cableType: z.string().min(1).nullable(),
  viaRoutes: z.array(id),
  free: z.boolean(),
  entry: z.enum(['floorConduit', 'ceilingConduit']).optional(),
  bends: z.array(point),
  frozen: z
    .strictObject({
      points: z.array(pathPoint),
      edgeIds: z.array(id),
      lengthMm: z.number().nonnegative(),
    })
    .nullable(),
});

export const rackSchema = z.strictObject({
  ...entity,
  deviceId: id,
  label: z.string(),
  heightU: z.number().int().positive(),
  depthMm: z.number().positive().nullable(),
  widthMm: z.number().positive().nullable().optional(),
  maxHeatW: z.number().positive().nullable().optional(),
  floorIds: z.array(id).nullable(),
});

export const rackDeviceSchema = z
  .strictObject({
    ...entity,
    ...provenance,
    rackId: id,
    kind: z.enum(RACK_DEVICE_KINDS),
    label: z.string(),
    positionU: z.number().int().positive(),
    heightU: z.number().int().positive(),
    ports: z.number().int().nonnegative(),
    poe: z.boolean(),
    modelCode: z.string().min(1).optional(),
    poeBudgetW: z.number().nonnegative().nullable(),
    portSettings: z
      .array(
        z.strictObject({
          port: z.int().positive(),
          poe: z.boolean(),
          sfp: z.boolean(),
          speedMbps: z.int().positive().nullable(),
          poeW: z.number().positive().nullable().optional(),
        }),
      )
      .optional(),
    depthMm: z.number().positive().nullable().optional(),
    powerW: z.number().nonnegative().nullable().optional(),
    drives: z
      .strictObject({
        count: z.int().positive().max(100),
        capacityTb: z.number().positive().nullable(),
      })
      .optional(),
  })
  .refine(
    (rd) =>
      !rd.portSettings ||
      (['switch', 'router', 'nvr', 'rps'].includes(rd.kind) &&
        rd.portSettings.every((x) => x.port <= rd.ports && !(x.poe && x.sfp)) &&
        new Set(rd.portSettings.map((x) => x.port)).size === rd.portSettings.length),
    'Neplatné nastavení portů přístroje.',
  );

export const portLinkSchema = z.strictObject({
  ...entity,
  deviceId: id,
  kind: z.enum(['data', 'coax']),
  port: z.number().int().nonnegative(),
  rackDeviceId: id,
  rackPort: z.number().int().nonnegative(),
  switchDeviceId: id.nullable(),
  switchPort: z.number().int().nonnegative().nullable(),
});

const rackLinkEnd = z.strictObject({ rackDeviceId: id, port: z.int().nonnegative() });
export const rackLinkSchema = z.strictObject({
  ...entity,
  a: rackLinkEnd,
  b: rackLinkEnd,
  medium: z.enum(RACK_LINK_MEDIA),
  lengthM: z.number().positive().nullable(),
});

const ipv4 = z.ipv4();
export const vlanSchema = z.strictObject({
  ...entity,
  vid: z.int().min(1).max(4094),
  name: z.string().min(1),
  subnet: z.cidrv4().nullable(),
  gateway: ipv4.nullable(),
  dhcp: z.strictObject({ from: ipv4, to: ipv4 }).nullable(),
});
export const netAddressSchema = z.strictObject({
  ...entity,
  vlanId: id,
  deviceId: id.nullable(),
  rackDeviceId: id.nullable(),
  ip: ipv4.nullable(),
});

const amount = z.number().nonnegative().nullable();
export const alarmUnitSchema = z.strictObject({
  ...entity,
  deviceId: id,
  panelId: id.nullable(),
  label: z.string().min(1),
  inputs: z.int().min(0).max(1000),
  afterDeviceId: id.nullable(),
  standbyMa: amount,
  supplyMa: amount,
  batteryAh: amount,
  backupHours: amount,
});
export const alarmPartitionSchema = z.strictObject({
  ...entity,
  panelId: id,
  number: z.int().min(1).max(9999),
  name: z.string().min(1),
});
export const alarmZoneSchema = z.strictObject({
  ...entity,
  panelId: id,
  number: z.int().min(1).max(9999),
  name: z.string().min(1),
  type: z.enum(ALARM_ZONE_TYPES),
  partitionIds: z.array(id),
  knxAddress: z.string().nullable(),
});
export const alarmLinkSchema = z.strictObject({
  ...entity,
  deviceId: id,
  unitId: id,
  connection: z.enum(ALARM_CONNECTIONS),
  input: z.int().nonnegative().nullable(),
  tamper: z.enum(ALARM_TAMPERS),
  tamperInput: z.int().nonnegative().nullable(),
  afterDeviceId: id.nullable(),
  zoneId: id.nullable(),
  standbyMa: amount.optional(),
  alarmMa: amount.optional(),
});

/** Kopie katalogové položky: jádro zná jen kód, strukturu ověřuje @ed/catalog. */
const catalogItemSnapshotSchema = z.looseObject({ code: z.string().min(1) });

export const placementDefaultsSchema = z.strictObject({
  heightsMm: z.record(z.string(), z.number().nullable()),
  boxType: z.string().nullable(),
  drywallBoxType: z.string().nullable(),
});

/** Krátce se ukládala i rovina vedení (`laying`); určuje ji prvek, při načtení se zahodí. */
const autoRouteSchema = z.preprocess(
  (v) =>
    v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'laying'))
      : v,
  z.strictObject({
    wallOffsetMm: z.number().positive(),
    mode: z.enum(AUTO_ROUTE_MODES),
    bendRadiiMm: z.record(z.string().min(1), z.number().positive()).optional(),
    linkLimitM: z.number().positive().optional(),
    channelLimitM: z.number().positive().optional(),
    patchLengthM: z.number().nonnegative().optional(),
    sharedCorridors: z.boolean(),
    allowDoors: z.boolean(),
    // starší projekty volbu nemají
    allowWalls: z.boolean().default(true),
    topology: z.enum(SOCKET_TOPOLOGIES),
  }),
);

/** Schéma projektu ve verzi SCHEMA_VERSION. Při změně modelu přidej migraci v migrations.ts. */
const percent = (max: number) => z.number().min(0).max(max);
export const offerSchema = z.strictObject({
  ...entity,
  supplier: z.string().trim().min(1).max(150),
  number: z.string().trim().min(1).max(80),
  version: z.int().positive(),
  date: z.iso.date(),
  validUntil: z.iso.date().nullable(),
  items: z
    .array(
      z.strictObject({
        key: z.string().min(1),
        name: z.string().min(1),
        priceCzk: z.number().nonnegative(),
        packQty: z.number().positive().optional(),
      }),
    )
    .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length),
});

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
    equipment: z.record(
      z.string(),
      z.strictObject({
        ...entity,
        floorId: id,
        kind: z.enum(EQUIPMENT_TYPES),
        elevationMm: z.number().positive().optional(),
        turns: z.number().int().min(0).max(3).optional(),
        x: z.number(),
        y: z.number(),
        widthMm: z.number().positive(),
        heightMm: z.number().positive(),
      }),
    ),
    units: z.record(z.string(), serviceUnitSchema),
    heat: heatSettingsSchema.optional(),
    energy: energySettingsSchema.optional(),
    earthing: earthingSettingsSchema.optional(),
    foundation: foundationSchema.optional(),
    roofs: z.array(roofSchema).optional(),
    stairs: z.array(stairSchema).optional(),
    serviceSettings: serviceSettingsSchema.optional(),
    passages: z.record(z.string(), passageSchema),
    protectionZones: z.record(
      z.string(),
      z
        .strictObject({
          ...entity,
          floorId: id,
          link: z.strictObject({ equipmentId: id, gapMm: z.number().nonnegative() }).optional(),
          shape: z.enum(['rect', 'circle', 'polygon']).optional(),
          vertices: z
            .array(z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }))
            .min(3)
            .optional(),
          fromMm: z.number().nonnegative().optional(),
          toMm: z.number().positive().optional(),
          targets: z.array(z.enum(ZONE_TARGETS)).min(1).optional(),
          name: z.string().trim().min(1),
          x: z.number(),
          y: z.number(),
          widthMm: z.number().positive(),
          heightMm: z.number().positive(),
        })
        .refine(
          (v) =>
            (v.shape !== 'polygon' || v.vertices) &&
            (v.shape !== 'circle' || v.widthMm === v.heightMm) &&
            (v.fromMm ?? 0) < (v.toMm ?? Infinity),
        ),
    ),
    circuitLabels: z.record(z.string(), circuitLabelSchema),
    installMode: z.enum(INSTALL_MODES),
    rulesOverrides: z.record(
      z.string(),
      z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
    ),
    groupAddressScheme: z.enum(GROUP_ADDRESS_SCHEMES),
    knxScheme: knxSchemeSchema.optional(),
    circuits: z.record(z.string(), circuitSchema),
    busLines: z.record(z.string(), busLineSchema),
    busMembers: z.record(z.string(), busMemberSchema),
    groupAddresses: z.record(z.string(), groupAddressSchema),
    routes: z.record(z.string(), routeSchema),
    routeNodes: z.record(z.string(), routeNodeSchema),
    routeEdges: z.record(z.string(), routeEdgeSchema),
    cables: z.record(z.string(), cableSchema),
    racks: z.record(z.string(), rackSchema),
    rackDevices: z.record(z.string(), rackDeviceSchema),
    portLinks: z.record(z.string(), portLinkSchema),
    rackLinks: z.record(z.string(), rackLinkSchema),
    vlans: z.record(z.string(), vlanSchema),
    netAddresses: z.record(z.string(), netAddressSchema),
    alarmUnits: z.record(z.string(), alarmUnitSchema),
    alarmPartitions: z.record(z.string(), alarmPartitionSchema),
    alarmZones: z.record(z.string(), alarmZoneSchema),
    alarmLinks: z.record(z.string(), alarmLinkSchema),
    knxFunctions: z.record(z.string(), knxFunctionSchema),
    photometries: z.record(z.string(), photometrySchema),
    site: siteSchema.optional(),
    inspections: z.array(inspectionSchema).optional(),
    siteCosts: siteCostsSchema.optional(),
    siteStages: z.array(stageSchema).optional(),
    tenders: z
      .array(tenderSchema)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    contacts: z
      .array(contactSchema)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    defects: z
      .array(defectSchema)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    contracts: z
      .array(contractSchema)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    diary: z
      .array(diaryEntrySchema)
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    invoices: z
      .array(
        z
          .object({
            id,
            attachment: z
              .object({
                assetId: z.string().regex(/^invoices\/[a-f0-9-]{36}\.pdf$/),
                name: z
                  .string()
                  .max(255)
                  .regex(/^[^/\\\p{Cc}]+\.pdf$/iu),
              })
              .optional(),
            allocations: z
              .array(
                z.object({
                  key: z.string().trim().min(1),
                  name: z.string().trim().min(1),
                  cents: z.int().positive(),
                  roomId: z.string().min(1).optional(),
                }),
              )
              .optional(),
            supplier: z.string().trim().min(1).max(150),
            number: z.string().trim().min(1).max(80),
            date: z.iso.date(),
            amount: z.int().positive(),
            paid: z.int().nonnegative(),
            net: z.int().positive().optional(),
          })
          .refine(
            (i) =>
              i.paid <= i.amount &&
              (i.net ?? 0) <= i.amount &&
              (!i.allocations ||
                (new Set(i.allocations.map((a) => JSON.stringify([a.key, a.roomId]))).size ===
                  i.allocations.length &&
                  i.allocations.reduce((s, a) => s + a.cents, 0) <= i.amount)),
          ),
      )
      .refine((rows) => new Set(rows.map((i) => i.id)).size === rows.length)
      .optional(),
    materialPricesCzk: z.record(z.string(), z.number().nonnegative()).optional(),
    priceInfo: z
      .record(z.string(), z.strictObject({ date: z.iso.date(), source: z.string() }))
      .optional(),
    costSettings: z
      .strictObject({
        mode: z.enum(['selfBuild', 'company']).optional(),
        materialMarkupPct: percent(1000).optional(),
        workMarkupPct: percent(1000).optional(),
        materialVatPct: percent(100).optional(),
        workVatPct: percent(100).optional(),
        reservePct: percent(100).optional(),
        workRateCzk: z.number().nonnegative().optional(),
        wastePct: z.record(z.string(), percent(100)).optional(),
      })
      .optional(),
    costItems: z
      .record(
        z.string(),
        z.strictObject({
          salePriceCzk: z.number().nonnegative().optional(),
          wastePct: percent(100).optional(),
          packQty: z.number().positive().optional(),
          offerId: id.optional(),
          minutes: z.number().nonnegative().optional(),
        }),
      )
      .optional(),
    offers: z.record(z.string(), offerSchema),
    costStatuses: z
      .array(
        z.strictObject({
          id: z.string().min(1),
          name: z.string().min(1).optional(),
          color: z.string().regex(/^#[0-9a-f]{6}$/i),
          step: z.enum(PROCUREMENT_STEPS).optional(),
        }),
      )
      .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
      .optional(),
    procurement: z
      .record(
        z.string(),
        z.record(
          z.string(),
          z.strictObject({
            ordered: z.number().nonnegative(),
            delivered: z.number().nonnegative(),
            installed: z.number().nonnegative(),
            statusId: z.string().min(1).optional(),
          }),
        ),
      )
      .optional(),
    lowVoltage: z.strictObject({
      rackAssignment: z.enum(['single', 'perFloor']),
      dataCableType: z.string().min(1).nullable(),
      coaxCableType: z.string().min(1).nullable(),
    }),
    cableReserves: z.strictObject({
      boxMm: z.number().nonnegative().nullable(),
      ceilingMm: z.number().nonnegative().optional(),
      ethernetMm: z.number().nonnegative().optional(),
      purchasePct: z.number().nonnegative().max(100).optional(),
      panelMm: z.number().nonnegative().nullable(),
      pct: z.number().nonnegative().max(100).nullable().optional(),
    }),
    autoRoute: autoRouteSchema.optional(),
    ledMaxDropPct: z.number().positive().lt(100).nullable().optional(),
    masonrySpecs: z.record(z.string().min(1), masonrySpecSchema).optional(),
    stripSpecs: z
      .record(
        z.string().min(1),
        z.strictObject({
          maxRunM: z.number().positive().optional(),
          rollM: z.number().positive().optional(),
          cutMm: z.number().positive().optional(),
          loopOhmPerM: z.number().positive().optional(),
          forwardV: z.number().positive().optional(),
          reserveMm: z.number().nonnegative().optional(),
          offcutsMm: z.array(z.number().positive()).max(200).optional(),
        }),
      )
      .optional(),
    cableSizing: cableSizingPatch.optional(),
    loads: loadSettingsSchema.optional(),
    protection: protectionSettingsSchema.optional(),
    protectionDefaults: protectionDefaultsSchema.optional(),
    routingWeights: z.record(z.string(), z.number()),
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
      'equipment',
      'protectionZones',
      'circuitLabels',
      'circuits',
      'busLines',
      'busMembers',
      'groupAddresses',
      'routes',
      'routeNodes',
      'routeEdges',
      'cables',
      'racks',
      'rackDevices',
      'portLinks',
      'rackLinks',
      'vlans',
      'netAddresses',
      'alarmUnits',
      'alarmPartitions',
      'alarmZones',
      'alarmLinks',
      'knxFunctions',
      'photometries',
      'offers',
    ] as const) {
      for (const [key, value] of Object.entries(p[coll])) {
        ref(value.id === key, [coll, key], 'Klíč neodpovídá ID entity.');
      }
    }
    for (const [key, item] of Object.entries(p.costItems ?? {}))
      ref(
        !item.offerId || item.offerId in p.offers,
        ['costItems', key, 'offerId'],
        'Nabídka neexistuje.',
      );
    const statuses = new Set(costStatuses(p as Pick<Project, 'costStatuses'>).map((s) => s.id));
    for (const [key, rooms] of Object.entries(p.procurement ?? {}))
      for (const [roomId, v] of Object.entries(rooms))
        ref(
          !v.statusId || statuses.has(v.statusId),
          ['procurement', key, roomId, 'statusId'],
          'Štítek neexistuje.',
        );
    for (const e of Object.values(p.equipment))
      ref(e.floorId in p.floors, ['equipment', e.id, 'floorId'], 'Podlaží neexistuje.');
    for (const zone of Object.values(p.protectionZones)) {
      if (!zone.link) continue;
      const e = p.equipment[zone.link.equipmentId];
      const bounds = e && expandedBounds(e, zone.link.gapMm);
      ref(
        !!e &&
          e.floorId === zone.floorId &&
          zone.shape === 'rect' &&
          !!bounds &&
          bounds.x === zone.x &&
          bounds.y === zone.y &&
          bounds.widthMm === zone.widthMm &&
          bounds.heightMm === zone.heightMm,
        ['protectionZones', zone.id, 'link'],
        'Neplatné propojení s vybavením.',
      );
    }
    for (const r of Object.values(p.rooms))
      if (r.heat?.floor)
        ref(r.heat.floor.manifoldId in p.units, ['rooms', r.id, 'heat'], 'Rozdělovač neexistuje.');
    for (const u of Object.values(p.units)) {
      ref(u.floorId in p.floors, ['units', u.id, 'floorId'], 'Podlaží neexistuje.');
      if (u.controlDeviceId)
        ref(
          u.controlDeviceId in p.devices,
          ['units', u.id, 'controlDeviceId'],
          'Prvek neexistuje.',
        );
    }
    for (const x of Object.values(p.passages))
      ref(x.floorId in p.floors, ['passages', x.id, 'floorId'], 'Podlaží neexistuje.');
    for (const z of Object.values(p.protectionZones))
      ref(z.floorId in p.floors, ['protectionZones', z.id, 'floorId'], 'Podlaží neexistuje.');
    for (const l of Object.values(p.circuitLabels))
      ref(l.floorId in p.floors, ['circuitLabels', l.id, 'floorId'], 'Podlaží neexistuje.');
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
      ref(
        pn.feedDeviceId === null || p.panelDevices[pn.feedDeviceId]?.panelId === pn.fedFrom,
        ['panels', pn.id, 'feedDeviceId'],
        'Přívod rozvaděče není vývodem nadřazeného rozvaděče.',
      );
    }
    for (const r of Object.values(p.racks)) {
      ref(r.deviceId in p.devices, ['racks', r.id, 'deviceId'], 'Rack nemá prvek.');
      ref(
        r.floorIds === null || r.floorIds.every((f) => f in p.floors),
        ['racks', r.id, 'floorIds'],
        'Rack obsluhuje neexistující podlaží.',
      );
    }
    for (const rd of Object.values(p.rackDevices))
      ref(rd.rackId in p.racks, ['rackDevices', rd.id, 'rackId'], 'Přístroj nemá rack.');
    const linkSeen = new Set<string>();
    for (const l of Object.values(p.portLinks)) {
      const path = ['portLinks', l.id];
      ref(l.deviceId in p.devices, path, 'Propojení portu patří neexistujícímu prvku.');
      ref(l.rackDeviceId in p.rackDevices, path, 'Propojení vede na neexistující přístroj racku.');
      ref(
        l.switchDeviceId === null || l.switchDeviceId in p.rackDevices,
        path,
        'Propojení vede na neexistující switch.',
      );
      const key = `${l.deviceId}#${l.kind}#${l.port}`;
      ref(!linkSeen.has(key), path, 'Port prvku je propojený dvakrát.');
      linkSeen.add(key);
    }
    // porty aktivních přístrojů: každý nejvýš jednou, dohromady s patch kabely
    const busy = new Set(
      Object.values(p.portLinks).flatMap((l) =>
        l.switchDeviceId === null ? [] : [`${l.switchDeviceId}#${l.switchPort}`],
      ),
    );
    for (const l of Object.values(p.rackLinks)) {
      const path = ['rackLinks', l.id];
      ref(l.a.rackDeviceId !== l.b.rackDeviceId, path, 'Propojení vede do téhož přístroje.');
      for (const e of [l.a, l.b]) {
        const rd = p.rackDevices[e.rackDeviceId];
        ref(!!rd, path, 'Propojení vede na neexistující přístroj racku.');
        ref(!rd || e.port < rd.ports, path, 'Propojení vede na neexistující port.');
        const key = `${e.rackDeviceId}#${e.port}`;
        ref(!busy.has(key), path, 'Port přístroje je propojený dvakrát.');
        busy.add(key);
      }
    }
    for (const a of Object.values(p.netAddresses)) {
      const path = ['netAddresses', a.id];
      ref(a.vlanId in p.vlans, path, 'Adresa odkazuje na neexistující VLAN.');
      ref(
        a.deviceId
          ? a.rackDeviceId === null && a.deviceId in p.devices
          : !!a.rackDeviceId && a.rackDeviceId in p.rackDevices,
        path,
        'Adresa nepatří právě jednomu prvku.',
      );
    }
    const isPanel = (unitId: string) => p.alarmUnits[unitId]?.panelId === null;
    const wired = new Set<string>();
    for (const u of Object.values(p.alarmUnits)) {
      const path = ['alarmUnits', u.id];
      ref(u.deviceId in p.devices, path, 'Jednotka EZS nemá prvek ve výkresu.');
      ref(u.panelId === null || isPanel(u.panelId), path, 'Expandér nemá ústřednu.');
      ref(!wired.has(u.deviceId), path, 'Prvek je v EZS dvakrát.');
      wired.add(u.deviceId);
    }
    for (const x of Object.values(p.alarmPartitions))
      ref(isPanel(x.panelId), ['alarmPartitions', x.id], 'Podsystém nemá ústřednu.');
    for (const x of Object.values(p.alarmZones)) {
      ref(isPanel(x.panelId), ['alarmZones', x.id], 'Zóna nemá ústřednu.');
      for (const v of x.partitionIds)
        ref(
          p.alarmPartitions[v]?.panelId === x.panelId,
          ['alarmZones', x.id],
          'Zóna odkazuje na podsystém jiné ústředny.',
        );
    }
    const inputsUsed = new Set<string>();
    for (const l of Object.values(p.alarmLinks)) {
      const path = ['alarmLinks', l.id];
      const unit = p.alarmUnits[l.unitId];
      ref(l.deviceId in p.devices, path, 'Zapojení EZS nemá prvek ve výkresu.');
      ref(!!unit, path, 'Zapojení EZS nemá ústřednu ani expandér.');
      ref(!wired.has(l.deviceId), path, 'Prvek je v EZS dvakrát.');
      wired.add(l.deviceId);
      ref(
        l.zoneId === null ||
          (!!unit && p.alarmZones[l.zoneId]?.panelId === (unit.panelId ?? unit.id)),
        path,
        'Zapojení odkazuje na zónu jiné ústředny.',
      );
      for (const i of [l.input, l.tamperInput]) {
        if (i === null) continue;
        const key = l.unitId + '#' + i;
        ref(!unit || i < unit.inputs, path, 'Vstup jednotka EZS nemá.');
        ref(!inputsUsed.has(key), path, 'Vstup EZS je obsazený dvakrát.');
        inputsUsed.add(key);
      }
    }
    // sběrnice: předchůdce leží na téže sběrnici a řetěz nemá smyčku
    const previous = new Map<string, { panel: string; after: string | null }>();
    for (const u of Object.values(p.alarmUnits))
      if (u.panelId) previous.set(u.deviceId, { panel: u.panelId, after: u.afterDeviceId });
    for (const l of Object.values(p.alarmLinks)) {
      const unit = p.alarmUnits[l.unitId];
      if (l.connection === 'bus' && unit)
        previous.set(l.deviceId, { panel: unit.panelId ?? unit.id, after: l.afterDeviceId });
    }
    for (const x of [...Object.values(p.alarmUnits), ...Object.values(p.alarmLinks)]) {
      const seen = new Set<string>([x.deviceId]);
      let ok = x.afterDeviceId === null || previous.has(x.deviceId);
      for (let cur: string | null = x.afterDeviceId; ok && cur; cur = previous.get(cur)!.after) {
        ok = !seen.has(cur) && previous.get(cur)?.panel === previous.get(x.deviceId)?.panel;
        seen.add(cur);
      }
      ref(ok, ['alarm', x.id], 'Sběrnice EZS je přerušená nebo tvoří smyčku.');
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
      for (const [i, g] of (pd.channelSupplies ?? []).entries())
        ref(
          g === null || g in p.panelDevices,
          ['panelDevices', pd.id, 'channelSupplies', i],
          'Přístroj odkazuje na neexistující přístroj.',
        );
    }
    const channelOk = (pdId: string, ch: number) => {
      const pd = p.panelDevices[pdId];
      if (!pd) return false;
      if (pd.kind === 'knxActuator') return pd.channels === null || ch <= pd.channels;
      if (pd.kind === 'knxBinaryInput') return pd.channels !== null && ch <= pd.channels;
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
          [c.to.channel, ...(c.to.more ?? [])].every((ch) =>
            channelOk((c.to as { panelDeviceId: string }).panelDeviceId, ch),
          ),
          [...path, 'to'],
          'Připojení vede na neexistující vývod nebo kanál.',
        );
    }
    const functionRole = (functionId: string) => {
      const f = p.knxFunctions[functionId];
      return f ? knxFunctionRole(f as KnxFunction) : null;
    };
    for (const f of Object.values(p.photometries)) {
      const issue = photometryIssue(f);
      ref(!issue, ['photometries', f.id], issue ?? '');
    }
    for (const d of Object.values(p.devices)) {
      const file = d.light?.photometryId;
      ref(!file || file in p.photometries, ['devices', d.id, 'light'], 'Křivka svítivosti chybí.');
    }
    for (const f of Object.values(p.knxFunctions)) {
      const issue = knxFunctionIssue(p as unknown as Project, f as KnxFunction);
      ref(!issue, ['knxFunctions', f.id], issue ?? '');
    }
    for (const l of Object.values(p.controlLinks)) {
      const path = ['controlLinks', l.id];
      ref(l.controllerId in p.devices, path, 'Vazba nemá ovladač.');
      ref(
        l.target.kind === 'device'
          ? l.target.deviceId in p.devices
          : l.target.kind === 'function'
            ? functionRole(l.target.functionId) !== null
            : channelOk(l.target.panelDeviceId, l.target.channel),
        [...path, 'target'],
        'Vazba ovládá neexistující prvek nebo kanál.',
      );
    }
    for (const pn of Object.values(p.panels))
      ref(
        pn.floorIds === null || pn.floorIds.every((f) => f in p.floors),
        ['panels', pn.id, 'floorIds'],
        'Rozvaděč napájí neexistující podlaží.',
      );
    const terminals = new Set<string>();
    for (const c of Object.values(p.circuits)) {
      const path = ['circuits', c.id];
      ref(channelOk(c.panelDeviceId, c.channel), path, 'Obvod odkazuje na neexistující vývod.');
      const key = `${c.panelDeviceId}#${c.channel}`;
      ref(!terminals.has(key), path, 'Vývod má víc než jeden obvod.');
      terminals.add(key);
    }
    const lineAddr = new Set<string>();
    for (const bl of Object.values(p.busLines)) {
      const path = ['busLines', bl.id];
      ref(
        bl.panelId === null || bl.panelId in p.panels,
        path,
        'Linie odkazuje na neexistující rozvaděč.',
      );
      ref(
        bl.order === null ||
          (bl.order.every((d) => d in p.devices) && new Set(bl.order).size === bl.order.length),
        [...path, 'order'],
        'Pořadí řetězu linie odkazuje na neexistující prvek nebo ho má dvakrát.',
      );
      const key = `${bl.area}.${bl.line}`;
      ref(!lineAddr.has(key), path, `Linie ${key} je v projektu dvakrát.`);
      lineAddr.add(key);
    }
    const members = new Set<string>();
    const physical = new Set<string>();
    for (const m of Object.values(p.busMembers)) {
      const path = ['busMembers', m.id];
      ref(m.lineId in p.busLines, path, 'Účastník odkazuje na neexistující linii.');
      const refKey =
        m.member.kind === 'device' ? `d:${m.member.deviceId}` : `p:${m.member.panelDeviceId}`;
      if (m.member.kind === 'device') {
        const id = m.member.deviceId;
        ref(id in p.devices, path, `Prvek KNX ${id} ve výkresu neexistuje.`);
      } else {
        const id = m.member.panelDeviceId;
        const pd = p.panelDevices[id];
        ref(
          !!pd && KNX_BUS_KINDS.includes(pd.kind),
          path,
          pd
            ? `Přístroj ${pd.label} (${id}) nemůže být účastníkem KNX.`
            : `Přístroj KNX ${id} v rozvaděči neexistuje.`,
        );
      }
      ref(!members.has(refKey), path, 'Účastník je na sběrnici dvakrát.');
      members.add(refKey);
      const addr = `${m.lineId}#${m.index}`;
      ref(!physical.has(addr), path, 'Fyzická adresa je v linii dvakrát.');
      physical.add(addr);
    }
    if (p.knxScheme) {
      const issue = knxSchemeIssue(p.knxScheme);
      ref(!issue, ['knxScheme'], issue ?? '');
    }
    const gaSeen = new Set<string>();
    for (const g of Object.values(p.groupAddresses)) {
      const path = ['groupAddresses', g.id];
      ref(
        g.target.kind === 'device'
          ? g.target.deviceId in p.devices
          : g.target.kind === 'function'
            ? functionRole(g.target.functionId) === gaRoleOf(g)
            : channelOk(g.target.panelDeviceId, g.target.channel),
        [...path, 'target'],
        'Skupinová adresa patří neexistujícímu cíli.',
      );
      const key = `${JSON.stringify(g.target)}#${gaRoleOf(g)}`;
      ref(!gaSeen.has(key), path, 'Cíl a role mají víc skupinových adres.');
      gaSeen.add(key);
    }
    for (const n of Object.values(p.routeNodes))
      ref(
        n.floorId in p.floors,
        ['routeNodes', n.id],
        'Uzel trasy odkazuje na neexistující podlaží.',
      );
    for (const e of Object.values(p.routeEdges)) {
      const path = ['routeEdges', e.id];
      const a = p.routeNodes[e.a];
      const b = p.routeNodes[e.b];
      ref(!!a && !!b && e.a !== e.b, path, 'Hrana trasy potřebuje dva různé existující uzly.');
      ref(e.routeId in p.routes, [...path, 'routeId'], 'Hrana patří neexistující trase.');
      ref(
        e.wallId === null || e.wallId in p.walls,
        [...path, 'wallId'],
        'Hrana trasy odkazuje na neexistující stěnu.',
      );
      if (a && b)
        ref(
          (a.floorId === b.floorId) === (e.laying !== 'riser'),
          path,
          'Stoupačka spojuje dvě podlaží, ostatní hrany jedno.',
        );
    }
    const cableSeen = new Set<string>();
    for (const c of Object.values(p.cables)) {
      const path = ['cables', c.id];
      ref(c.deviceId in p.devices, path, 'Kabel patří neexistujícímu prvku.');
      ref(
        c.viaRoutes.every((r) => r in p.routes),
        [...path, 'viaRoutes'],
        'Zvolená trasa kabelu neexistuje.',
      );
      ref(!c.locked || c.frozen !== null, path, 'Zamčený kabel musí mít uloženou cestu.');
      const key = `${c.deviceId}#${c.kind}#${c.port}`;
      ref(!cableSeen.has(key), path, 'Prvek má dva kabely stejného druhu na stejném portu.');
      cableSeen.add(key);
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
