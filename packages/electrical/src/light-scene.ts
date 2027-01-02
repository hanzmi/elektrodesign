import {
  CommandError,
  type Device,
  type Id,
  type Photometry,
  type Project,
  type RoomLight,
  defineCommand,
  isId,
  photometryIssue,
} from '@ed/core';
import {
  type Vec2,
  dirOf,
  floorWalls,
  normalize,
  pointInPolygon,
  resolveFloorRooms,
  roomOpenings,
  sub,
} from '@ed/geometry';
import { z } from 'zod';
import { type LightRoom, type LightSource } from './light-room';

/** Výpočtový model osvětlení z projektu: plochy místnosti, nábytek, okna a zdroje s křivkou. */

/** Výchozí předpoklady výpočtu, %. Nejsou to hodnoty z normy, uživatel je upraví u místnosti. */
export const LIGHT_DEFAULTS: Required<RoomLight> = {
  ceilingPct: 70,
  wallsPct: 50,
  floorPct: 20,
  furniturePct: 50,
  glassPct: 70,
  groundPct: 20,
};
export const roomLight = (p: Project, roomId: Id): Required<RoomLight> => ({
  ...LIGHT_DEFAULTS,
  ...p.rooms[roomId]?.lighting,
});

export const GLAZED_KINDS: readonly string[] = ['window', 'frenchDoor', 'liftSlide', 'tiltSlide'];

export function roomLightModel(p: Project, roomId: Id, poly: Vec2[]): LightRoom {
  const room = p.rooms[roomId]!;
  const set = roomLight(p, roomId);
  const others = resolveFloorRooms(p, room.floorId).rooms.flatMap((r) =>
    r.id !== roomId && r.polygon ? [r.polygon] : [],
  );
  const walls = new Map(floorWalls(p, room.floorId).map((w) => [w.id, w]));
  const windows = roomOpenings(p, room.floorId, poly).flatMap((o) => {
    const opening = p.openings[o.id];
    const wall = opening && walls.get(opening.wallId);
    if (!opening || !wall || !GLAZED_KINDS.includes(o.kind)) return [];
    // okno do sousední místnosti oblohu nevidí
    const dir = normalize(sub(wall.b, wall.a));
    const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    const reach = wall.thicknessMm + 100;
    const inner = [1, -1].some((s) => {
      const beyond = { x: mid.x - dir.y * reach * s, y: mid.y + dir.x * reach * s };
      return others.some((q) => pointInPolygon(beyond, q));
    });
    return inner
      ? []
      : [{ a: o.a, b: o.b, sillMm: opening.sillMm, headMm: opening.sillMm + opening.heightMm }];
  });
  return {
    poly,
    heightMm: room.clearHeightMm,
    reflectance: {
      ceiling: set.ceilingPct / 100,
      walls: set.wallsPct / 100,
      floor: set.floorPct / 100,
      furniture: set.furniturePct / 100,
    },
    boxes: roomFurniture(p, roomId, poly).flatMap((e) =>
      e.elevationMm
        ? [
            {
              x: e.x,
              y: e.y,
              w: e.widthMm,
              d: e.heightMm,
              h: Math.min(e.elevationMm, room.clearHeightMm - 1),
              ...(e.baseMm ? { base: Math.min(e.baseMm, e.elevationMm - 1) } : {}),
            },
          ]
        : [],
    ),
    windows,
  };
}

/** Vybavení, jehož střed leží v místnosti. */
export const roomFurniture = (p: Project, roomId: Id, poly: Vec2[]) =>
  Object.values(p.equipment).filter(
    (e) =>
      e.floorId === p.rooms[roomId]?.floorId &&
      pointInPolygon({ x: e.x + e.widthMm / 2, y: e.y + e.heightMm / 2 }, poly),
  );

/** Zdroj pro výpočet: difuzor světlo rozptýlí a ztlumí, křivka platí jen bez něj. */
export function lightSource(
  p: Project,
  d: Pick<Device, 'light'>,
  at: { a: Vec2; b: Vec2; z: number; flux: number; beam: number; rotationDeg: number },
  poly: Vec2[],
): LightSource {
  const { diffuserPct, photometryId, up } = d.light ?? {};
  const file = photometryId ? p.photometries[photometryId] : undefined;
  const source: LightSource = {
    ...at,
    up,
    flux: at.flux * ((diffuserPct ?? 100) / 100),
    // rozptylný kryt svítí přibližně kosinově, tedy s úhlem 120°
    beam: diffuserPct === undefined ? at.beam : 120,
    curve: diffuserPct === undefined ? (file ?? null) : null,
  };
  const length = file?.luminous?.lengthMm ?? 0;
  if (at.a.x !== at.b.x || at.a.y !== at.b.y || length < 200) return source;
  // dlouhé svítidlo se zblízka nechová jako bod
  const dir = dirOf(at.rotationDeg);
  const end = (s: number) => ({
    x: at.a.x + (dir.x * s * length) / 2,
    y: at.a.y + (dir.y * s * length) / 2,
  });
  const [a, b] = [end(-1), end(1)];
  return pointInPolygon(a, poly) && pointInPolygon(b, poly) ? { ...source, a, b } : source;
}

export type PhotometryData = Omit<Photometry, 'id' | 'origin' | 'locked'>;
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
export const photometryData = z.strictObject({
  name: z.string().trim().min(1).max(160),
  manufacturer: z.string().max(160),
  format: z.enum(['ies', 'ldt']),
  fileName: z.string().max(200),
  lumens: z.number().positive(),
  watts: z.number().positive().nullable(),
  cAngles: z.array(z.number().min(0).lt(360)).min(1).max(721),
  gammaAngles: z.array(z.number().min(0).max(180)).min(2).max(361),
  candelas: z.array(z.array(z.number().nonnegative())).min(1).max(721),
  luminous: z
    .strictObject({ lengthMm: z.number().positive(), widthMm: z.number().positive() })
    .nullable(),
});

/** Uloží křivku svítivosti a volitelně ji rovnou přiřadí svítidlům včetně toku a příkonu. */
export const savePhotometry = defineCommand<{
  id?: Id | undefined;
  data: PhotometryData;
  deviceIds?: Id[] | undefined;
}>(
  'photometry.save',
  (d, p, ctx) => {
    const parsed = photometryData.safeParse(p.data);
    const issue = parsed.success ? photometryIssue(parsed.data) : 'Neplatná křivka svítivosti.';
    if (issue || !parsed.success) throw new CommandError(issue ?? 'Neplatná křivka svítivosti.');
    const old = p.id ? d.photometries[p.id] : undefined;
    if (old?.locked) throw new CommandError('Křivka svítivosti je zamčená.');
    const own = p.id ?? ctx.ids.next();
    d.photometries[own] = {
      ...structuredClone(parsed.data),
      id: own,
      origin: ctx.actor === 'user' ? 'manual' : 'auto',
      locked: false,
    };
    for (const deviceId of p.deviceIds ?? []) {
      const device = d.devices[deviceId];
      if (!device) throw new CommandError('Svítidlo neexistuje.');
      if (device.locked) throw new CommandError('Svítidlo je zamčené.');
      device.light = {
        beamDeg: 120,
        ...device.light,
        photometryId: own,
        lumens: parsed.data.lumens,
        watts: parsed.data.watts ?? device.light?.watts ?? 10,
      };
      // s krytem by se křivka nepoužila
      delete device.light.diffuserPct;
    }
  },
  z.strictObject({ id: id.optional(), data: photometryData, deviceIds: z.array(id).optional() }),
);

export const removePhotometry = defineCommand<{ id: Id }>(
  'photometry.remove',
  (d, p) => {
    const f = d.photometries[p.id];
    if (!f) throw new CommandError('Křivka svítivosti neexistuje.');
    if (f.locked) throw new CommandError('Křivka svítivosti je zamčená.');
    if (Object.values(d.devices).some((x) => x.light?.photometryId === p.id))
      throw new CommandError('Křivku používá svítidlo. Nejdřív ji u něj odeberte.');
    delete d.photometries[p.id];
  },
  z.strictObject({ id }),
);

/** Co výpočet u místnosti neví; patří k výsledku. */
export type LightGap =
  /** Vybavení bez výšky nestíní. */
  | { code: 'furnitureHeight'; count: number }
  /** Svítidlo bez toku nebo úhlu počítá s výchozím odhadem. */
  | { code: 'assumedLight'; count: number }
  /** Místnost nemá okno ven. */
  | { code: 'noWindow'; count: number };
export function lightGaps(
  p: Project,
  roomId: Id,
  poly: Vec2[],
  lights: readonly Pick<Device, 'light'>[],
  model: LightRoom,
): LightGap[] {
  const out: LightGap[] = [];
  const flat = roomFurniture(p, roomId, poly).filter((e) => !e.elevationMm).length;
  const assumed = lights.filter((d) => !d.light).length;
  if (flat) out.push({ code: 'furnitureHeight', count: flat });
  if (assumed) out.push({ code: 'assumedLight', count: assumed });
  if (model.windows.length === 0) out.push({ code: 'noWindow', count: 0 });
  return out;
}
