import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, createPanel } from '../connection-commands';
import { movePanelDevice, updateEnclosure } from './commands';
import { ILLUSTRATIVE_3D, MODULE_MM, panelScene, sectionX } from './scene3d';

function setup() {
  const ids = createSeededIdGenerator(5);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'Dům' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const dev = ids.next();
  run(
    placeDevice({
      id: dev,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-RZV',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 1500,
    }),
  );
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: dev, label: 'RP' }));
  const pd = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, place: true, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
    patchEnclosure(e: Partial<Project['panels'][Id]['enclosure']>) {
      const panel = p.panels[panelId]!;
      p = {
        ...p,
        panels: { ...p.panels, [panelId]: { ...panel, enclosure: { ...panel.enclosure, ...e } } },
      };
    },
    panelId,
    pd,
  };
}

const C = ILLUSTRATIVE_3D;

describe('panelScene – 3D scéna rozvaděče (M7c)', () => {
  it('skříň bez zadaných rozměrů se odvodí z řad × modulů a orientačních konstant', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.rows).toBe(2);
    expect(sc.modulesPerRow).toBe(12);
    expect(sc.enclosure.dimensionsFromModel).toBe(false);
    expect(sc.enclosure.w).toBeCloseTo(12 * MODULE_MM + 2 * C.marginMm);
    expect(sc.enclosure.h).toBeCloseTo(2 * C.rowPitchMm + 2 * C.marginMm);
    expect(sc.enclosure.d).toBeGreaterThan(C.deviceDepthMm);
    expect(sc.rails).toHaveLength(2);
    // lišty jsou vodorovně vycentrované a horní řada je nahoře
    expect(sc.rails[0]!.y).toBeGreaterThan(sc.rails[1]!.y);
    expect(sc.rails[0]!.x).toBeCloseTo((sc.enclosure.w - 12 * MODULE_MM) / 2);
    expect(sc.rails[0]!.length).toBeCloseTo(12 * MODULE_MM);
  });

  it('zadané rozměry skříně (dimensionsMm) mají přednost', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 3, modulesPerRow: 18 }));
    s.patchEnclosure({ dimensionsMm: [600, 750, 140] });
    const sc = panelScene(s.p, s.panelId);
    expect(sc.enclosure).toMatchObject({ w: 600, h: 750, d: 140, dimensionsFromModel: true });
    expect(sc.rails[0]!.x).toBeCloseTo((600 - 18 * MODULE_MM) / 2);
    // pole řad je svisle vycentrované
    const mid = (sc.rails[0]!.y + sc.rails[2]!.y) / 2;
    expect(mid).toBeCloseTo(375);
  });

  it('přístroj stojí na liště podle slotu; šířka = moduly × 17,5 mm', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const fi = s.pd('rcd', 'FI1', { poles: 4 });
    const fa = s.pd('breaker', 'FA1', { poles: 1, rcdId: fi });
    s.run(movePanelDevice({ id: fa, row: 1, index: 5 }));
    const sc = panelScene(s.p, s.panelId);
    const box = sc.devices.find((d) => d.id === fa)!;
    const rail = sc.rails[1]!;
    expect(box).toMatchObject({ kind: 'breaker', label: 'FA1', row: 1 });
    expect(box.w).toBeCloseTo(MODULE_MM);
    expect(box.x).toBeCloseTo(rail.x + 5 * MODULE_MM);
    expect(box.h).toBeCloseTo(C.deviceHeightMm);
    expect(box.d).toBeCloseTo(C.deviceDepthMm);
    // svisle na střed lišty, zezadu opřený o lištu
    expect(box.y + box.h / 2).toBeCloseTo(rail.y);
    expect(box.z).toBeCloseTo(rail.z + rail.depth);
    const rcd = sc.devices.find((d) => d.id === fi)!;
    expect(rcd.w).toBeCloseTo(4 * MODULE_MM);
  });

  it('nerozmístěné přístroje a přístroje mimo řady se do scény nedají', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const a = s.pd('breaker', 'FA1', { poles: 1 });
    s.run(addPanelDevice({ id: 'x' as Id, panelId: s.panelId, kind: 'breaker', label: 'FA2' }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.devices.map((d) => d.id)).toEqual([a]);
  });

  it('dvířka kryjí čelo skříně a otáčejí se kolem levé hrany', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.door).toMatchObject({
      hingeX: 0,
      z: sc.enclosure.d,
      w: sc.enclosure.w,
      h: sc.enclosure.h,
    });
  });

  it('řez: 0 = bez řezu, 1 = celá šířka; mimo rozsah se ořízne', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sectionX(sc, 0)).toBe(0);
    expect(sectionX(sc, 0.5)).toBeCloseTo(sc.enclosure.w / 2);
    expect(sectionX(sc, 2)).toBeCloseTo(sc.enclosure.w);
    expect(sectionX(sc, -1)).toBe(0);
  });

  it('neznámý rozvaděč vyhodí chybu', () => {
    const s = setup();
    expect(() => panelScene(s.p, 'nope' as Id)).toThrow();
  });
});
