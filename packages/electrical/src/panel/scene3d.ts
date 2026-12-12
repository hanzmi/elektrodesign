import type { Id, PanelDeviceKind, Project } from '@ed/core';
import { previewPanelLayout } from './commands';
import { defaultModules } from './layout';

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

export interface PanelScene3d {
  rows: number;
  modulesPerRow: number;
  enclosure: Scene3dEnclosure;
  rails: Scene3dRail[];
  devices: Scene3dDevice[];
  door: Scene3dDoor;
}

/**
 * Popis 3D scény rozvaděče v mm (M7c): skříň, DIN lišty, přístroje podle `slot`, dvířka.
 * Souřadnice: počátek v levém dolním zadním rohu skříně, x doprava, y nahoru, z k čelu.
 * Bez three.js – UI scénu jen vykreslí. Řady a moduly jako v čelním pohledu (zadané, jinak
 * navržené rozložením).
 */
export function panelScene(project: Project, panelId: Id): PanelScene3d {
  const panel = project.panels[panelId];
  if (!panel) throw new Error(`Rozvaděč ${panelId} neexistuje`);
  const C = ILLUSTRATIVE_3D;
  const e = panel.enclosure;
  const preview = previewPanelLayout(project, panelId);
  const rows = Math.max(1, e.rows ?? preview.rows);
  const perRow = Math.max(1, e.modulesPerRow ?? preview.modulesPerRow);
  const fieldW = perRow * MODULE_MM;
  const fieldH = rows * C.rowPitchMm;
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
  const rails: Scene3dRail[] = Array.from({ length: rows }, (_, row) => ({
    row,
    x: x0,
    y: top - (row + 0.5) * C.rowPitchMm,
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
        row: d.slot!.row,
        x: rail.x + d.slot!.index * MODULE_MM,
        y: rail.y - C.deviceHeightMm / 2,
        z: rail.z + rail.depth,
        w: Math.max(1, Math.ceil(defaultModules(d))) * MODULE_MM,
        h: C.deviceHeightMm,
        d: C.deviceDepthMm,
      };
    });
  return {
    rows,
    modulesPerRow: perRow,
    enclosure,
    rails,
    devices,
    door: { hingeX: 0, z: enclosure.d, w: enclosure.w, h: enclosure.h, thickness: C.wallMm },
  };
}

/** Poloha svislé řezné roviny pro posuvník 0–1 (0 = bez řezu); odřízne vše vlevo od ní. */
export function sectionX(scene: PanelScene3d, t: number): number {
  return Math.min(1, Math.max(0, t)) * scene.enclosure.w;
}
