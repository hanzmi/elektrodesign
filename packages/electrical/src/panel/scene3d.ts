import type { Id, LinePhase, PanelDeviceKind, Project } from '@ed/core';
import { previewPanelLayout } from './commands';
import { defaultModules } from './layout';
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

export type Scene3dWireKind = 'incoming' | 'wire' | 'supply' | 'output';

export interface Scene3dWire {
  kind: Scene3dWireKind;
  /** null = z přívodních svorek. */
  from: Id | null;
  /** Cílový přístroj, u vývodu popisek skupiny svorek. */
  to: string;
  /** Přístroje, kterých se vodič týká (zvýraznění při výběru). */
  deviceIds: Id[];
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
    const w = g.bodies.length * C.terminalWidthMm;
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
  const groups: TermGroupIn[] = wiring
    ? [
        { group: 'incoming', deviceId: null, bodies: wiring.incoming.conductors.map((c) => [c]) },
        { group: 'PE', deviceId: null, bodies: [['PE']] },
        ...wiring.nBars.map((b) => ({ group: b.label, deviceId: null, bodies: [['N']] })),
        ...wiring.terminals.map((t) => ({
          group: t.label,
          deviceId: t.panelDeviceId,
          bodies: t.block === 'lnpe' ? terminalBodies(t) : t.conductors.map((c) => [c]),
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
  const devices: Scene3dDevice[] = Object.values(project.panelDevices)
    .filter((d) => d.panelId === panelId && d.slot && d.slot.row < rows)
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
      return tiers.map((conductor, k) => ({
        group: g.group,
        deviceId: g.deviceId,
        conductor,
        row,
        x: x0 + x + i * C.terminalWidthMm,
        y: tr.y + C.terminalHeightMm / 2 - (k + 1) * h,
        z: tr.z + tr.depth,
        w: C.terminalWidthMm,
        h,
        d: C.terminalDepthMm,
      }));
    });
  });
  const { wires, busbars } = wiring
    ? routeWires(wiring, devices, rails, terminals, terminalRails)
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
 * Pravoúhlé trasy vodičů jako v čelním pohledu: z přístroje svisle do kanálu mezi řadami,
 * kanálem vodorovně, do jiné řady okrajovým kanálem vlevo (napájení) nebo vpravo (vývody ke
 * svorkám). Jističe a RCBO jsou napájené zespodu, ostatní přístroje shora; vývod je nahoře.
 */
function routeWires(
  wiring: PanelWiring,
  devices: Scene3dDevice[],
  rails: Scene3dRail[],
  terminals: Scene3dTerminal[],
  terminalRails: Scene3dRail[],
): { wires: Scene3dWire[]; busbars: Scene3dBusbar[] } {
  const C = ILLUSTRATIVE_3D;
  const byId = new Map(devices.map((d) => [d.id, d]));
  const field = rails[0]!;
  const wz = field.z + field.depth + Math.min(C.terminalDepthMm, C.deviceDepthMm) / 2;
  const gap = C.rowPitchMm - C.deviceHeightMm;
  const off = (k: number) => ((k % 5) - 2) * C.laneStepMm;
  const laneAbove = (row: number, k: number) =>
    rails[row]!.y + C.deviceHeightMm / 2 + gap / 2 + off(k);
  const laneBelow = (row: number, k: number) =>
    rails[row]!.y - C.deviceHeightMm / 2 - gap / 2 + off(k);
  const termLane = (row: number, k: number) =>
    row === 0
      ? laneAbove(0, k)
      : terminalRails[row]!.y -
        C.terminalHeightMm / 2 -
        (C.rowPitchMm - C.terminalHeightMm) / 2 +
        off(k);
  const leftGutter = (k: number) => field.x - C.gutterMm - (k % 4) * C.laneStepMm;
  const rightGutter = (k: number) => field.x + field.length + C.gutterMm + (k % 4) * C.laneStepMm;
  const inBottom = (d: Scene3dDevice) => d.kind === 'breaker' || d.kind === 'rcbo';
  const port = (d: Scene3dDevice, bottom: boolean, k: number): Point3 => [
    d.x + d.w / 2 + (k % 3) * 2 - 2,
    bottom ? d.y : d.y + d.h,
    wz,
  ];
  const lane = (d: Scene3dDevice, bottom: boolean, k: number) =>
    bottom ? laneBelow(d.row, k) : laneAbove(d.row, k);
  const at = (x: number, y: number): Point3 => [x, y, wz];

  const wires: Scene3dWire[] = [];
  const rcdTargets = new Map<Id, Id[]>();
  wiring.links.forEach((l, k) => {
    const to = byId.get(l.to);
    if (!to) return;
    if (l.kind === 'busbar') {
      if (l.from && byId.has(l.from))
        rcdTargets.set(l.from, [...(rcdTargets.get(l.from) ?? []), l.to]);
      return;
    }
    const tb = inBottom(to);
    const tp = port(to, tb, k);
    const tl = lane(to, tb, k);
    if (l.from === null) {
      const inc = terminals.filter((t) => t.group === 'incoming');
      // jednofázový přístroj se zadanou fází z její svorky, jinak z první fázové
      const phase = to.phases?.length === 1 ? to.phases[0] : null;
      const src =
        (phase && inc.find((t) => t.conductor === phase)) ||
        inc.find((t) => /^L/.test(t.conductor)) ||
        inc[0];
      if (!src) return;
      const sx = src.x + src.w / 2;
      const lt = termLane(0, k);
      const pts: Point3[] =
        to.row === 0 && !tb
          ? [at(sx, src.y), at(sx, lt), at(tp[0], lt), tp]
          : [
              at(sx, src.y),
              at(sx, lt),
              at(leftGutter(k), lt),
              at(leftGutter(k), tl),
              at(tp[0], tl),
              tp,
            ];
      wires.push({ kind: 'incoming', from: null, to: l.to, deviceIds: [l.to], points: pts });
      return;
    }
    const from = byId.get(l.from);
    if (!from) return;
    const fb = !inBottom(from);
    const fp = port(from, fb, k);
    const fl = lane(from, fb, k);
    const pts: Point3[] =
      from.row === to.row && fb === tb
        ? [fp, at(fp[0], fl), at(tp[0], fl), tp]
        : [fp, at(fp[0], fl), at(leftGutter(k), fl), at(leftGutter(k), tl), at(tp[0], tl), tp];
    wires.push({ kind: l.kind, from: l.from, to: l.to, deviceIds: [l.from, l.to], points: pts });
  });

  const base = wiring.links.length;
  wiring.terminals.forEach((g, i) => {
    const k = base + i;
    const dev = byId.get(g.panelDeviceId);
    const group = terminals.filter((t) => t.group === g.label && t.deviceId === g.panelDeviceId);
    const term = group.find((t) => /^L/.test(t.conductor)) ?? group[0];
    if (!dev || !term) return;
    const fp = port(dev, false, k);
    const fl = laneAbove(dev.row, k);
    const tx = term.x + term.w / 2;
    const tl = termLane(term.row, k);
    const pts: Point3[] =
      dev.row === 0 && term.row === 0
        ? [fp, at(fp[0], tl), at(tx, tl), at(tx, term.y)]
        : [
            fp,
            at(fp[0], fl),
            at(rightGutter(k), fl),
            at(rightGutter(k), tl),
            at(tx, tl),
            at(tx, term.y),
          ];
    wires.push({ kind: 'output', from: dev.id, to: g.label, deviceIds: [dev.id], points: pts });
  });

  const busbars: Scene3dBusbar[] = [...rcdTargets].map(([rcdId, to]) => {
    const rcd = byId.get(rcdId)!;
    const right = Math.max(...to.map((id) => byId.get(id)!).map((d) => d.x + d.w));
    return {
      from: rcdId,
      to,
      x: rcd.x,
      y: rcd.y - 10,
      z: wz - 5,
      w: right - rcd.x,
      h: 6,
      d: 10,
    };
  });
  return { wires, busbars };
}
/** Poloha svislé řezné roviny pro posuvník 0–1 (0 = bez řezu); odřízne vše vlevo od ní. */
export function sectionX(scene: PanelScene3d, t: number): number {
  return Math.min(1, Math.max(0, t)) * scene.enclosure.w;
}
