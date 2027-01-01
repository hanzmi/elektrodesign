import type { CatalogItem } from '@ed/catalog';
import {
  type AnchorPlacement,
  type Assembly,
  type Command,
  type CommandContext,
  type ConnectionTarget,
  type ControlTarget,
  type Device,
  type Id,
  type Opening,
  type Point,
  type Project,
  connectionOfDevice,
  execute,
} from '@ed/core';
import {
  add,
  createAssembly,
  distance,
  dot,
  normalize,
  placeDevice,
  pointInPolygon,
  projectOnSegment,
  resolveDevice,
  resolveFloorRooms,
  resolvePlacement,
  roomPolygon,
  rotate,
  scale,
  sideNormal,
  snapToWallFace,
  sub,
  updateDevice,
} from '@ed/geometry';
import { addControlLink, connectDevice, duplicatePanelDevice } from './connection-commands';
import {
  type Terminal,
  circuitDevices,
  circuitKey,
  ledChannelCount,
  ledSpan,
  outputUsage,
  pairedOutput,
  terminalLabel,
  traceToPanel,
} from './connections';
import { setKnxFunction } from './knx-functions';
import { freeBusIndex } from './knx-participants';
import { setBusMember, setDeviceInstallMode } from './wiring-commands';

/**
 * Kopie vybavení místnosti do jiné existující místnosti: prvky a rámečky na odpovídající místa,
 * zapojení do nových nebo stejných vývodů, ovládání a zařazení na sběrnici KNX. Zdrojová místnost
 * ani nic existujícího v cílové se nemění.
 */

type ItemOf = (code: string) => CatalogItem | null;

/** Otočení po 90° (zbytek po 4) a zrcadlení (od 4) místnosti při kopírování. */
export const ROOM_TURNS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
export type RoomTurn = (typeof ROOM_TURNS)[number];

/** new: vlastní vývod nebo kanál. same: stejný vývod jako předloha. none: bez zapojení. */
export type CircuitCopyMode = 'new' | 'same' | 'none';

export interface RoomCopyOptions {
  sourceId: Id;
  targetId: Id;
  /** Bez zadání se vybere otočení, při kterém sedí rozměry, dveře a okna. */
  turn?: RoomTurn | undefined;
  /** Volba pro obvod (`circuitKey`); chybějící = `RoomCopyCircuit.suggested`. */
  circuits?: Readonly<Record<string, CircuitCopyMode>>;
  itemOf: ItemOf;
}

/**
 * place, moved (posunutý mimo otvor) se vloží. noWall: v cíli chybí odpovídající stěna. opening:
 * místo zabírá okno nebo dveře. noOpening: chybí okno nebo dveře pro vázaný prvek. outside: mimo
 * cílovou místnost. exists: stejný druh prvku tam už je.
 */
export type RoomCopyState =
  'place' | 'moved' | 'noWall' | 'opening' | 'noOpening' | 'outside' | 'exists';

export interface RoomCopyItem {
  /** Prvek, nebo členové rámečku. */
  deviceIds: Id[];
  state: RoomCopyState;
  at: Point;
}

export interface RoomCopyCircuit {
  key: string;
  label: string;
  /** Kopírované prvky na obvodu. */
  devices: number;
  /** Obvod napájí i prvky jinde. */
  shared: boolean;
  suggested: CircuitCopyMode;
  mode: CircuitCopyMode;
  /** Nový kanál nebo vstup není volný; prvky zůstanou nezapojené. */
  full: boolean;
}

export interface RoomCopyPlan {
  turn: RoomTurn;
  /** Obrys a otvory cílové místnosti pro náhled. */
  polygon: Point[];
  openings: { a: Point; b: Point; class: 'window' | 'door' }[];
  /** Polohy prvků, které už v cílové místnosti jsou. */
  existing: Point[];
  items: RoomCopyItem[];
  circuits: RoomCopyCircuit[];
  commands: Command[];
  /** Předloha → kopie. */
  ids: Map<Id, Id>;
  /** Rozvaděče, racky a ústředny místnosti; nekopírují se. */
  boards: number;
  /** Ovládání z jiných místností nebo do nich; nekopíruje se. */
  outsideLinks: number;
  /** Rozměry místností se liší, prvky drží odstup od bližšího rohu. */
  resized: boolean;
}

/** O kolik se smí poloha posunout, aby uhnula otvoru nebo našla odpovídající stěnu. */
const MAX_SHIFT_MM = 600;
const MAX_OPENING_MM = 1500;
/** Odstup prvku od hrany otvoru po odsunutí. */
const OPENING_GAP_MM = 60;
const SAME_PLACE_MM = 30;
const RESIZED_MM = 50;

const BOARDS: readonly CatalogItem['category'][] = ['panel', 'rack', 'alarmPanel'];

// ------------------------------------------------------------------ geometrie místnosti

interface Frame {
  angle: number;
  /** Střed obálky v natočené soustavě. */
  center: Point;
  w: number;
  h: number;
}

/** Soustava podle nejdelší strany místnosti. */
function frameOf(polygon: readonly Point[]): Frame {
  let best = { length: 0, angle: 0 };
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    const length = distance(a, b);
    // při stejné délce rozhodne menší úhel, ať je čtvercová místnost stabilní
    const raw = Math.atan2(b.y - a.y, b.x - a.x);
    const angle = raw - Math.round(raw / (Math.PI / 2)) * (Math.PI / 2);
    if (length > best.length + 1) best = { length, angle };
  });
  const turned = polygon.map((p) => rotate(p, -best.angle));
  const xs = turned.map((p) => p.x);
  const ys = turned.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return {
    angle: best.angle,
    center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
    w: x1 - x0,
    h: y1 - y0,
  };
}

const turnVector = (v: Point, turn: RoomTurn): Point => {
  const m = turn >= 4 ? { x: -v.x, y: v.y } : v;
  const q = turn % 4;
  return q === 0
    ? m
    : q === 1
      ? { x: -m.y, y: m.x }
      : q === 2
        ? { x: -m.x, y: -m.y }
        : { x: m.y, y: -m.x };
};

/** Poloha na ose: u stěn drží odstup od bližšího rohu, volné prvky drží poměr. */
function fit(v: number, from: number, to: number, free: boolean): number {
  if (Math.abs(from - to) < 1 || from === 0) return v;
  if (free || to < from * 0.6) return (v * to) / from;
  return v < 0 ? v + (from - to) / 2 : v - (from - to) / 2;
}

interface Mapping {
  point: (p: Point, free: boolean) => Point;
  vector: (v: Point) => Point;
  resized: boolean;
}

function mappingOf(s: Frame, t: Frame, turn: RoomTurn): Mapping {
  const [w, h] = turn % 2 ? [s.h, s.w] : [s.w, s.h];
  return {
    point: (p, free) => {
      const q = turnVector(sub(rotate(p, -s.angle), s.center), turn);
      const fitted = { x: fit(q.x, w, t.w, free), y: fit(q.y, h, t.h, free) };
      return rotate(add(fitted, t.center), t.angle);
    },
    vector: (v) => rotate(turnVector(rotate(v, -s.angle), turn), t.angle),
    resized: Math.abs(w - t.w) > RESIZED_MM || Math.abs(h - t.h) > RESIZED_MM,
  };
}

interface RoomOpening {
  o: Opening;
  /** Střed otvoru na líci místnosti a směr do místnosti. */
  at: Point;
  normal: Point;
  side: 'left' | 'right';
  class: 'window' | 'door';
}

const WINDOWS: readonly Opening['kind'][] = ['window'];

function roomOpenings(p: Project, floorId: Id, polygon: readonly Point[]): RoomOpening[] {
  return Object.values(p.openings).flatMap((o): RoomOpening[] => {
    const w = p.walls[o.wallId];
    if (!w || w.floorId !== floorId) return [];
    const a = p.wallNodes[w.startNode]!;
    const b = p.wallNodes[w.endNode]!;
    const u = normalize(sub(b, a));
    const axis = add(a, scale(u, o.offsetMm));
    for (const side of ['left', 'right'] as const) {
      const normal = sideNormal(u, side);
      const at = add(axis, scale(normal, w.thicknessMm / 2));
      if (pointInPolygon(add(at, scale(normal, 20)), polygon))
        return [{ o, at, normal, side, class: WINDOWS.includes(o.kind) ? 'window' : 'door' }];
    }
    return [];
  });
}

/** Otočení, při kterém sedí rozměry, obrys a hlavně dveře a okna; souměrné případy drží 0. */
function bestTurn(
  sp: readonly Point[],
  tp: readonly Point[],
  s: Frame,
  t: Frame,
  so: readonly RoomOpening[],
  to: readonly RoomOpening[],
): RoomTurn {
  let best: { turn: RoomTurn; cost: number } | null = null;
  for (const turn of ROOM_TURNS) {
    const m = mappingOf(s, t, turn);
    const [w, h] = turn % 2 ? [s.h, s.w] : [s.w, s.h];
    const miss = (at: Point, points: readonly Point[]) =>
      Math.min(3000, ...points.map((q) => distance(at, q)));
    let cost = 2 * (Math.abs(w - t.w) + Math.abs(h - t.h));
    for (const q of sp) cost += miss(m.point(q, false), tp) / sp.length;
    for (const o of so)
      cost += miss(
        m.point(o.at, false),
        to.filter((x) => x.class === o.class).map((x) => x.at),
      );
    // stejně dobré otočení: raději bez zrcadlení a bez otočení
    cost += turn >= 4 ? 40 : turn > 0 ? 20 : 0;
    if (!best || cost < best.cost - 1e-6) best = { turn, cost };
  }
  return best!.turn;
}

// ------------------------------------------------------------------ umístění

interface Unit {
  devices: Device[];
  assembly: Assembly | null;
  anchor: AnchorPlacement;
  heightMm: number | null;
}

/** Samostatné prvky a rámečky, které leží v místnosti. */
function unitsIn(p: Project, floorId: Id, polygon: readonly Point[]): Unit[] {
  const rooms = resolveFloorRooms(p, floorId).rooms;
  const inside = (pl: AnchorPlacement): boolean => {
    const pose = resolvePlacement(p, pl);
    if (!pose) return false;
    if (pl.kind === 'opening') {
      // venkovní žaluzie patří k místnosti, do které okno vede, pokud z druhé strany není jiná
      const at = (side: 'left' | 'right') => {
        const o = resolvePlacement(p, { ...pl, side })!;
        const r = (o.rotationDeg * Math.PI) / 180;
        return { x: o.x + Math.cos(r) * 20, y: o.y + Math.sin(r) * 20 };
      };
      const own = at(pl.side);
      if (pointInPolygon(own, polygon)) return true;
      return (
        pointInPolygon(at(pl.side === 'left' ? 'right' : 'left'), polygon) &&
        !rooms.some((x) => x.polygon && pointInPolygon(own, x.polygon))
      );
    }
    const a = (pose.rotationDeg * Math.PI) / 180;
    const step = pl.kind === 'free' ? 0 : 20;
    return pointInPolygon(
      { x: pose.x + Math.cos(a) * step, y: pose.y + Math.sin(a) * step },
      polygon,
    );
  };
  return [
    ...Object.values(p.devices).flatMap((d): Unit[] =>
      d.floorId === floorId && d.placement.kind !== 'assembly' && inside(d.placement)
        ? [{ devices: [d], assembly: null, anchor: d.placement, heightMm: d.heightMm }]
        : [],
    ),
    ...Object.values(p.assemblies).flatMap((a): Unit[] =>
      a.floorId === floorId && inside(a.placement)
        ? [
            {
              devices: a.members.flatMap((m) => p.devices[m] ?? []),
              assembly: a,
              anchor: a.placement,
              heightMm: a.heightMm,
            },
          ]
        : [],
    ),
  ];
}

interface Spot {
  state: RoomCopyState;
  at: Point;
  placement: AnchorPlacement | null;
  heightMm: number | null;
}

interface Target {
  p: Project;
  floorId: Id;
  polygon: readonly Point[];
  /** Obrys zdrojové místnosti. */
  source: readonly Point[];
  openings: readonly RoomOpening[];
  map: Mapping;
  turn: RoomTurn;
}

const WALL_MARGIN_MM = 20;
/** Šířka samostatného prvku pro odstup od otvoru a rohu. */
const SINGLE_WIDTH_MM = 80;

function spotOf(t: Target, u: Unit): Spot {
  const { p } = t;
  const pose = resolvePlacement(p, u.anchor)!;
  const a = (pose.rotationDeg * Math.PI) / 180;
  const normal = t.map.vector({ x: Math.cos(a), y: Math.sin(a) });
  const wanted = t.map.point(pose, u.anchor.kind === 'free');
  const miss = (state: RoomCopyState): Spot => ({
    state,
    at: wanted,
    placement: null,
    heightMm: null,
  });

  if (u.anchor.kind === 'free') {
    if (!pointInPolygon(wanted, t.polygon)) return miss('outside');
    return {
      state: 'place',
      at: wanted,
      placement: {
        kind: 'free',
        x: Math.round(wanted.x),
        y: Math.round(wanted.y),
        rotationDeg: Math.round((Math.atan2(normal.y, normal.x) * 180) / Math.PI),
      },
      heightMm: u.heightMm,
    };
  }

  if (u.anchor.kind === 'opening') {
    const from = p.openings[u.anchor.openingId]!;
    const outer = !pointInPolygon(
      add(pose, scale({ x: Math.cos(a), y: Math.sin(a) }, 20)),
      t.source,
    );
    const inward = outer ? scale(normal, -1) : normal;
    const type = WINDOWS.includes(from.kind) ? 'window' : 'door';
    let best: { to: RoomOpening; d: number } | null = null;
    for (const to of t.openings) {
      const d = distance(to.at, wanted);
      if (to.class !== type || dot(to.normal, inward) < 0.9 || d > MAX_OPENING_MM) continue;
      if (!best || d < best.d) best = { to, d };
    }
    if (!best) return miss('noOpening');
    const { to } = best;
    const side = outer ? (to.side === 'left' ? 'right' : 'left') : to.side;
    // posun od středu otvoru při pohledu z místnosti; zrcadlení ho obrátí
    const view = (u.anchor.side === 'left' ? -1 : 1) * u.anchor.alongMm * (t.turn >= 4 ? -1 : 1);
    const along = (side === 'left' ? -1 : 1) * view;
    const half = to.o.widthMm / 2;
    const top = u.heightMm === from.sillMm + from.heightMm;
    return {
      state: 'place',
      at: to.at,
      placement: {
        kind: 'opening',
        openingId: to.o.id,
        alongMm: Math.max(-half, Math.min(half, along)),
        side,
      },
      heightMm: top ? to.o.sillMm + to.o.heightMm : u.heightMm,
    };
  }

  // nejbližší strana místnosti se stejnou orientací
  let edge: { a: Point; b: Point; at: Point; d: number } | null = null;
  t.polygon.forEach((a1, i) => {
    const b1 = t.polygon[(i + 1) % t.polygon.length]!;
    const length = distance(a1, b1);
    if (length < 1) return;
    const dir = normalize(sub(b1, a1));
    if (Math.abs(dot(dir, normal)) > 0.1) return;
    const middle = add(add(a1, scale(dir, length / 2)), scale(normal, 5));
    if (!pointInPolygon(middle, t.polygon)) return;
    const hit = projectOnSegment(wanted, a1, b1);
    if (hit.distance > MAX_SHIFT_MM || (edge && hit.distance >= edge.d)) return;
    edge = { a: a1, b: b1, at: add(a1, scale(dir, hit.t * length)), d: hit.distance };
  });
  if (!edge) return miss('noWall');
  const { a: ea, b: eb, at: face } = edge as { a: Point; b: Point; at: Point };

  const width = u.assembly
    ? u.assembly.orientation === 'horizontal'
      ? u.assembly.pitchMm * u.assembly.members.length
      : u.assembly.pitchMm
    : SINGLE_WIDTH_MM;
  const snap = (q: Point) => {
    const s = snapToWallFace(p, t.floorId, add(q, scale(normal, 1)), MAX_SHIFT_MM);
    if (!s) return null;
    const r = (s.pose.rotationDeg * Math.PI) / 180;
    return dot({ x: Math.cos(r), y: Math.sin(r) }, normal) > 0.9 ? s : null;
  };
  /** Otvor, do kterého prvek v dané výšce zasahuje. */
  const blocking = (q: Point) =>
    t.openings.find((o) => {
      if (dot(o.normal, normal) < 0.9) return false;
      const dir = { x: -normal.y, y: normal.x };
      const rel = sub(q, o.at);
      if (Math.abs(dot(rel, normal)) > 50) return false;
      const h = u.heightMm;
      const clear = h !== null && (h < o.o.sillMm - 50 || h > o.o.sillMm + o.o.heightMm + 50);
      return !clear && Math.abs(dot(rel, dir)) < o.o.widthMm / 2 + width / 2;
    });
  const place = (q: Point, state: RoomCopyState): Spot | null => {
    const s = snap(q);
    return s
      ? {
          state,
          at: { x: s.pose.x, y: s.pose.y },
          placement: {
            kind: 'wall',
            wallId: s.wallId,
            offsetMm: Math.round(s.offsetMm),
            side: s.side,
          },
          heightMm: u.heightMm,
        }
      : null;
  };
  const block = blocking(face);
  if (!block) return place(face, 'place') ?? miss('noWall');
  const dir = normalize(sub(eb, ea));
  const reach = block.o.widthMm / 2 + width / 2 + OPENING_GAP_MM;
  const around = [-reach, reach]
    .map((k) => add(block.at, scale(dir, k)))
    .filter((q) => {
      const s = dot(sub(q, ea), dir);
      return (
        s >= WALL_MARGIN_MM + width / 2 &&
        s <= distance(ea, eb) - WALL_MARGIN_MM - width / 2 &&
        distance(q, face) <= MAX_SHIFT_MM &&
        !blocking(q)
      );
    })
    .sort((x, y) => distance(x, face) - distance(y, face));
  return (around[0] && place(around[0], 'moved')) ?? miss('opening');
}

// ------------------------------------------------------------------ zapojení

/** Volný kanál nebo vstup stejného druhu, přednostně na stejném přístroji. */
function freeTerminal(
  p: Project,
  from: Terminal,
  span: number,
  blind: boolean,
  itemOf: ItemOf,
): { panelDeviceId: Id; channels: number[] } | null {
  const pd = p.panelDevices[from.panelDeviceId]!;
  const item = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '');
  const same = Object.values(p.panelDevices)
    .filter(
      (x) => x.panelId === pd.panelId && x.kind === pd.kind && x.channelType === pd.channelType,
    )
    .sort(
      (a, b) =>
        Number(b.id === pd.id) - Number(a.id === pd.id) ||
        a.label.localeCompare(b.label, 'cs', { numeric: true }),
    );
  for (const x of same) {
    const free = new Set(
      outputUsage(
        p,
        x.id,
        (id) => item(id)?.category ?? null,
        (id) => ledChannelCount(item(id)),
      )
        .filter(
          (u) => !u.direct.length && !u.controllers.length && u.pair === null && u.led === null,
        )
        .map((u) => u.channel),
    );
    if (blind && pd.channelType === 'universal') {
      // žaluzie zabere celou dvojici výstupů
      const first = [...free].find((c) => c % 2 === 1 && free.has(pairedOutput(c)));
      if (first) return { panelDeviceId: x.id, channels: [from.channel % 2 ? first : first + 1] };
      continue;
    }
    if (free.size >= span) return { panelDeviceId: x.id, channels: [...free].slice(0, span) };
  }
  return null;
}

/** null = jedna z místností nemá uzavřený obrys. */
export function planRoomCopy(
  project: Project,
  opts: RoomCopyOptions,
  ctx: CommandContext,
): RoomCopyPlan | null {
  const source = project.rooms[opts.sourceId];
  const target = project.rooms[opts.targetId];
  if (!source || !target || source.id === target.id) return null;
  const sp = roomPolygon(project, source.floorId, source.id);
  const tp = roomPolygon(project, target.floorId, target.id);
  if (!sp || !tp) return null;
  const { itemOf } = opts;
  const category = (d: Device) => itemOf(d.catalogCode)?.category;
  const [sf, tf] = [frameOf(sp), frameOf(tp)];
  const openings = roomOpenings(project, target.floorId, tp);
  const turn =
    opts.turn ?? bestTurn(sp, tp, sf, tf, roomOpenings(project, source.floorId, sp), openings);
  const map = mappingOf(sf, tf, turn);

  const all = unitsIn(project, source.floorId, sp);
  const isBoard = (u: Unit) =>
    u.devices.some((d) => {
      const c = category(d);
      return (
        (c !== undefined && BOARDS.includes(c)) ||
        Object.values(project.panels).some((x) => x.deviceId === d.id)
      );
    });
  const units = all.filter((u) => !isBoard(u));
  const occupied = Object.values(project.devices)
    .filter((d) => d.floorId === target.floorId)
    .flatMap((d) => {
      const pose = resolveDevice(project, d)?.pose;
      return pose ? [{ at: { x: pose.x, y: pose.y }, category: category(d) }] : [];
    });

  let p = project;
  const commands: Command[] = [];
  const run = (c: Command) => {
    p = execute(p, c, ctx).state;
    commands.push(c);
  };

  // ---------------------------------------------------------------- prvky a rámečky
  const ids = new Map<Id, Id>();
  const groups = new Map<Id, Id>();
  const items: RoomCopyItem[] = [];
  const t: Target = {
    p: project,
    floorId: target.floorId,
    polygon: tp,
    source: sp,
    openings,
    map,
    turn,
  };
  for (const u of units) {
    let spot = spotOf(t, u);
    if (
      spot.placement &&
      occupied.some(
        (o) => distance(o.at, spot.at) <= SAME_PLACE_MM && o.category === category(u.devices[0]!),
      )
    )
      spot = { ...spot, state: 'exists', placement: null };
    items.push({ deviceIds: u.devices.map((d) => d.id), state: spot.state, at: spot.at });
    if (!spot.placement) continue;
    for (const d of u.devices) ids.set(d.id, ctx.ids.next());
    // zrcadlená místnost obrátí i pořadí ve vodorovném rámečku
    const flip = turn >= 4 && u.assembly?.orientation === 'horizontal';
    const members = flip ? [...u.devices].reverse() : u.devices;
    members.forEach((d, i) => {
      const id = ids.get(d.id)!;
      let placement = spot.placement!;
      // pořadí v rámečku určuje poloha, střed zůstane
      if (u.assembly?.orientation === 'horizontal' && placement.kind === 'wall') {
        const k = (i - (members.length - 1) / 2) * (placement.side === 'left' ? -1 : 1);
        placement = { ...placement, offsetMm: placement.offsetMm + k * 0.01 };
      }
      run(
        placeDevice({
          id,
          floorId: target.floorId,
          catalogCode: d.catalogCode,
          placement,
          mounting: d.mounting,
          heightMm: u.assembly ? u.assembly.heightMm : spot.heightMm,
          ...(d.light ? { light: d.light } : {}),
        }),
      );
      const extra = {
        ...(d.wireDepthMm != null ? { wireDepthMm: d.wireDepthMm } : {}),
        ...(d.frameDepthMm != null ? { frameDepthMm: d.frameDepthMm } : {}),
        ...(d.cableEntry ? { cableEntry: d.cableEntry } : {}),
        ...(d.led ? { led: d.led } : {}),
        ...(d.supplyW != null ? { supplyW: d.supplyW } : {}),
        ...(d.socketLoad ? { socketLoad: d.socketLoad } : {}),
      };
      if (Object.keys(extra).length) run(updateDevice({ id, ...extra }));
      if (d.installMode) run(setDeviceInstallMode({ deviceId: id, mode: d.installMode }));
    });
    if (u.assembly && members.length > 1)
      run(
        createAssembly({
          deviceIds: members.map((d) => ids.get(d.id)!),
          orientation: u.assembly.orientation,
          pitchMm: u.assembly.pitchMm,
          maxSlots: members.length,
          boxType: u.assembly.boxType,
        }),
      );
  }
  for (const [from, id] of ids) {
    const group = project.devices[from]!.lightGroupId;
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, ids.get(group) ?? ctx.ids.next());
    run(updateDevice({ id, lightGroupId: groups.get(group)! }));
  }

  // ---------------------------------------------------------------- obvody
  /** Kam vede kopie: na kopii předchozího prvku, nebo na vývod (i přes prvky mimo místnost). */
  const upstream = (
    from: Id,
  ): { device: Id } | { to: ConnectionTarget & { kind: 'panelDevice' } } | null => {
    const seen = new Set<Id>([from]);
    let c = connectionOfDevice(project, from);
    while (c) {
      if (c.to.kind === 'panelDevice') return { to: c.to };
      const next = c.to.deviceId;
      if (ids.has(next)) return { device: next };
      if (seen.has(next)) return null;
      seen.add(next);
      c = connectionOfDevice(project, next);
    }
    return null;
  };
  const circuits = new Map<string, RoomCopyCircuit>();
  const copied = [...ids.keys()];
  for (const id of copied) {
    const { terminal } = traceToPanel(project, id);
    if (!terminal) continue;
    const key = circuitKey(terminal);
    const known = circuits.get(key);
    if (known) {
      known.devices += 1;
      continue;
    }
    const mine = new Set(units.flatMap((u) => u.devices.map((d) => d.id)));
    const shared = circuitDevices(project, terminal).some((d) => !mine.has(d));
    const suggested = shared ? 'same' : 'new';
    circuits.set(key, {
      key,
      label: terminalLabel(project, terminal),
      devices: 1,
      shared,
      suggested,
      mode: opts.circuits?.[key] ?? suggested,
      full: false,
    });
  }
  /** Vývod předlohy → vývod kopie. */
  const terminals = new Map<string, ConnectionTarget & { kind: 'panelDevice' }>();
  const duplicates = new Map<Id, Id>();
  const terminalFor = (id: Id, to: ConnectionTarget & { kind: 'panelDevice' }) => {
    const key = circuitKey(to);
    const circuit = circuits.get(key);
    if (!circuit || circuit.mode === 'none') return null;
    if (circuit.mode === 'same') return to;
    const done = terminals.get(key);
    if (done) return done;
    if (circuit.full) return null;
    const pd = project.panelDevices[to.panelDeviceId]!;
    let next: ConnectionTarget & { kind: 'panelDevice' };
    if (pd.kind === 'knxActuator' || pd.kind === 'knxBinaryInput') {
      const item = itemOf(project.devices[id]!.catalogCode);
      const span = pd.kind === 'knxActuator' ? ledSpan(to, ledChannelCount(item)).length : 1;
      const free = freeTerminal(p, to, span, item?.category === 'blind', itemOf);
      if (!free) {
        circuit.full = true;
        return null;
      }
      next = {
        kind: 'panelDevice',
        panelDeviceId: free.panelDeviceId,
        channel: free.channels[0]!,
        ...(free.channels.length > 1 ? { more: free.channels.slice(1) } : {}),
      };
    } else {
      let newId = duplicates.get(pd.id);
      if (!newId) {
        newId = ctx.ids.next();
        run(duplicatePanelDevice({ id: pd.id, newId }));
        duplicates.set(pd.id, newId);
      }
      next = { kind: 'panelDevice', panelDeviceId: newId, channel: to.channel };
    }
    terminals.set(key, next);
    return next;
  };
  // nejdřív prvky přímo na vývodu, pak řetězy za nimi
  const links = copied
    .map((from) => ({ from, up: upstream(from) }))
    .sort((a, b) => Number(!!a.up && 'device' in a.up) - Number(!!b.up && 'device' in b.up));
  for (const { from, up } of links) {
    if (!up) continue;
    const own = connectionOfDevice(project, from)!;
    const key = traceToPanel(project, from).terminal;
    if (key && circuits.get(circuitKey(key))?.mode === 'none') continue;
    const to: ConnectionTarget | null =
      'device' in up ? { kind: 'device', deviceId: ids.get(up.device)! } : terminalFor(from, up.to);
    if (!to) continue;
    run(
      connectDevice({
        deviceId: ids.get(from)!,
        to,
        traveller: !!own.traveller && own.to.kind === 'device' && ids.has(own.to.deviceId),
      }),
    );
  }

  // ---------------------------------------------------------------- ovládání a KNX
  const inRoom = new Set(all.flatMap((u) => u.devices.map((d) => d.id)));
  let outsideLinks = 0;
  const controlTarget = (c: ControlTarget): ControlTarget | null => {
    if (c.kind === 'device')
      return ids.has(c.deviceId) ? { kind: 'device', deviceId: ids.get(c.deviceId)! } : null;
    if (c.kind === 'function') {
      const f = project.knxFunctions[c.functionId];
      // povel jen pro zdrojovou místnost by z kopie ovládal předlohu
      const own = f && 'scope' in f && f.scope.kind === 'room';
      return f && !own ? c : null;
    }
    const key = circuitKey(c);
    const next = terminals.get(key);
    if (next) return { kind: 'channel', panelDeviceId: next.panelDeviceId, channel: next.channel };
    return circuits.get(key)?.mode === 'same' ? c : null;
  };
  for (const l of Object.values(project.controlLinks)) {
    const controller = ids.get(l.controllerId);
    if (!controller) {
      if (
        !inRoom.has(l.controllerId) &&
        ((l.target.kind === 'device' && ids.has(l.target.deviceId)) ||
          (l.target.kind === 'channel' && terminals.has(circuitKey(l.target))))
      )
        outsideLinks += 1;
      continue;
    }
    const to = controlTarget(l.target);
    if (!to) {
      outsideLinks += 1;
      continue;
    }
    run(
      addControlLink({
        controllerId: controller,
        target: to,
        function: l.function,
        ...(l.binding ? { binding: l.binding } : {}),
        ...(l.output ? { output: l.output } : {}),
      }),
    );
  }
  for (const m of Object.values(project.busMembers)) {
    const id = m.member.kind === 'device' ? ids.get(m.member.deviceId) : undefined;
    const index = id ? freeBusIndex(p, m.lineId) : null;
    if (id && index !== null)
      run(setBusMember({ member: { kind: 'device', deviceId: id }, lineId: m.lineId, index }));
  }
  for (const f of Object.values(project.knxFunctions))
    if (f.kind === 'offDelay' && ids.has(f.deviceId))
      run(
        setKnxFunction({
          data: { kind: 'offDelay', deviceId: ids.get(f.deviceId)!, seconds: f.seconds },
        }),
      );

  return {
    turn,
    polygon: tp,
    openings: openings.map((o) => {
      const half = scale({ x: -o.normal.y, y: o.normal.x }, o.o.widthMm / 2);
      return { a: sub(o.at, half), b: add(o.at, half), class: o.class };
    }),
    existing: unitsIn(project, target.floorId, tp).flatMap((u) =>
      u.devices.flatMap((d) => resolveDevice(project, d)?.pose ?? []),
    ),
    items,
    circuits: [...circuits.values()].sort((a, b) =>
      a.label.localeCompare(b.label, 'cs', { numeric: true }),
    ),
    commands,
    ids,
    boards: all.length - units.length,
    outsideLinks,
    resized: map.resized,
  };
}
