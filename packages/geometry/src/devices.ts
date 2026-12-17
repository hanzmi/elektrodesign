import type {
  AnchorPlacement,
  Assembly,
  Device,
  Id,
  Opening,
  OpeningKind,
  Project,
  WallSide,
} from '@ed/core';
import { floorWalls } from './plan';
import { type Vec2, add, distance, dot, normalize, scale, sub } from './vec2';

/** Poloha prvku nebo rámečku v půdorysu: střed, natočení (směr „od stěny do místnosti“). */
export interface Pose {
  x: number;
  y: number;
  /** Úhel směru, kterým prvek hledí (od líce do místnosti), ve stupních (osa y dolů). */
  rotationDeg: number;
  /** Stěna, na jejímž líci prvek je; null = volně. */
  wallId: Id | null;
}

/** Normála líce stěny na straně `side` (left = vlevo při pohledu od startu, osa y dolů). */
export function sideNormal(u: Vec2, side: WallSide): Vec2 {
  return side === 'left' ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x };
}

const deg = (v: Vec2) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
export const dirOf = (rotationDeg: number): Vec2 => {
  const r = (rotationDeg * Math.PI) / 180;
  return { x: Math.cos(r), y: Math.sin(r) };
};

function wallFrame(project: Project, wallId: Id) {
  const w = project.walls[wallId];
  if (!w) return null;
  const a = project.wallNodes[w.startNode];
  const b = project.wallNodes[w.endNode];
  if (!a || !b) return null;
  const len = distance(a, b);
  return { a: { x: a.x, y: a.y }, u: normalize(sub(b, a)), len, t: w.thicknessMm };
}

function facePose(project: Project, wallId: Id, offsetMm: number, side: WallSide): Pose | null {
  const f = wallFrame(project, wallId);
  if (!f) return null;
  const s = Math.min(Math.max(offsetMm, 0), f.len);
  const n = sideNormal(f.u, side);
  const p = add(add(f.a, scale(f.u, s)), scale(n, f.t / 2));
  return { x: p.x, y: p.y, rotationDeg: deg(n), wallId };
}

/** Poloha kotvy (volně, na stěně, u okna). Chybějící stěna nebo otvor → null. */
export function resolvePlacement(project: Project, pl: AnchorPlacement): Pose | null {
  if (pl.kind === 'free') return { x: pl.x, y: pl.y, rotationDeg: pl.rotationDeg, wallId: null };
  if (pl.kind === 'wall') return facePose(project, pl.wallId, pl.offsetMm, pl.side);
  const o = project.openings[pl.openingId];
  if (!o) return null;
  return facePose(project, o.wallId, o.offsetMm + pl.alongMm, pl.side);
}

/** Směr „zleva doprava“ při pohledu na prvek z místnosti (osa rámečku). */
export function alongOf(rotationDeg: number): Vec2 {
  const f = dirOf(rotationDeg);
  return { x: f.y, y: -f.x };
}

/** Poloha a výška člena rámečku (index v pořadí členů). */
export function memberPose(
  base: Pose,
  a: Pick<Assembly, 'orientation' | 'pitchMm' | 'heightMm' | 'members'>,
  index: number,
): { pose: Pose; heightMm: number | null } {
  const k = index - (a.members.length - 1) / 2;
  if (a.orientation === 'vertical') {
    // shora dolů: první člen je nejvýš
    return { pose: base, heightMm: a.heightMm === null ? null : a.heightMm - k * a.pitchMm };
  }
  const p = add(base, scale(alongOf(base.rotationDeg), k * a.pitchMm));
  return { pose: { ...base, x: p.x, y: p.y }, heightMm: a.heightMm };
}

/** Poloha a výška prvku (i člena rámečku). */
export function resolveDevice(
  project: Project,
  device: Pick<Device, 'id' | 'placement' | 'heightMm'>,
): { pose: Pose; heightMm: number | null } | null {
  const pl = device.placement;
  if (pl.kind !== 'assembly') {
    const pose = resolvePlacement(project, pl);
    return pose ? { pose, heightMm: device.heightMm } : null;
  }
  const a = project.assemblies[pl.assemblyId];
  if (!a) return null;
  const base = resolvePlacement(project, a.placement);
  if (!base) return null;
  return memberPose(base, a, a.members.indexOf(device.id));
}

/** Návrh polohy na líci stěny pro bod kurzoru. */
export interface WallFaceSnap {
  wallId: Id;
  offsetMm: number;
  side: WallSide;
  pose: Pose;
  /** Vzdálenost kurzoru od líce, mm (uvnitř stěny 0). */
  distanceMm: number;
}

/**
 * Nejbližší líc stěny k bodu (C3): strana podle toho, na které straně osy bod leží, poloha
 * podél osy omezená na délku stěny. Bod dál než `maxDistanceMm` od líce → null.
 */
export function snapToWallFace(
  project: Project,
  floorId: Id,
  p: Vec2,
  maxDistanceMm: number,
): WallFaceSnap | null {
  let best: WallFaceSnap | null = null;
  for (const w of floorWalls(project, floorId)) {
    const len = distance(w.a, w.b);
    if (len === 0) continue;
    const u = normalize(sub(w.b, w.a));
    const rel = sub(p, w.a);
    const s = dot(rel, u);
    if (s < 0 || s > len) continue;
    const across = dot(rel, sideNormal(u, 'right'));
    const side: WallSide = across >= 0 ? 'right' : 'left';
    const d = Math.max(0, Math.abs(across) - w.thicknessMm / 2);
    if (d > maxDistanceMm || (best && d >= best.distanceMm)) continue;
    const pose = facePose(project, w.id, s, side)!;
    best = { wallId: w.id, offsetMm: s, side, pose, distanceMm: d };
  }
  return best;
}

/** Otvory, ke kterým se váže okenní kontakt a žaluzie (C6). */
/** Okna a dveře (bez průchodu) – magnetický kontakt EZS (v2 S1 Q65). */
export const WINDOW_OR_DOOR: readonly OpeningKind[] = [
  'window',
  'door',
  'frenchDoor',
  'pocketDoor',
  'liftSlide',
  'tiltSlide',
  'gate',
];

export const WINDOW_LIKE: readonly OpeningKind[] = [
  'window',
  'frenchDoor',
  'liftSlide',
  'tiltSlide',
];

/** Návrh vazby na okno: nejbližší okno na líci stěny pod kurzorem. */
export function snapToOpening(
  project: Project,
  floorId: Id,
  p: Vec2,
  maxDistanceMm: number,
  kinds: readonly OpeningKind[] = WINDOW_LIKE,
): { openingId: Id; alongMm: number; side: WallSide; pose: Pose } | null {
  const face = snapToWallFace(project, floorId, p, maxDistanceMm);
  if (!face) return null;
  let best: { o: Opening; along: number } | null = null;
  for (const o of Object.values(project.openings)) {
    if (o.wallId !== face.wallId || !kinds.includes(o.kind)) continue;
    const along = face.offsetMm - o.offsetMm;
    if (Math.abs(along) > o.widthMm / 2) continue;
    if (!best || Math.abs(along) < Math.abs(best.along)) best = { o, along };
  }
  if (!best) return null;
  return { openingId: best.o.id, alongMm: best.along, side: face.side, pose: face.pose };
}

/** Převede kotvu na volnou polohu (např. když zmizí stěna nebo okno). */
export function freezePlacement(project: Project, pl: AnchorPlacement): AnchorPlacement | null {
  const pose = resolvePlacement(project, pl);
  return pose ? { kind: 'free', x: pose.x, y: pose.y, rotationDeg: pose.rotationDeg } : null;
}

/** Místo v rámečku (nebo samostatný prvek) pro slučování přetažením. */
export interface FrameSlot {
  deviceId: Id;
  /** Rámeček, jehož je prvek členem; null = samostatný prvek. */
  assemblyId: Id | null;
  /** Pořadí v rámečku (u samostatného 0). */
  index: number;
  /** Střed značky v půdorysu. */
  center: Vec2;
  /** Směr rostoucího pořadí (jednotkový). */
  axis: Vec2;
}

/**
 * Kam se přetažený prvek přidá: nejbližší místo v dosahu, před něj nebo za něj podle strany
 * na ose rámečku. `index` je pořadí v rámečku bez taženého prvku (`exclude`).
 */
export function findFrameJoin(
  slots: readonly FrameSlot[],
  p: Vec2,
  radiusMm: number,
  exclude?: Id,
): { targetId: Id; index: number } | null {
  const own = slots.find((s) => s.deviceId === exclude);
  let best: { s: FrameSlot; d: number } | null = null;
  for (const s of slots) {
    if (s.deviceId === exclude) continue;
    const d = distance(p, s.center);
    if (d <= radiusMm && (!best || d < best.d)) best = { s, d };
  }
  if (!best) return null;
  const { s } = best;
  let index = s.index + (dot(sub(p, s.center), s.axis) > 0 ? 1 : 0);
  if (own && own.assemblyId !== null && own.assemblyId === s.assemblyId && own.index < index) {
    index -= 1;
  }
  return { targetId: s.assemblyId ?? s.deviceId, index };
}

/** Jedna drážka pro celý nástěnný rámeček. První člen určuje osu i při změně směru pohledu. */
export function frameFeed(p: Project, id: Id) {
  const pl = p.devices[id]?.placement;
  const frame = pl?.kind === 'assembly' ? p.assemblies[pl.assemblyId] : undefined;
  const members = frame?.placement.kind === 'wall' ? frame.members : [id];
  return {
    id: members[0] ?? id,
    entry: members.map((m) => p.devices[m]?.cableEntry).find(Boolean) ?? null,
  };
}
