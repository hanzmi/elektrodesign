import type { Id, Project } from '@ed/core';
import {
  COLOR_DEFAULTS,
  type ItemOf,
  type KnxSimState,
  type KnxSimulator,
  type LitSurface,
  type Tint,
  hexTint,
  kelvinTint,
  litSurface,
  mixForKelvin,
} from '@ed/electrical';
import { resolveFloorRooms, visualScene } from '@ed/geometry';
import { groupMix, lightingResult, roomLighting } from './roomLighting';

/**
 * Umělé světlo na plochách scény. Počítá se stejným modelem jako mapa luxů, obraz k němu přidává
 * jen barvu. Bez DOM, aby šel spočítat ve vlákně na pozadí i přes MCP.
 */
export type RoomScene = ReturnType<typeof roomLighting>;
export interface RoomBake {
  roomId: Id;
  surface: LitSurface;
  /** Osvětlenost bodů ploch při plném výkonu každého světla, lx, přímá i odražená. */
  lux: { id: Id; values: Float32Array }[];
}
export const LIGHT_PLANE_MM = 800;
export function roomSceneOf(p: Project, roomId: Id, itemOf: ItemOf): RoomScene | null {
  const room = p.rooms[roomId];
  const poly =
    room && resolveFloorRooms(p, room.floorId).rooms.find((r) => r.id === roomId)?.polygon;
  return room && poly?.length
    ? roomLighting(p, roomId, poly, Math.min(LIGHT_PLANE_MM, room.clearHeightMm - 1), itemOf)
    : null;
}
/** Místnosti podlaží, ve kterých něco svítí. */
export function litRooms(p: Project, floorId: Id, itemOf: ItemOf): { id: Id; scene: RoomScene }[] {
  return Object.values(p.rooms).flatMap((r) => {
    const scene = r.floorId === floorId ? roomSceneOf(p, r.id, itemOf) : null;
    return scene?.lights.some((l) => l.valid) ? [{ id: r.id, scene }] : [];
  });
}
export function bakeRoom(p: Project, roomId: Id, itemOf: ItemOf): RoomBake | null {
  const scene = roomSceneOf(p, roomId, itemOf);
  const surface = scene && litSurface(p, visualScene(p), roomId);
  if (!surface) return null;
  const lights = scene.lights.filter((l) => l.valid);
  const total = scene.model.total(
    lights.map((l) => l.source),
    surface.points,
  );
  return {
    ...{ roomId, surface },
    lux: lights.map((l, i) => ({ id: l.d.id, values: Float32Array.from(total[i]!) })),
  };
}

/** Jas po skupinách v % a poměr kanálů, stejně jako v okně Osvětlení. */
export interface LightControl {
  levels: Record<string, number>;
  mix: Record<string, number[]>;
  /** Barva z KNX pro RGB světla podle prvku. */
  colours?: Record<string, string>;
}
type Light = RoomScene['lights'][number];
export const lightKey = (scene: RoomScene, l: Light) => scene.groups.get(l.d.id) ?? l.d.id;
/** Teploty kanálů; `assumed` = výrobek ani uživatel je neuvádí. */
export function lightColor({ d, cct }: Light) {
  const l = d.light;
  return cct
    ? {
        warmK: l?.warmK ?? COLOR_DEFAULTS.warmK,
        coolK: l?.coolK ?? COLOR_DEFAULTS.coolK,
        assumed: l?.warmK === undefined || l.coolK === undefined,
      }
    : {
        warmK: l?.colorK ?? COLOR_DEFAULTS.colorK,
        coolK: l?.colorK ?? COLOR_DEFAULTS.colorK,
        assumed: l?.colorK === undefined,
      };
}
/** Výsledek místnosti a barva každého světla; svítivost barvy je podíl toku. */
export function controlledRoom(scene: RoomScene, c: LightControl) {
  const result = lightingResult(scene, c.levels, groupMix(scene, c.mix));
  const tints = new Map<Id, Tint>();
  let assumed = 0;
  for (const l of scene.lights) {
    const { ratio, channels } = result.output.get(l.d.id)!;
    const k = lightColor(l);
    const colour = c.colours?.[l.d.id];
    if (k.assumed && !colour) assumed++;
    const shares: [number, Tint][] = colour
      ? [[ratio, hexTint(colour.slice(0, 7))]]
      : l.cct
        ? [
            [channels[0] * l.warmShare, kelvinTint(k.warmK)],
            [channels[1] * (1 - l.warmShare), kelvinTint(k.coolK)],
          ]
        : [[ratio, kelvinTint(k.warmK)]];
    tints.set(l.d.id, [0, 1, 2].map((i) => shares.reduce((s, [v, t]) => s + v * t[i]!, 0)) as Tint);
  }
  const flux = [...result.output.values()].reduce((s, x) => s + x.flux, 0);
  const limited = scene.lights.filter((l) => result.output.get(l.d.id)!.limited).map((l) => l.d.id);
  return { ...result, tints, flux, limited, assumed };
}
/** Barevná osvětlenost bodů při daném řízení; jen součet, bez nového výpočtu odrazů. */
export function litColours(bake: RoomBake, tints: ReadonlyMap<Id, Tint>): Float32Array {
  const out = new Float32Array(bake.surface.points.length * 3);
  for (const { id, values } of bake.lux) {
    const [r, g, b] = tints.get(id) ?? [0, 0, 0];
    if (!(r + g + b)) continue;
    values.forEach((v, i) => {
      out[i * 3]! += v * r;
      out[i * 3 + 1]! += v * g;
      out[i * 3 + 2]! += v * b;
    });
  }
  return out;
}

/** Řízení místnosti podle stavu simulace KNX. Světla mimo KNX nechá podle `manual`. */
export function knxControl(
  sim: Pick<KnxSimulator, 'index'>,
  state: KnxSimState,
  scene: RoomScene,
  manual: LightControl,
): LightControl {
  const levels = { ...manual.levels };
  const mix = { ...manual.mix };
  const colours: Record<string, string> = { ...manual.colours };
  for (const l of scene.lights) {
    const e = sim.index.elements.find((x) => x.kind === 'light' && x.deviceIds.includes(l.d.id));
    const s = e && state.elements[e.key];
    if (!s) continue;
    const key = lightKey(scene, l);
    levels[key] = s.on ? (s.level ?? 100) : 0;
    const { warmK, coolK } = lightColor(l);
    if (l.cct && s.cct !== null) mix[key] = mixForKelvin(s.cct, warmK, coolK);
    if (s.colour && /^#[0-9a-f]{6}/i.test(s.colour)) colours[l.d.id] = s.colour;
  }
  return { levels, mix, colours };
}
/** Okno, které motor stíní: připojené k otvoru, jinak nejbližší na stejné stěně do 0,5 m. */
export function blindOpening(p: Project, deviceId: Id): Id | null {
  const at = p.devices[deviceId]?.placement;
  if (at?.kind === 'opening') return at.openingId;
  if (at?.kind !== 'wall') return null;
  const gap = (o: Project['openings'][Id]) =>
    Math.max(0, Math.abs(o.offsetMm - at.offsetMm) - o.widthMm / 2);
  return (
    Object.values(p.openings)
      .filter((o) => o.wallId === at.wallId && o.kind !== 'passage' && gap(o) <= 500)
      .sort((a, b) => gap(a) - gap(b))[0]?.id ?? null
  );
}
/** Poloha žaluzií u oken podle simulace; null = simulace ji nezná. */
export function knxBlinds(
  p: Project,
  sim: Pick<KnxSimulator, 'index'>,
  state: KnxSimState,
): { openingId: Id; deviceId: Id; position: number | null; moving: 'up' | 'down' | null }[] {
  return sim.index.elements.flatMap((e) => {
    const s = e.kind === 'blind' ? state.elements[e.key] : undefined;
    return s
      ? e.deviceIds.flatMap((deviceId) => {
          const openingId = blindOpening(p, deviceId);
          return openingId ? [{ openingId, deviceId, position: s.position, moving: s.moving }] : [];
        })
      : [];
  });
}
