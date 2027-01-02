import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { FinishSlot, Project } from './model';
import { type Presentation, presentationSchema } from './presentation';
import { viewImageSchema } from './view-image';
import { modelAssetIds, tidyVisual, visualModelSchema } from './models';

/**
 * Vzhled stavby. Materiál je jen obraz povrchu (barva, vzorek, lesk), výrobek je název ve výkazu.
 * Změna materiálu proto nikdy nemění množství ani cenu. Textury leží v přílohách podle obsahu.
 */
const key = z.string().min(1).max(80);
const entityId = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const text = z.string().trim().min(1).max(200);
const unit = z.number().min(0).max(1);
export const TEXTURE_PREFIX = 'textures/';
const assetId = z.string().regex(/^textures\/[0-9a-f]{64}\.(png|jpg|webp)$/, 'Neplatná textura');
const origin = { name: text, source: z.string().max(500), licence: z.string().max(200) };

export const visualMaterialSchema = z.strictObject({
  id: key,
  name: text,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  roughness: unit,
  metalness: unit,
  opacity: z.number().min(0.05).max(1).optional(),
  texture: z
    .strictObject({
      ...origin,
      assetId,
      /** Skutečný rozměr jednoho opakování vzorku. */
      widthMm: z.number().min(1).max(50_000),
      heightMm: z.number().min(1).max(50_000),
      rotationDeg: z.number().min(-360).max(360),
    })
    .optional(),
  /** Normálová mapa se stejným rozměrem a natočením jako vzorek, jinak 1 × 1 m. */
  normal: z.strictObject({ ...origin, assetId }).optional(),
});
export type VisualMaterial = z.infer<typeof visualMaterialSchema>;

export const SURFACE_TYPES = [
  'floor',
  'wall',
  'tile',
  'ceiling',
  'facade',
  'roof',
  'frame',
  'leaf',
  'gate',
  'sill',
  'stair',
  'foundation',
  'ground',
  'paving',
] as const;
export type SurfaceType = (typeof SURFACE_TYPES)[number];
export const ROOM_SURFACES = ['floor', 'wall', 'tile', 'ceiling'] as const;
export type RoomSurface = (typeof ROOM_SURFACES)[number];
const ROOM_SLOT: Record<RoomSurface, FinishSlot> = {
  floor: 'floor',
  wall: 'wallPaint',
  tile: 'tile',
  ceiling: 'ceilingPaint',
};

/** Přednost má líc stěny (nebo jedna střecha), pak místnost a nakonec typ plochy. */
export const surfaceTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('type'), type: z.enum(SURFACE_TYPES) }),
  z.strictObject({
    kind: z.literal('room'),
    roomId: entityId,
    surface: z.enum(ROOM_SURFACES),
  }),
  /** `right` je strana vpravo ve směru stěny na výkresu, stejně jako v pohledu na stěnu. */
  z.strictObject({
    kind: z.literal('face'),
    wallId: entityId,
    side: z.enum(['left', 'right']),
  }),
  z.strictObject({ kind: z.literal('roof'), roofId: entityId }),
]);
export type SurfaceTarget = z.infer<typeof surfaceTargetSchema>;

const surfaceSchema = z.strictObject({
  target: surfaceTargetSchema,
  materialId: key.optional(),
  /** Výrobek jen pro tento líc; místnosti ho mají v povrchu místnosti a střecha ve skladbě. */
  product: z.string().trim().min(1).max(120).optional(),
});
export type VisualSurface = z.infer<typeof surfaceSchema>;

const coord = z.number().min(-1e8).max(1e8);
const instant = z.iso.datetime();
const point3 = z.strictObject({ x: coord, y: coord, z: coord });
export const visualViewSchema = z.strictObject({
  id: key,
  name: text,
  kind: z.enum(['orbit', 'walk']),
  /** Souřadnice projektu v mm, z nad ±0. */
  position: point3,
  target: point3,
  fovDeg: z.number().min(10).max(120),
  /** Podlaží, ke kterému pohled patří; null = celá stavba. */
  floorId: entityId.nullable(),
  exposure: z.number().min(0.05).max(20).optional(),
  image: viewImageSchema.optional(),
});
export type VisualView = z.infer<typeof visualViewSchema>;

/** Dva časy ve stejné expozici. Ukládá se absolutní okamžik, ne místní hodiny. */
export const sunPairSchema = z.strictObject({
  id: key,
  name: text,
  a: instant,
  b: instant,
  exposure: z.number().min(0.05).max(20),
});
export type SunPair = z.infer<typeof sunPairSchema>;

const unique = (rows: { id: string }[]) => new Set(rows.map((r) => r.id)).size === rows.length;
export const surfaceKey = (t: SurfaceTarget) =>
  t.kind === 'type'
    ? 'type:' + t.type
    : t.kind === 'room'
      ? `room:${t.roomId}:${t.surface}`
      : t.kind === 'face'
        ? `face:${t.wallId}:${t.side}`
        : 'roof:' + t.roofId;
export const visualSchema = z.strictObject({
  materials: z.array(visualMaterialSchema).max(500).refine(unique),
  surfaces: z
    .array(surfaceSchema)
    .max(20_000)
    .refine((rows) => new Set(rows.map((r) => surfaceKey(r.target))).size === rows.length),
  views: z.array(visualViewSchema).max(200).refine(unique).optional(),
  sunPairs: z.array(sunPairSchema).max(100).refine(unique).optional(),
  models: z.array(visualModelSchema).max(1000).refine(unique).optional(),
  presentation: presentationSchema.optional(),
});
export type VisualSettings = z.infer<typeof visualSchema>;

const settings = (d: Project) => (d.visual ??= { materials: [], surfaces: [] });
function put<T extends { id: string }>(rows: T[], row: T) {
  const i = rows.findIndex((r) => r.id === row.id);
  if (i < 0) rows.push(row);
  else rows[i] = row;
}

export const saveVisualMaterial = defineCommand<VisualMaterial>(
  'visual.saveMaterial',
  (d, material) => put(settings(d).materials, material),
  visualMaterialSchema,
);
export const removeVisualMaterial = defineCommand<{ id: string }>(
  'visual.removeMaterial',
  (d, { id }) => {
    if (!d.visual?.materials.some((m) => m.id === id))
      throw new CommandError('Materiál v projektu není.');
    d.visual.materials = d.visual.materials.filter((m) => m.id !== id);
    // plochy se vrátí k dědění, výrobek na líci zůstane
    d.visual.surfaces = d.visual.surfaces.flatMap((s) => {
      if (s.materialId !== id) return [s];
      const rest = { ...s };
      delete rest.materialId;
      return rest.product ? [rest] : [];
    });
    tidyVisual(d);
  },
  z.strictObject({ id: key }),
);

const assign = z.strictObject({
  target: surfaceTargetSchema,
  /** null vrátí dědění, vynechané pole nechá dosavadní hodnotu. */
  materialId: key.nullable().optional(),
  product: z.string().trim().min(1).max(120).nullable().optional(),
});
/** Materiál a výrobek jedné plochy jedním krokem zpět. */
export const assignSurface = defineCommand<z.infer<typeof assign>>(
  'visual.assign',
  (d, { target, materialId, product }, ctx) => {
    const visual = settings(d);
    if (materialId && !visual.materials.some((m) => m.id === materialId))
      throw new CommandError('Materiál v projektu není.');
    const host =
      target.kind === 'room'
        ? d.rooms[target.roomId]
        : target.kind === 'face'
          ? d.walls[target.wallId]
          : target.kind === 'roof'
            ? d.roofs?.find((r) => r.id === target.roofId)
            : true;
    if (!host) throw new CommandError('Plocha už v projektu není.');
    if (host !== true && 'locked' in host && host.locked && ctx.actor !== 'user')
      throw new CommandError('Prvek je zamčený.');
    const own = surfaceKey(target);
    const old = visual.surfaces.find((s) => surfaceKey(s.target) === own);
    const next: VisualSurface = { ...(old ?? {}), target };
    if (materialId !== undefined) {
      if (materialId) next.materialId = materialId;
      else delete next.materialId;
    }
    if (product !== undefined) {
      if (target.kind === 'room') {
        const room = d.rooms[target.roomId]!;
        const finish = { ...room.finish };
        if (product) finish[ROOM_SLOT[target.surface]] = product;
        else delete finish[ROOM_SLOT[target.surface]];
        if (Object.keys(finish).length) room.finish = finish;
        else delete room.finish;
      } else if (target.kind === 'roof') {
        const roof = d.roofs!.find((r) => r.id === target.roofId)!;
        const covering = roof.layers[0];
        if (!covering)
          throw new CommandError('Střecha nemá skladbu. Zadejte nejdřív krytinu a její tloušťku.');
        if (!product) throw new CommandError('Vrstvu krytiny odeberte ve skladbě střechy.');
        covering.name = product;
        delete roof.constructionId;
      } else if (target.kind === 'type' && target.type !== 'facade')
        throw new CommandError('Výrobek pro celý typ jde zadat jen u fasády.');
      else if (product) next.product = product;
      else delete next.product;
    }
    const rest = visual.surfaces.filter((s) => s !== old);
    visual.surfaces = next.materialId || next.product ? [...rest, next] : rest;
    tidyVisual(d);
  },
  assign,
);

export const saveVisualView = defineCommand<VisualView>(
  'visual.saveView',
  (d, view) => put((settings(d).views ??= []), view),
  visualViewSchema,
);
export const removeVisualView = defineCommand<{ id: string }>(
  'visual.removeView',
  (d, { id }) => {
    if (!d.visual?.views?.some((v) => v.id === id)) throw new CommandError('Pohled už neexistuje.');
    d.visual.views = d.visual.views.filter((v) => v.id !== id);
    tidyVisual(d);
  },
  z.strictObject({ id: key }),
);
/** Uloží nastavení prezentace; null vrátí výchozí šablonu. */
export const savePresentation = defineCommand<{ presentation: Presentation | null }>(
  'visual.savePresentation',
  (d, { presentation }) => {
    const bad = presentation && presentationSchema.safeParse(presentation).error;
    if (bad) throw new CommandError(bad.issues[0]?.message ?? 'Neplatná prezentace');
    if (presentation) settings(d).presentation = presentation;
    else if (d.visual) delete d.visual.presentation;
    tidyVisual(d);
  },
  z.strictObject({ presentation: presentationSchema.nullable() }),
);
export const saveSunPair = defineCommand<SunPair>(
  'visual.saveSunPair',
  (d, pair) => put((settings(d).sunPairs ??= []), pair),
  sunPairSchema,
);
export const removeSunPair = defineCommand<{ id: string }>(
  'visual.removeSunPair',
  (d, { id }) => {
    if (!d.visual?.sunPairs?.some((v) => v.id === id))
      throw new CommandError('Porovnání už neexistuje.');
    d.visual.sunPairs = d.visual.sunPairs.filter((v) => v.id !== id);
    tidyVisual(d);
  },
  z.strictObject({ id: key }),
);

const placeInput = z.strictObject({
  latitude: z.number().min(-66).max(66).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  timeZone: z.string().max(60).nullable().optional(),
  topAzimuthDeg: z.number().min(0).max(360).nullable().optional(),
});
/** Poloha stavby a sever. Šířku a natočení sdílí s výpočtem výroby fotovoltaiky. */
export const setSitePlace = defineCommand<z.infer<typeof placeInput>>(
  'visual.setPlace',
  (d, changes) => {
    if (changes.timeZone && !validTimeZone(changes.timeZone))
      throw new CommandError('Časové pásmo neznáme. Použijte třeba Europe/Prague.');
    const next: Record<string, unknown> = { ...d.energy };
    for (const [k, v] of Object.entries(changes))
      if (v === null) delete next[k];
      else if (v !== undefined) next[k] = v;
    if (Object.keys(next).length) d.energy = next as NonNullable<Project['energy']>;
    else delete d.energy;
  },
  placeInput,
);
export function validTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Přílohy, na které vzhled odkazuje. */
export const visualAssetIds = (p: Pick<Project, 'visual'>) => [
  ...(p.visual?.materials ?? []).flatMap((m) =>
    [m.texture?.assetId, m.normal?.assetId].flatMap((a) => (a ? [a] : [])),
  ),
  ...modelAssetIds(p),
];

export interface SurfaceLook {
  material: VisualMaterial | null;
  /** Odkud materiál plocha má; null = výchozí barva typu. */
  from: 'face' | 'room' | 'type' | 'roof' | null;
}
/** Pořadí od nejkonkrétnější plochy k typu. */
export function surfaceLooks(p: Pick<Project, 'visual'>) {
  const materials = new Map(p.visual?.materials.map((m) => [m.id, m]));
  const own = new Map(p.visual?.surfaces.map((s) => [surfaceKey(s.target), s]));
  return (chain: readonly (SurfaceTarget | null)[]): SurfaceLook => {
    for (const t of chain) {
      const material = t && materials.get(own.get(surfaceKey(t))?.materialId ?? '');
      if (material) return { material, from: t.kind };
    }
    return { material: null, from: null };
  };
}
