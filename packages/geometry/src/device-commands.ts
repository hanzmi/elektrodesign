import {
  type AnchorPlacement,
  type Assembly,
  type CatalogItemSnapshot,
  type CommandContext,
  type Device,
  type DeviceMounting,
  type Id,
  type Origin,
  type Project,
  type ReviewState,
  CommandError,
  defineCommand,
  removeDeviceLinks,
} from '@ed/core';
import type { Draft } from 'immer';
import { alongOf, memberPose, resolveDevice, resolvePlacement, sideNormal } from './devices';
import { floorWalls } from './plan';
import { pointInPolygon } from './polygon';
import { detectRooms } from './rooms';
import { add, distance, normalize, scale, sub } from './vec2';

/** Příkazy prvků a rámečků (M2). Ruční úprava (actor=user) přepne prvek na origin=manual. */

type D = Draft<Project>;

const originFor = (ctx: CommandContext, explicit?: Origin): Origin =>
  explicit ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

const touch = (e: { origin: Origin; review?: ReviewState | null }, ctx: CommandContext) => {
  if (ctx.actor !== 'user') return;
  e.origin = 'manual';
  if (e.review === 'pending') e.review = 'accepted';
};

function deviceOf(d: D, id: Id): Draft<Device> {
  const v = d.devices[id];
  if (!v) throw new CommandError(`Prvek ${id} neexistuje.`);
  return v;
}

function assemblyOf(d: D, id: Id): Draft<Assembly> {
  const a = d.assemblies[id];
  if (!a) throw new CommandError(`Rámeček ${id} neexistuje.`);
  return a;
}

/** Kotva musí odkazovat na stěnu/otvor stejného podlaží a ležet na délce stěny. */
function checkAnchor(d: D, floorId: Id, pl: AnchorPlacement): void {
  if (pl.kind === 'free') return;
  const wallId = pl.kind === 'wall' ? pl.wallId : d.openings[pl.openingId]?.wallId;
  if (pl.kind === 'opening' && !wallId) throw new CommandError(`Otvor ${pl.openingId} neexistuje.`);
  const w = wallId ? d.walls[wallId] : undefined;
  if (!w) throw new CommandError(`Stěna ${String(wallId)} neexistuje.`);
  if (w.floorId !== floorId)
    throw new CommandError('Prvek lze umístit jen na stěnu svého podlaží.');
  const len = distance(d.wallNodes[w.startNode]!, d.wallNodes[w.endNode]!);
  const s = pl.kind === 'wall' ? pl.offsetMm : d.openings[pl.openingId]!.offsetMm + pl.alongMm;
  if (s < -0.5 || s > len + 0.5) throw new CommandError('Prvek leží mimo délku stěny.');
}

// ---------------------------------------------------------------- prvky

export interface PlaceDevicePayload {
  floorId: Id;
  catalogCode: string;
  placement: AnchorPlacement;
  mounting: DeviceMounting;
  heightMm: number | null;
  label?: string;
  origin?: Origin;
  confidence?: number | null;
  reason?: string | null;
  review?: ReviewState | null;
  light?: Device['light'];
  id?: Id;
}

function checkLight(d: D, light: NonNullable<Device['light']>): void {
  if (
    ![light.watts, light.lumens, light.beamDeg].every((x) => Number.isFinite(x) && x > 0) ||
    (light.warmShare !== undefined && !(light.warmShare >= 0 && light.warmShare <= 1)) ||
    light.beamDeg < 5 ||
    light.beamDeg > 180 ||
    (light.diffuserPct !== undefined && !(light.diffuserPct >= 1 && light.diffuserPct <= 100))
  )
    throw new CommandError('Zadejte kladný příkon, světelný tok a úhel 5 až 180°.');
  for (const k of [light.colorK, light.warmK, light.coolK])
    if (k !== undefined && !(k >= 1000 && k <= 20_000))
      throw new CommandError('Teplota chromatičnosti musí být 1 000 až 20 000 K.');
  if (light.warmK !== undefined && light.coolK !== undefined && light.warmK >= light.coolK)
    throw new CommandError('Teplý kanál musí mít nižší teplotu než studený.');
  if (light.channelLimitW && light.channelLimitW.length !== 2)
    throw new CommandError('Zadejte mez teplého i studeného kanálu.');
  for (const w of [light.limitW, ...(light.channelLimitW ?? [])])
    if (w !== undefined && !(Number.isFinite(w) && w > 0))
      throw new CommandError('Mez výkonu musí být kladná.');
  if (light.photometryId && !d.photometries[light.photometryId])
    throw new CommandError('Křivka svítivosti neexistuje.');
}

function insertDevice(d: D, p: PlaceDevicePayload, ctx: CommandContext): Id {
  if (!d.floors[p.floorId]) throw new CommandError(`Podlaží ${p.floorId} neexistuje.`);
  if (p.catalogCode.trim() === '') throw new CommandError('Prvek potřebuje kód katalogu.');
  checkAnchor(d, p.floorId, p.placement);
  if (p.light) checkLight(d, p.light);
  const id = p.id ?? ctx.ids.next();
  if (d.devices[id]) throw new CommandError(`Prvek ${id} už existuje.`);
  d.devices[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    floorId: p.floorId,
    catalogCode: p.catalogCode,
    placement: structuredClone(p.placement),
    mounting: p.mounting,
    heightMm: p.heightMm,
    label: p.label ?? '',
    installMode: null,
    confidence: p.confidence ?? null,
    reason: p.reason ?? null,
    review: p.review ?? null,
    ...(p.light ? { light: structuredClone(p.light) } : {}),
  };
  return id;
}

/** Vložení prvku z katalogu (C3, C4): jedno zpět. */
export const placeDevice = defineCommand<PlaceDevicePayload>('device.place', (d, p, ctx) => {
  insertDevice(d, p, ctx);
});

/** Přesun prvku (i navázání na okno nebo stěnu). Člen rámečku se posouvá s rámečkem. */
export const moveDevice = defineCommand<{ id: Id; placement: AnchorPlacement }>(
  'device.move',
  (d, { id, placement }, ctx) => {
    const v = deviceOf(d, id);
    checkAnchor(d, v.floorId, placement);
    // člen rámečku se posunem z rámečku vyjme (ostatní zůstanou na místě)
    detachMember(d, v);
    v.placement = structuredClone(placement);
    touch(v, ctx);
  },
);

export const updateDevice = defineCommand<{
  id: Id;
  catalogCode?: string;
  wireDepthMm?: number | null;
  frameDepthMm?: number | null;
  cableEntry?: Device['cableEntry'];
  lightGroupId?: Id | null;
  light?: Device['light'];
  led?: Device['led'];
  supplyW?: number | null;
  socketLoad?: Device['socketLoad'];
  mounting?: DeviceMounting;
  heightMm?: number | null;
  label?: string;
}>('device.update', (d, { id, ...c }, ctx) => {
  const v = deviceOf(d, id);
  if (c.catalogCode !== undefined && c.catalogCode.trim() === '') {
    throw new CommandError('Prvek potřebuje kód katalogu.');
  }
  for (const x of [
    c.led?.profile?.stickM,
    c.led?.wattsPerM,
    c.led?.lengthM,
    ...(c.led?.colorWattsPerM ?? []),
  ])
    if (x != null && !(x > 0))
      throw new CommandError('Spotřeba na metr i délka pásku musí být kladné číslo.');
  if (c.light) checkLight(d, c.light);
  if (c.supplyW != null && !(c.supplyW > 0))
    throw new CommandError('Výkon zdroje musí být kladné číslo.');
  if (c.cableEntry !== undefined && v.placement.kind === 'assembly') {
    const frame = assemblyOf(d, v.placement.assemblyId);
    if (frame.placement.kind === 'wall')
      for (const member of frame.members) {
        if (member === id) continue;
        const other = deviceOf(d, member);
        other.cableEntry = c.cableEntry;
        touch(other, ctx);
      }
  }
  Object.assign(v, c);
  touch(v, ctx);
});

/** Smazání prvku; rámeček s jediným zbylým členem se rozpustí. */
export const removeDevice = defineCommand<{ id: Id }>('device.remove', (d, { id }) => {
  detachMember(d, deviceOf(d, id));
  removeDeviceLinks(d, id);
  delete d.devices[id];
});

/** Zámek a původ mění jen uživatel. */
export const setDeviceFlags = defineCommand<{ id: Id; locked?: boolean; origin?: Origin }>(
  'device.setFlags',
  (d, { id, locked, origin }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Zámek a původ mění jen uživatel.');
    const v = deviceOf(d, id);
    if (locked !== undefined) v.locked = locked;
    if (origin !== undefined) v.origin = origin;
  },
);

// ---------------------------------------------------------------- rámečky

/** Kotva člena po vyjmutí z rámečku: na stěně posun podél osy, jinak volně. */
function memberAnchor(d: D, a: Draft<Assembly>, index: number): AnchorPlacement {
  const pl = a.placement;
  const k = index - (a.members.length - 1) / 2;
  const shift = a.orientation === 'horizontal' ? k * a.pitchMm : 0;
  if (pl.kind === 'wall' || pl.kind === 'opening') {
    const sign = pl.side === 'left' ? -1 : 1;
    // podél osy stěny: směr „zleva doprava“ z místnosti je na pravé straně +u, na levé −u
    return pl.kind === 'wall'
      ? { ...pl, offsetMm: pl.offsetMm + sign * shift }
      : { ...pl, alongMm: pl.alongMm + sign * shift };
  }
  const base = resolvePlacement(d as Project, pl)!;
  const { pose } = memberPose(base, a, index);
  return { kind: 'free', x: pose.x, y: pose.y, rotationDeg: pose.rotationDeg };
}

function memberHeight(a: Draft<Assembly>, index: number): number | null {
  if (a.orientation !== 'vertical' || a.heightMm === null) return a.heightMm;
  return a.heightMm - (index - (a.members.length - 1) / 2) * a.pitchMm;
}

function dissolve(d: D, a: Draft<Assembly>): void {
  a.members.forEach((m, i) => {
    const v = d.devices[m];
    if (!v) return;
    v.placement = memberAnchor(d, a, i);
    v.heightMm = memberHeight(a, i);
  });
  delete d.assemblies[a.id];
}

/** Poloha a výška člena jako samostatného prvku (pro udržení na místě při změně rámečku). */
type MemberState = { pl: AnchorPlacement; h: number | null };
const memberState = (d: D, a: Draft<Assembly>, index: number): MemberState => ({
  pl: memberAnchor(d, a, index),
  h: memberHeight(a, index),
});

/** Nastaví kotvu (a výšku) rámečku tak, aby člen na pozici `index` byl ve stavu `st`. */
function reanchor(d: D, a: Draft<Assembly>, index: number, st: MemberState): void {
  const k = index - (a.members.length - 1) / 2;
  if (a.orientation === 'vertical') {
    a.placement = { ...st.pl };
    a.heightMm = st.h === null ? null : st.h + k * a.pitchMm;
    return;
  }
  a.heightMm = st.h;
  const shift = k * a.pitchMm;
  const pl = st.pl;
  if (pl.kind === 'wall' || pl.kind === 'opening') {
    const sign = pl.side === 'left' ? -1 : 1;
    a.placement =
      pl.kind === 'wall'
        ? { ...pl, offsetMm: pl.offsetMm - sign * shift }
        : { ...pl, alongMm: pl.alongMm - sign * shift };
    return;
  }
  const c = sub(pl, scale(alongOf(pl.rotationDeg), shift));
  a.placement = { kind: 'free', x: c.x, y: c.y, rotationDeg: pl.rotationDeg };
}

/**
 * Vyjme prvek z rámečku a nechá ho na jeho místě. Zbylí členové zůstanou na místě (první
 * zbylý drží polohu, za vyjmutým se mezera zavře); s jediným zbylým se rámeček rozpustí.
 */
function detachMember(d: D, v: Draft<Device>): void {
  if (v.placement.kind !== 'assembly') return;
  const a = assemblyOf(d, v.placement.assemblyId);
  if (a.members.length <= 2) {
    dissolve(d, a);
    return;
  }
  const i = a.members.indexOf(v.id);
  const ref = i === 0 ? 1 : 0;
  const refId = a.members[ref]!;
  const st = memberState(d, a, ref);
  const own = memberState(d, a, i);
  a.members = a.members.filter((m) => m !== v.id);
  reanchor(d, a, a.members.indexOf(refId), st);
  v.placement = own.pl;
  v.heightMm = own.h;
}

export interface CreateAssemblyPayload {
  deviceIds: Id[];
  orientation: Assembly['orientation'];
  pitchMm: number;
  /** Nejvíc míst v rámečku (z řady v katalogu). */
  maxSlots?: number;
  boxType?: string | null;
  id?: Id;
}

/**
 * Složí 2–5 prvků do rámečku (C5). Kotva rámečku: střed prvků (na stěně průměr poloh podél
 * osy), výška prvního prvku. Pořadí členů: na stěně zleva doprava při pohledu z místnosti.
 */
export const createAssembly = defineCommand<CreateAssemblyPayload>(
  'assembly.create',
  (d, p, ctx) => {
    const ids = [...new Set(p.deviceIds)];
    if (ids.length < 2) throw new CommandError('Rámeček potřebuje aspoň dva prvky.');
    if (ids.length > (p.maxSlots ?? 5))
      throw new CommandError('Do rámečku se tolik prvků nevejde.');
    if (!(p.pitchMm > 0)) throw new CommandError('Rozteč rámečku musí být kladná.');
    const devs = ids.map((id) => deviceOf(d, id));
    const floorId = devs[0]!.floorId;
    for (const v of devs) {
      if (v.floorId !== floorId)
        throw new CommandError('Prvky rámečku musí být na jednom podlaží.');
      if (v.placement.kind === 'assembly') throw new CommandError('Prvek už je v rámečku.');
    }
    const pls = devs.map((v) => v.placement as AnchorPlacement);
    const first = pls[0]!;
    let placement: AnchorPlacement;
    let order = devs;
    if (first.kind === 'wall') {
      const same = pls.every(
        (x) => x.kind === 'wall' && x.wallId === first.wallId && x.side === first.side,
      );
      if (!same) throw new CommandError('Prvky rámečku musí být na stejném líci stěny.');
      const offs = pls.map((x) => (x as typeof first).offsetMm);
      const sign = first.side === 'left' ? -1 : 1;
      order = [...devs].sort(
        (u, v) =>
          sign * ((u.placement as typeof first).offsetMm - (v.placement as typeof first).offsetMm),
      );
      placement = { ...first, offsetMm: offs.reduce((s, x) => s + x, 0) / offs.length };
    } else {
      if (pls.some((x) => x.kind !== 'free')) {
        throw new CommandError('Prvky u okna nebo volné prvky nelze míchat se stěnovými.');
      }
      const poses = devs.map((v) => resolveDevice(d as Project, v)!.pose);
      const c = scale(
        poses.reduce((s, x) => add(s, x), { x: 0, y: 0 }),
        1 / poses.length,
      );
      placement = { kind: 'free', x: c.x, y: c.y, rotationDeg: poses[0]!.rotationDeg };
    }
    const id = p.id ?? ctx.ids.next();
    d.assemblies[id] = {
      id,
      origin: originFor(ctx),
      locked: false,
      floorId,
      placement,
      orientation: p.orientation,
      members: order.map((v) => v.id),
      heightMm: devs[0]!.heightMm,
      pitchMm: p.pitchMm,
      boxType: p.boxType ?? null,
    };
    for (const v of devs) {
      v.placement = { kind: 'assembly', assemblyId: id };
      touch(v, ctx);
    }
  },
);

export const moveAssembly = defineCommand<{ id: Id; placement: AnchorPlacement }>(
  'assembly.move',
  (d, { id, placement }, ctx) => {
    const a = assemblyOf(d, id);
    checkAnchor(d, a.floorId, placement);
    a.placement = structuredClone(placement);
    if (ctx.actor === 'user') a.origin = 'manual';
  },
);

export const updateAssembly = defineCommand<{
  id: Id;
  orientation?: Assembly['orientation'];
  heightMm?: number | null;
  pitchMm?: number;
  boxType?: string | null;
  members?: Id[];
}>('assembly.update', (d, { id, ...c }, ctx) => {
  const a = assemblyOf(d, id);
  if (c.pitchMm !== undefined && !(c.pitchMm > 0)) {
    throw new CommandError('Rozteč rámečku musí být kladná.');
  }
  if (c.members) {
    const same =
      c.members.length === a.members.length && c.members.every((m) => a.members.includes(m));
    if (!same) throw new CommandError('Pořadí členů musí obsahovat právě členy rámečku.');
  }
  Object.assign(a, c);
  if (ctx.actor === 'user') a.origin = 'manual';
});

/** Rozloží rámeček: prvky zůstanou na svých místech jako samostatné. */
export const splitAssembly = defineCommand<{ id: Id }>('assembly.split', (d, { id }) => {
  dissolve(d, assemblyOf(d, id));
});

/**
 * Přidá prvek do rámečku přetažením (jako v plánovačích výrobců): cílem je samostatný prvek na
 * stěně (vznikne 2× rámeček) nebo rámeček či jeho člen. `index` je pořadí v cílovém rámečku
 * bez přidávaného prvku (0 = před první). Stávající prvky zůstanou na místě; prvek z jiného
 * rámečku se z něj vyjme, v rámci stejného rámečku se jen přeřadí.
 */
export const joinFrame = defineCommand<{
  deviceId: Id;
  targetId: Id;
  index: number;
  /** Rozteč nového rámečku (u existujícího se nemění). */
  pitchMm: number;
  /** Orientace nového rámečku (výchozí vodorovně). */
  orientation?: Assembly['orientation'];
  maxSlots?: number;
}>('assembly.join', (d, p, ctx) => {
  const v = deviceOf(d, p.deviceId);
  const target = d.assemblies[p.targetId];
  const tDev = target ? null : deviceOf(d, p.targetId);
  const a =
    target ??
    (tDev!.placement.kind === 'assembly' ? assemblyOf(d, tDev!.placement.assemblyId) : null);
  if (tDev?.id === v.id) throw new CommandError('Prvek nelze přidat sám k sobě.');
  const floorId = a ? a.floorId : tDev!.floorId;
  if (floorId !== v.floorId) throw new CommandError('Rámeček musí být na jednom podlaží.');
  const max = p.maxSlots ?? 5;

  if (a) {
    if (v.placement.kind === 'assembly' && v.placement.assemblyId === a.id) {
      // přeřazení: počet ani kotva se nemění
      const rest = a.members.filter((m) => m !== v.id);
      rest.splice(Math.max(0, Math.min(p.index, rest.length)), 0, v.id);
      a.members = rest;
    } else {
      if (a.members.length + 1 > max) throw new CommandError('Do rámečku se tolik prvků nevejde.');
      detachMember(d, v);
      const refId = a.members[0]!;
      const st = memberState(d, a, 0);
      a.members.splice(Math.max(0, Math.min(p.index, a.members.length)), 0, v.id);
      reanchor(d, a, a.members.indexOf(refId), st);
      v.placement = { kind: 'assembly', assemblyId: a.id };
    }
    if (ctx.actor === 'user') a.origin = 'manual';
    touch(v, ctx);
    return;
  }

  const t = tDev!;
  if (t.placement.kind !== 'wall') throw new CommandError('Rámeček lze složit jen na stěně.');
  if (max < 2) throw new CommandError('Do rámečku se tolik prvků nevejde.');
  if (!(p.pitchMm > 0)) throw new CommandError('Rozteč rámečku musí být kladná.');
  detachMember(d, v);
  const st: MemberState = { pl: { ...t.placement }, h: t.heightMm };
  const id = ctx.ids.next();
  const asm: Draft<Assembly> = {
    id,
    origin: originFor(ctx),
    locked: false,
    floorId,
    placement: st.pl,
    orientation: p.orientation ?? 'horizontal',
    members: p.index <= 0 ? [v.id, t.id] : [t.id, v.id],
    heightMm: t.heightMm,
    pitchMm: p.pitchMm,
    boxType: null,
  };
  d.assemblies[id] = asm;
  reanchor(d, d.assemblies[id]!, p.index <= 0 ? 1 : 0, st);
  for (const m of [t, v]) {
    m.placement = { kind: 'assembly', assemblyId: id };
    touch(m, ctx);
  }
});

// ---------------------------------------------------------------- žaluzie z oken

/** Strana stěny do místnosti (vnitřní líc); u příčky mezi místnostmi pravá. */
function interiorSide(project: Project, wallId: Id, offsetMm: number): 'left' | 'right' {
  const w = project.walls[wallId]!;
  const a = project.wallNodes[w.startNode]!;
  const b = project.wallNodes[w.endNode]!;
  const u = normalize(sub(b, a));
  const at = add(a, scale(u, offsetMm));
  const rooms = detectRooms(floorWalls(project, w.floorId)).rooms;
  const inside = (side: 'left' | 'right') => {
    const probe = add(at, scale(sideNormal(u, side), w.thicknessMm / 2 + 200));
    return rooms.some((r) => pointInPolygon(probe, r.clearPolygon));
  };
  if (inside('right')) return 'right';
  return inside('left') ? 'left' : 'right';
}

/**
 * Návrh motorů žaluzií z kódů r.xx u oken (C7, SPEC Modul 1 krok 7): prvek u okna na vnitřním
 * líci, výška nad oknem (parapet + výška okna), ke kontrole. Okno, u kterého už prvek s tímto
 * kódem katalogu je, se přeskočí – opakovaný návrh nic nezdvojí ani nepřepíše.
 */
export const proposeBlinds = defineCommand<{
  floorId: Id;
  catalogCode: string;
  /** Text důvodu podle kódu žaluzie (UI ho dodá přeložený); bez něj JSON s kódem. */
  reasons?: Record<string, string>;
}>('device.proposeBlinds', (d, { floorId, catalogCode, reasons }, ctx) => {
  if (!d.floors[floorId]) throw new CommandError(`Podlaží ${floorId} neexistuje.`);
  const has = new Set(
    Object.values(d.devices).flatMap((v) =>
      v.catalogCode === catalogCode && v.placement.kind === 'opening'
        ? [v.placement.openingId]
        : [],
    ),
  );
  const openings = Object.values(d.openings)
    .filter((o) => o.blindCode && d.walls[o.wallId]?.floorId === floorId && !has.has(o.id))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
  for (const o of openings) {
    insertDevice(
      d,
      {
        floorId,
        catalogCode,
        placement: {
          kind: 'opening',
          openingId: o.id,
          alongMm: 0,
          side: interiorSide(d as Project, o.wallId, o.offsetMm),
        },
        mounting: 'wall',
        heightMm: o.sillMm + o.heightMm,
        label: o.blindCode!,
        origin: 'auto',
        confidence: 0.9,
        reason:
          reasons?.[o.blindCode!] ?? JSON.stringify({ entity: 'blind', blindCode: o.blindCode }),
        review: 'pending',
      },
      ctx,
    );
  }
});

// ---------------------------------------------------------------- vlastní položky katalogu

/** Uloží (nebo nahradí podle kódu) vlastní katalogové položky v projektu (M2 Q4). */
export const saveCatalogItems = defineCommand<{ items: CatalogItemSnapshot[] }>(
  'catalog.saveItems',
  (d, { items }) => {
    for (const item of items) {
      const copy = structuredClone(item);
      const i = d.catalogItems.findIndex((x) => x.code === item.code);
      if (i >= 0) d.catalogItems[i] = copy;
      else d.catalogItems.push(copy);
    }
  },
);

export const updatePlacementDefaults = defineCommand<{
  heightsMm?: Record<string, number | null>;
  boxType?: string | null;
  drywallBoxType?: string | null;
}>('project.updatePlacementDefaults', (d, c) => {
  if (c.heightsMm) Object.assign(d.placementDefaults.heightsMm, c.heightsMm);
  if (c.boxType !== undefined) d.placementDefaults.boxType = c.boxType;
  if (c.drywallBoxType !== undefined) d.placementDefaults.drywallBoxType = c.drywallBoxType;
});
