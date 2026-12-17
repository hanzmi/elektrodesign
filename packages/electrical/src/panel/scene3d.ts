import { FUSE_TERMINAL, railDevices } from '../dc-fuse';
import type { Id, LinePhase, PanelDevice, PanelDeviceKind, Project } from '@ed/core';
import { previewPanelLayout } from './commands';
import { defaultModules } from './layout';
import {
  type ConductorEnd,
  INCOMING_KEY,
  MET_BAR_KEY,
  PE_BAR_KEY,
  type PlacedConductor,
  conductorNets,
  nBarKey,
  panelCombs,
  panelConductors,
  terminalKey,
} from './conductors';
import { type TreeBounds, type TreePin, planTree, treePath } from './tree';
import { type PanelWiring, terminalBodies } from './wiring';

/** Šířka jednoho modulu (TE) na DIN liště, mm – stejná jako v čelním pohledu a modelu. */
export const MODULE_MM = 17.5;

/**
 * Orientační rozměry jen pro 3D zobrazení (M7c, Q44). Model zná jen šířku přístroje v modulech;
 * výška, hloubka přístrojů, rozteč řad a okraje skříně tu nejsou hodnoty z normy ani z katalogu
 * a do žádné kontroly nevstupují. Zadané rozměry skříně (`dimensionsMm`) mají přednost.
 */
export const ILLUSTRATIVE_3D = {
  deviceHeightMm: 90,
  deviceDepthMm: 70,
  rowPitchMm: 150,
  marginMm: 50,
  /** Lišta: výška profilu a hloubka (vzdálenost od montážní desky). */
  railHeightMm: 35,
  railDepthMm: 7.5,
  /** Montážní deska od zadní stěny a volný prostor před čelem přístrojů. */
  plateOffsetMm: 10,
  frontClearanceMm: 30,
  wallMm: 2,
  /** Svorka na liště svorkovnice (šířka × výška × hloubka). */
  terminalWidthMm: 5,
  terminalHeightMm: 45,
  terminalDepthMm: 45,
  /** Rozestup souběžných vodičů v kanálu a odstup okrajových kanálů od pole lišt. */
  laneStepMm: 4,
  gutterMm: 12,
  /** Přípojnice PE, N a MET (šířka v násobcích svorky) a hloubkový odstup svazků od odboček. */
  barTerminals: 4,
  trunkOffsetMm: 5,
  /** Místo pod přístroji, než začne svazek (hřebenová propojka). */
  combClearanceMm: 16,
} as const;

export interface Scene3dEnclosure {
  w: number;
  h: number;
  d: number;
  wall: number;
  /** true = rozměry ze skříně v modelu, false = odvozené z řad × modulů. */
  dimensionsFromModel: boolean;
}

export interface Scene3dRail {
  row: number;
  /** Levý konec, svislý střed a zadní líc lišty. */
  x: number;
  y: number;
  z: number;
  length: number;
  height: number;
  depth: number;
}

export interface Scene3dDevice {
  id: Id;
  kind: PanelDeviceKind;
  label: string;
  phases: LinePhase[] | null;
  row: number;
  /** Levý dolní zadní roh kvádru a jeho rozměry, mm. */
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

export interface Scene3dDoor {
  /** Svislá osa závěsu (levá hrana čela) a rovina čela. */
  hingeX: number;
  z: number;
  w: number;
  h: number;
  thickness: number;
}

export type Point3 = [number, number, number];

export interface Scene3dTerminal {
  /** Klíč skupiny, na který se odkazují konce vodičů. */
  key: string;
  /** Skupina: `incoming` = přívod, `PE`/N přípojnice podle popisku, jinak popisek vývodu. */
  group: string;
  /** Přístroj, ke kterému skupina patří; null = přívod nebo přípojnice. */
  deviceId: Id | null;
  conductor: string;
  row: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

/** `neutral` = N mezi chrániči, svorkami a přípojnicemi; `bar` = přívod a propojky přípojnic. */
export type Scene3dWireKind = 'incoming' | 'wire' | 'supply' | 'output' | 'neutral' | 'bar' | 'bus';

export interface Scene3dWire {
  kind: Scene3dWireKind;
  /** Žíla: fáze, `BK`/`BN`, `N`, `PE`, číslo; prázdné = fáze neznámá. */
  core: string;
  /** null = z přívodních svorek nebo přípojnice. */
  from: Id | null;
  /** Cílový přístroj, u vodiče ke svorkám popisek jejich skupiny. */
  to: string;
  /** Přístroje, kterých se vodič týká (zvýraznění při výběru). */
  deviceIds: Id[];
  /** Klíče přípojnic na koncích vodiče (zvýraznění po kliknutí na přípojnici). */
  bars: string[];
  /** Pravoúhlá trasa, mm. */
  points: Point3[];
}

export interface Scene3dBusbar {
  from: Id;
  to: Id[];
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** Zuby k jednotlivým pólům v barvě fáze. */
  teeth: { core: string; deviceId: Id; x: number; y: number; w: number; h: number }[];
}

/** Popisek skupiny svorek: střed horní hrany čela. */
export interface Scene3dTerminalLabel {
  key: string;
  text: string;
  /** Přípojnice (PE, N, MET) jde vybrat kliknutím. */
  bar: boolean;
  x: number;
  y: number;
  z: number;
  /** Šířka skupiny. */
  w: number;
}

/** Popisky skupin svorek; přívod má text `incoming`, který UI nahradí podle jazyka. */
export function terminalLabels(terminals: Scene3dTerminal[]): Scene3dTerminalLabel[] {
  const groups = new Map<string, Scene3dTerminal[]>();
  for (const t of terminals) groups.set(t.key, [...(groups.get(t.key) ?? []), t]);
  return [...groups].map(([key, ts]) => {
    const x = Math.min(...ts.map((t) => t.x));
    const w = Math.max(...ts.map((t) => t.x + t.w)) - x;
    return {
      key,
      text: ts[0]!.group,
      bar: key !== INCOMING_KEY && ts[0]!.deviceId === null,
      x: x + w / 2,
      y: Math.max(...ts.map((t) => t.y + t.h)),
      z: ts[0]!.z + ts[0]!.d,
      w,
    };
  });
}

export interface PanelScene3d {
  rows: number;
  modulesPerRow: number;
  enclosure: Scene3dEnclosure;
  rails: Scene3dRail[];
  devices: Scene3dDevice[];
  door: Scene3dDoor;
  /** Lišty svorkovnice nad přístroji (index 0 = nejblíž přístrojům). */
  terminalRails: Scene3dRail[];
  terminals: Scene3dTerminal[];
  wires: Scene3dWire[];
  busbars: Scene3dBusbar[];
}

interface TermGroupIn {
  key: string;
  /** Šířka jedné svorky v násobcích běžné svorky. */
  units: number;
  group: string;
  deviceId: Id | null;
  /** Svorky zleva doprava, v každé žíly pater odshora. */
  bodies: string[][];
}

/** Rozložení skupin svorek do řad podle šířky pole; vrací polohy v mm od levého okraje pole. */
function wrapTerminals(groups: TermGroupIn[], fieldW: number) {
  const C = ILLUSTRATIVE_3D;
  const out: { g: TermGroupIn; row: number; x: number }[] = [];
  let row = 0;
  let x = 0;
  for (const g of groups) {
    const w = g.bodies.length * g.units * C.terminalWidthMm;
    if (x > 0 && x + w > fieldW) {
      row++;
      x = 0;
    }
    out.push({ g, row, x });
    x += w + C.terminalWidthMm;
  }
  return { items: out, rows: groups.length ? row + 1 : 0 };
}

/**
 * Popis 3D scény rozvaděče v mm (M7c): skříň, DIN lišty, přístroje podle `slot`, dvířka.
 * Souřadnice: počátek v levém dolním zadním rohu skříně, x doprava, y nahoru, z k čelu.
 * Bez three.js – UI scénu jen vykreslí. Řady a moduly jako v čelním pohledu (zadané, jinak
 * navržené rozložením).
 */
export function panelScene(
  project: Project,
  panelId: Id,
  wiring: PanelWiring | null = null,
): PanelScene3d {
  const panel = project.panels[panelId];
  if (!panel) throw new Error(`Rozvaděč ${panelId} neexistuje`);
  const C = ILLUSTRATIVE_3D;
  const e = panel.enclosure;
  const preview = previewPanelLayout(project, panelId);
  const rows = Math.max(1, e.rows ?? preview.rows);
  const perRow = Math.max(1, e.modulesPerRow ?? preview.modulesPerRow);
  const fieldW = perRow * MODULE_MM;
  const bar = (key: string, group: string, conductor: string): TermGroupIn => ({
    key,
    group,
    deviceId: null,
    bodies: [[conductor]],
    units: C.barTerminals,
  });
  const own = railDevices(project, panelId).filter((d) => d.slot && d.slot.row < rows);
  const onRail = new Map(own.map((d) => [d.id, d]));
  const groups: TermGroupIn[] = wiring
    ? [
        {
          key: INCOMING_KEY,
          group: 'incoming',
          deviceId: null,
          bodies: wiring.incoming.conductors.map((c) => [c]),
          units: 1,
        },
        bar(PE_BAR_KEY, 'PE', 'PE'),
        ...wiring.nBars.map((b) => bar(nBarKey(b.id), b.label, 'N')),
        ...(wiring.incoming.met ? [bar(MET_BAR_KEY, 'MET', 'MET')] : []),
        ...wiring.fuses
          .filter((f) => !f.railId || !onRail.has(f.railId))
          .map((f) => ({
            key: terminalKey(f),
            group: f.label,
            deviceId: f.panelDeviceId,
            bodies: terminalBodies(f),
            units: FUSE_TERMINAL.widthMm / C.terminalWidthMm,
          })),
        ...wiring.terminals.map((t) => ({
          key: terminalKey(t),
          group: t.label,
          deviceId: t.panelDeviceId,
          bodies: terminalBodies(t),
          units: 1,
        })),
      ]
    : [];
  const wrapped = wrapTerminals(groups, fieldW);
  const termRows = wrapped.rows;
  const fieldH = (rows + termRows) * C.rowPitchMm;
  const dims = e.dimensionsMm;
  const enclosure: Scene3dEnclosure = dims
    ? { w: dims[0], h: dims[1], d: dims[2], wall: C.wallMm, dimensionsFromModel: true }
    : {
        w: fieldW + 2 * C.marginMm,
        h: fieldH + 2 * C.marginMm,
        d: C.plateOffsetMm + C.railDepthMm + C.deviceDepthMm + C.frontClearanceMm,
        wall: C.wallMm,
        dimensionsFromModel: false,
      };
  const x0 = (enclosure.w - fieldW) / 2;
  const top = (enclosure.h + fieldH) / 2;
  const rail = (row: number, slot: number): Scene3dRail => ({
    row,
    x: x0,
    y: top - (slot + 0.5) * C.rowPitchMm,
    z: C.plateOffsetMm,
    length: fieldW,
    height: C.railHeightMm,
    depth: C.railDepthMm,
  });
  // svorkovnice nahoře: index 0 je nejníž (nejblíž přístrojům)
  const terminalRails = Array.from({ length: termRows }, (_, i) => rail(i, termRows - 1 - i));
  const rails: Scene3dRail[] = Array.from({ length: rows }, (_, row) => ({
    row,
    x: x0,
    y: top - (termRows + row + 0.5) * C.rowPitchMm,
    z: C.plateOffsetMm,
    length: fieldW,
    height: C.railHeightMm,
    depth: C.railDepthMm,
  }));
  const devices: Scene3dDevice[] = own
    .sort((a, b) => a.slot!.row - b.slot!.row || a.slot!.index - b.slot!.index)
    .map((d) => {
      const rail = rails[d.slot!.row]!;
      return {
        id: d.id,
        kind: d.kind,
        label: d.label,
        phases: d.phases,
        row: d.slot!.row,
        x: rail.x + d.slot!.index * MODULE_MM,
        y: rail.y - C.deviceHeightMm / 2,
        z: rail.z + rail.depth,
        w: Math.max(1, Math.ceil(defaultModules(d))) * MODULE_MM,
        h: C.deviceHeightMm,
        d: C.deviceDepthMm,
      };
    });
  const terminals: Scene3dTerminal[] = wrapped.items.flatMap(({ g, row, x }) => {
    const tr = terminalRails[row]!;
    return g.bodies.flatMap((tiers, i) => {
      const h = C.terminalHeightMm / tiers.length;
      const w = g.units * C.terminalWidthMm;
      return tiers.map((conductor, k) => ({
        key: g.key,
        group: g.group,
        deviceId: g.deviceId,
        conductor,
        row,
        x: x0 + x + i * w,
        y: tr.y + C.terminalHeightMm / 2 - (k + 1) * h,
        z: tr.z + tr.depth,
        w,
        h,
        d: C.terminalDepthMm,
      }));
    });
  });
  const { wires, busbars } = wiring
    ? routeWires(onRail, wiring, devices, rails, terminals, terminalRails, enclosure)
    : { wires: [], busbars: [] };
  return {
    rows,
    modulesPerRow: perRow,
    enclosure,
    rails,
    devices,
    door: { hingeX: 0, z: enclosure.d, w: enclosure.w, h: enclosure.h, thickness: C.wallMm },
    terminalRails,
    terminals,
    wires,
    busbars,
  };
}

/**
 * Pravoúhlé trasy vodičů ve stejných svazcích jako v čelním pohledu (`panelConductors`,
 * `planTree`). Řady odshora jsou lišty svorek a pod nimi řady přístrojů; kanál `c` leží nad řadou
 * `c`. Vodorovné úseky svazků leží o `trunkOffsetMm` hlouběji než svislé odbočky, takže se
 * křížící vodiče neprotínají.
 */
function routeWires(
  onRail: ReadonlyMap<Id, PanelDevice>,
  wiring: PanelWiring,
  devices: Scene3dDevice[],
  rails: Scene3dRail[],
  terminals: Scene3dTerminal[],
  terminalRails: Scene3dRail[],
  enclosure: Scene3dEnclosure,
): { wires: Scene3dWire[]; busbars: Scene3dBusbar[] } {
  const C = ILLUSTRATIVE_3D;
  const byId = new Map(devices.map((d) => [d.id, d]));
  const field = rails[0]!;
  const wz = field.z + field.depth + Math.min(C.terminalDepthMm, C.deviceDepthMm) / 2;
  const trunkZ = wz - C.trunkOffsetMm;
  // řady odshora: lišty svorek (nejvyšší index nahoře), pak přístroje; y = horní a spodní hrana
  const termRows = terminalRails.length;
  const edges = [
    ...terminalRails.map((r) => ({ y: r.y, half: C.terminalHeightMm / 2 })).reverse(),
    ...rails.map((r) => ({ y: r.y, half: C.deviceHeightMm / 2 })),
  ].map(({ y, half }) => ({ top: y + half, bottom: y - half }));

  type Pin = TreePin & { y: number };
  const pinOf = (e: ConductorEnd): Pin | null => {
    if (e.at === 'device') {
      const d = byId.get(e.deviceId);
      if (!d) return null;
      const row = termRows + d.row;
      return {
        channel: row + (e.bottom ? 1 : 0),
        side: e.bottom ? 'top' : 'bottom',
        x: d.x + e.share * d.w,
        y: e.bottom ? d.y : d.y + d.h,
      };
    }
    const group = terminals.filter((t) => t.key === e.key);
    const first = group[0];
    if (!first) return null;
    const row = termRows - 1 - first.row;
    let x: number;
    if (e.at === 'bar') x = first.x + e.share * first.w;
    else if (e.core === null) {
      const lines = group.filter((t) => /^L/.test(t.conductor));
      const of = lines.length ? lines : group;
      x = (of[0]!.x + of.at(-1)!.x + first.w) / 2;
    } else {
      const t = group.find((q) => q.conductor === e.core);
      if (!t) return null;
      // žíly pater téže svorky vedle sebe, ať se vodiče nepřekrývají
      const tiers = group.filter((q) => q.x === t.x);
      x = t.x + t.w * (0.5 + (tiers.indexOf(t) - (tiers.length - 1) / 2) * 0.28);
    }
    return { channel: row + 1, side: 'top', x, y: edges[row]!.bottom };
  };
  const placed: PlacedConductor<Pin>[] = panelConductors(
    wiring,
    devices.map((d) => onRail.get(d.id)!),
  ).flatMap((w) => {
    const start = pinOf(w.from);
    const end = pinOf(w.to);
    return start && end ? [{ ...w, start, end }] : [];
  });
  const bounds: TreeBounds = {
    left: field.x - C.gutterMm,
    right: field.x + field.length + C.gutterMm,
    step: C.laneStepMm,
    channels: edges.length + 1,
  };
  const nets = conductorNets(placed);
  const tree = planTree(nets, bounds);

  /** Rozteč stop, aby se `n` vodičů vešlo do `space`, nejvýš orientační rozestup. */
  const stepFor = (space: number, n: number) =>
    Math.min(C.laneStepMm, Math.max(0, space) / Math.max(1, n));
  const channels = Array.from({ length: bounds.channels }, (_, c) => {
    const above = edges[c - 1];
    const below = edges[c];
    const from = above
      ? above.bottom - (c > termRows ? C.combClearanceMm : C.gutterMm / 2)
      : enclosure.h - enclosure.wall - C.gutterMm / 2;
    const to = below ? below.top + C.gutterMm / 2 : enclosure.wall + C.gutterMm / 2;
    return { from, step: stepFor(from - to, tree.channelLanes[c] ?? 0) };
  });
  const laneY = (c: number, lane: number) => channels[c]!.from - (lane + 0.5) * channels[c]!.step;
  // svislé svazky mezi polem lišt a bočnicí skříně
  const margin = Math.max(0, field.x - enclosure.wall);
  const inner = Math.min(C.gutterMm, margin / 2);
  const trackX = (gutter: 'left' | 'right', track: number | null) => {
    if (track === null) return null;
    const off = inner + track * stepFor(margin - inner, tree.tracks[gutter]);
    return gutter === 'left' ? field.x - off : field.x + field.length + off;
  };

  const KIND: Record<PlacedConductor['use'], Scene3dWireKind> = {
    link: 'wire',
    output: 'output',
    rcdN: 'neutral',
    nFeed: 'neutral',
    tap: 'neutral',
    bar: 'bar',
    bus: 'bus',
    peFeed: 'bar',
  };
  const groupOf = (e: ConductorEnd) =>
    e.at === 'device' ? e.deviceId : (terminals.find((t) => t.key === e.key)?.group ?? e.key);
  const wires = placed.map((w): Scene3dWire => {
    const route = tree.routes[w.net]!;
    const tx = trackX(w.gutter, route.track);
    const mid = treePath(w.start, w.end, route, tx, laneY);
    const path = [{ x: w.start.x, y: w.start.y }, ...mid, { x: w.end.x, y: w.end.y }];
    const points: Point3[] = [[path[0]!.x, path[0]!.y, wz]];
    const push = (p: Point3) => {
      const last = points.at(-1)!;
      if (p.some((v, i) => Math.abs(v - last[i]!) > 1e-6)) points.push(p);
    };
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      const z = Math.abs(a.x - b.x) > 1e-6 ? trunkZ : wz;
      push([a.x, a.y, z]);
      push([b.x, b.y, z]);
    }
    push([path.at(-1)!.x, path.at(-1)!.y, wz]);
    return {
      kind: w.link
        ? w.link.from === null
          ? 'incoming'
          : w.link.kind === 'supply' || w.link.kind === 'dc' || w.link.kind === 'dcParallel'
            ? 'supply'
            : 'wire'
        : KIND[w.use],
      core: w.core,
      from: w.from.at === 'device' ? w.from.deviceId : null,
      to: groupOf(w.to),
      deviceIds: w.ids.filter((id): id is Id => id !== null),
      bars: [w.from, w.to].flatMap((e) => (e.at === 'bar' ? [e.key] : [])),
      points,
    };
  });

  const busbars = panelCombs(
    wiring,
    devices.map((d) => onRail.get(d.id)!),
  ).map(({ from, to, teeth }): Scene3dBusbar => {
    const rcd = byId.get(from.id)!;
    const at = teeth.map((q) => {
      const d = byId.get(q.deviceId)!;
      return { core: q.core, deviceId: q.deviceId, x: d.x + q.share * d.w - 1.5 };
    });
    const x = Math.min(...at.map((q) => q.x)) - 3;
    return {
      from: from.id,
      to: to.map((d) => d.id),
      x,
      y: rcd.y - 10,
      z: wz - 5,
      w: Math.max(...at.map((q) => q.x + 3)) + 3 - x,
      h: 6,
      d: 10,
      teeth: at.map((q) => ({ ...q, y: rcd.y - 4, w: 3, h: 4 })),
    };
  });
  return { wires, busbars };
}

/** Poloha svislé řezné roviny pro posuvník 0–1 (0 = bez řezu); odřízne vše vlevo od ní. */
export function sectionX(scene: PanelScene3d, t: number): number {
  return Math.min(1, Math.max(0, t)) * scene.enclosure.w;
}
