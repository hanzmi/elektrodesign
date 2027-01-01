import type { CatalogItem } from '@ed/catalog';
import {
  type AnchorPlacement,
  type Command,
  type CommandContext,
  type Device,
  type DeviceMounting,
  type Id,
  type Point,
  type Project,
  type WallSide,
} from '@ed/core';
import {
  detectRooms,
  distance,
  dot,
  floorWalls,
  normalize,
  placeDevice,
  resolveDevice,
  resolvePlacement,
  roomAt,
  sideNormal,
  sub,
} from '@ed/geometry';
import { createPanel } from './connection-commands';
import { freePanelLabel } from './labels';
import { WINDOW_BOUND_CATEGORIES, defaultHeightMm, proposeDevicePlacement } from './placement';

/**
 * Prvky podle značek z cizího výkresu: nástěnný prvek na líc nejbližší stěny, stropní a podlahový
 * do místnosti. Nic existujícího se nemění; co už v projektu na tom místě je, se přeskočí.
 */

export interface DrawingSymbol {
  code: string;
  /** Vkládací bod značky v souřadnicích podlaží, mm. */
  at: Point;
  /** Střed kresby značky: určí stranu stěny. */
  center: Point;
  rotationDeg: number;
  /** Výška z výkresu; null = výchozí podle prvku. */
  heightMm: number | null;
  label: string;
  light?: Device['light'];
  /** Jméno značky do zdůvodnění návrhu. */
  source: string;
}

/**
 * place: vloží se. noWall: nástěnný prvek bez stěny poblíž. outside: mimo místnosti (legenda,
 * sousední půdorys). exists: v projektu už je. repeated: stejná značka dvakrát přes sebe.
 * unsupported: položka chybí v katalogu nebo patří do rozvaděče.
 */
export type DrawingDeviceState =
  'place' | 'noWall' | 'outside' | 'exists' | 'repeated' | 'unsupported';

export interface PlannedDrawingDevice {
  symbol: number;
  state: DrawingDeviceState;
  /** Kde prvek bude; u nevložených místo značky. */
  at: Point;
  placement: AnchorPlacement | null;
  mounting: DeviceMounting | null;
  heightMm: number | null;
}

/** Jak daleko od líce stěny smí značka nástěnného prvku ležet. */
export const SYMBOL_WALL_REACH_MM = 600;
/** Prvek ve stejném místě; víc by spojilo sousední přístroje v rámečku (rozteč 71 mm). */
const SAME_PLACE_MM = 30;
/** Kratší vzdálenost středu značky od vkládacího bodu směr neurčí. */
const MIN_DIRECTION_MM = 20;

type ItemOf = (code: string) => CatalogItem | null;

/** Líc stěny pro značku: nejbližší stěna, v rohu ta, od které kresba značky míří kolmo. */
function wallFor(
  walls: ReturnType<typeof floorWalls>,
  s: DrawingSymbol,
): { wallId: Id; offsetMm: number; side: WallSide } | null {
  const drawn = sub(s.center, s.at);
  const direction = Math.hypot(drawn.x, drawn.y) >= MIN_DIRECTION_MM ? normalize(drawn) : null;
  let best: { wallId: Id; offsetMm: number; side: WallSide; score: number } | null = null;
  for (const w of walls) {
    const length = distance(w.a, w.b);
    if (length === 0) continue;
    const u = normalize(sub(w.b, w.a));
    const n = sideNormal(u, 'right');
    const half = w.thicknessMm / 2;
    const along = dot(sub(s.at, w.a), u);
    // vkládací bod v rohu může ležet až na vnějším líci kolmé stěny
    if (along < -half || along > length + half) continue;
    const across = dot(sub(s.at, w.a), n);
    const gap = Math.max(0, Math.abs(across) - half);
    if (gap > SYMBOL_WALL_REACH_MM) continue;
    const middle = dot(sub(s.center, w.a), n);
    const side: WallSide =
      (Math.abs(middle) >= MIN_DIRECTION_MM ? middle : across) >= 0 ? 'right' : 'left';
    const askew = direction ? 1 - Math.abs(dot(direction, n)) : 0;
    const score = gap + 200 * askew;
    if (!best || score < best.score)
      best = {
        wallId: w.id,
        offsetMm: Math.round(Math.max(0, Math.min(length, along))),
        side,
        score,
      };
  }
  return best;
}

export function planDrawingDevices(
  project: Project,
  floorId: Id,
  symbols: readonly DrawingSymbol[],
  itemOf: ItemOf,
  opts: { outside?: boolean } = {},
): PlannedDrawingDevice[] {
  const walls = floorWalls(project, floorId);
  const { rooms } = detectRooms(walls);
  const present = Object.values(project.devices)
    .filter((d) => d.floorId === floorId)
    .flatMap((d) => {
      const pose = resolveDevice(project, d)?.pose;
      const category = itemOf(d.catalogCode)?.category;
      return pose ? [{ x: pose.x, y: pose.y, category, heightMm: d.heightMm }] : [];
    });
  const added: { code: string; at: Point; heightMm: number | null }[] = [];

  return symbols.map((s, symbol): PlannedDrawingDevice => {
    const skip = (state: DrawingDeviceState): PlannedDrawingDevice => ({
      symbol,
      state,
      at: s.at,
      placement: null,
      mounting: null,
      heightMm: null,
    });
    const item = itemOf(s.code);
    if (!item || item.mounting === 'din') return skip('unsupported');

    let placement: AnchorPlacement;
    let heightMm = defaultHeightMm(project, item);
    if (item.mounting === 'wall') {
      const bound = WINDOW_BOUND_CATEGORIES.includes(item.category)
        ? proposeDevicePlacement(project, floorId, item, s.at, SYMBOL_WALL_REACH_MM)
        : null;
      if (bound?.ok && bound.placement.kind === 'opening') {
        placement = bound.placement;
        heightMm = bound.heightMm;
      } else {
        const wall = wallFor(walls, s);
        if (!wall) return skip(roomAt(rooms, s.at) ? 'noWall' : 'outside');
        placement = { kind: 'wall', ...pick(wall) };
      }
      heightMm = s.heightMm ?? heightMm;
    } else {
      if (!opts.outside && !roomAt(rooms, s.at)) return skip('outside');
      placement = {
        kind: 'free',
        x: Math.round(s.at.x),
        y: Math.round(s.at.y),
        rotationDeg: s.rotationDeg,
      };
    }
    const pose = resolvePlacement(project, placement);
    const at = pose ? { x: pose.x, y: pose.y } : s.at;
    const near = (p: Point) => distance(p, at) <= SAME_PLACE_MM;
    if (present.some((d) => d.category === item.category && near(d))) return skip('exists');
    if (added.some((d) => d.code === s.code && d.heightMm === heightMm && near(d.at)))
      return skip('repeated');
    added.push({ code: s.code, at, heightMm });
    return { symbol, state: 'place', at, placement, mounting: item.mounting, heightMm };
  });
}

const pick = ({ wallId, offsetMm, side }: { wallId: Id; offsetMm: number; side: WallSide }) => ({
  wallId,
  offsetMm,
  side,
});

/** Příkazy pro naplánované prvky. Prvky čekají na kontrolu, rozvaděč dostane své označení. */
export function drawingDeviceCommands(
  project: Project,
  floorId: Id,
  symbols: readonly DrawingSymbol[],
  plan: readonly PlannedDrawingDevice[],
  itemOf: ItemOf,
  ctx: Pick<CommandContext, 'ids'>,
  reason: (source: string) => string,
): Command[] {
  const panels = new Set(Object.values(project.panels).map((p) => p.label));
  return plan.flatMap((d): Command[] => {
    if (d.state !== 'place' || !d.placement || !d.mounting) return [];
    const s = symbols[d.symbol]!;
    const id = ctx.ids.next();
    const place = placeDevice({
      id,
      floorId,
      catalogCode: s.code,
      placement: d.placement,
      mounting: d.mounting,
      heightMm: d.heightMm,
      label: s.label,
      origin: 'auto',
      reason: reason(s.source),
      review: 'pending',
      ...(s.light ? { light: s.light } : {}),
    });
    if (itemOf(s.code)?.category !== 'panel') return [place];
    const label = s.label && !panels.has(s.label) ? s.label : freePanelLabel(panels);
    panels.add(label);
    return [place, createPanel({ deviceId: id, label })];
  });
}
