import type { Command, Id, Project } from '@ed/core';
import {
  removeDevice,
  removeEquipment,
  removeOpening,
  removeProtection,
  removeRoom,
  removeRouteEdge,
  removeRouteNode,
  removeWall,
  splitAssembly,
} from '@ed/geometry';
import { removeRackDevice } from '@ed/lowvoltage';
import { removeUnit } from '@ed/services';
import { removePanelDevice } from './connection-commands';

const REMOVE = {
  wall: removeWall,
  opening: removeOpening,
  room: removeRoom,
  zone: removeProtection,
  equipment: removeEquipment,
  device: removeDevice,
  /** Rámeček se rozpojí, jeho přístroje zůstanou. */
  assembly: splitAssembly,
  routeNode: removeRouteNode,
  routeEdge: removeRouteEdge,
  unit: removeUnit,
  panelDevice: removePanelDevice,
  rackDevice: removeRackDevice,
} as const;
export type DeletableKind = keyof typeof REMOVE;
export interface DeleteTarget {
  kind: DeletableKind;
  id: Id;
}
export const isDeletable = (kind: string): kind is DeletableKind => Object.hasOwn(REMOVE, kind);

export interface Deletion {
  commands: Command[];
  /** Druh příkazu; název kroku v historii. */
  label: string;
  /** Vybrané objekty, které drží zámek jejich nebo toho, co by zmizelo s nimi. */
  locked: Id[];
  /** Přístroje v rozvaděčích a racích, které zmizí se svou skříní. */
  contents: number;
}

/**
 * Smazání objektů jako jeden krok. Stejné pro klávesu Delete, tlačítko i místní nabídku; zamčené
 * se nesmaže, dokud ho uživatel neodemkne.
 */
export function deletionOf(p: Project, targets: readonly DeleteTarget[]): Deletion {
  const all = [...new Map(targets.map((x) => [x.id, x])).values()].filter((x) => exists(p, x));
  let contents = 0;
  const locked = all.filter((x) => {
    const inside = x.kind === 'device' ? cabinet(p, x.id) : [];
    contents += inside.filter((y) => y.device).length;
    return own(p, x).some((e) => e?.locked) || inside.some((y) => y.locked);
  });
  return {
    commands: all.map((x) => REMOVE[x.kind]({ id: x.id })),
    label: all[0] ? REMOVE[all[0].kind]({ id: all[0].id }).type : '',
    locked: locked.map((x) => x.id),
    contents,
  };
}

/** Rozvaděč nebo rack ve skříni prvku a jejich přístroje. */
function cabinet(p: Project, deviceId: Id) {
  const mark = (device: boolean) => (x: { locked: boolean }) => ({ locked: x.locked, device });
  const panels = Object.values(p.panels).filter((x) => x.deviceId === deviceId);
  const racks = Object.values(p.racks).filter((x) => x.deviceId === deviceId);
  return [
    ...[...panels, ...racks].map(mark(false)),
    ...Object.values(p.panelDevices)
      .filter((x) => panels.some((y) => y.id === x.panelId))
      .map(mark(true)),
    ...Object.values(p.rackDevices)
      .filter((x) => racks.some((y) => y.id === x.rackId))
      .map(mark(true)),
  ];
}

const exists = (p: Project, x: DeleteTarget) => !!own(p, x)[0];

/** Objekt a to, co se jeho smazáním ztratí nebo změní. */
function own(p: Project, { kind, id }: DeleteTarget): ({ locked: boolean } | undefined)[] {
  switch (kind) {
    case 'wall':
      return [p.walls[id], ...Object.values(p.openings).filter((o) => o.wallId === id)];
    case 'opening':
      return [p.openings[id]];
    case 'room':
      return [p.rooms[id]];
    case 'zone':
      return [p.protectionZones[id]];
    case 'equipment':
      return [p.equipment[id]];
    case 'device':
      return [p.devices[id]];
    case 'assembly':
      return [p.assemblies[id]];
    case 'routeNode':
      return [
        p.routeNodes[id],
        ...Object.values(p.routeEdges).filter((e) => e.a === id || e.b === id),
      ];
    case 'routeEdge':
      return [p.routeEdges[id]];
    case 'unit':
      return [p.units[id]];
    case 'panelDevice': {
      const x = p.panelDevices[id];
      return [x, x && p.panels[x.panelId]];
    }
    case 'rackDevice': {
      const x = p.rackDevices[id];
      return [x, x && p.racks[x.rackId]];
    }
  }
}
