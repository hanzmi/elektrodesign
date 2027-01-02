import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoutePath, addWalls, moveDevice, moveWallNode, placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableLocked } from '../cable-commands';
import { addPanelDevice, connectDevice, createPanel } from '../connection-commands';
import { projectFindings } from '../project-findings';
import { cableTable, currentPath, proposeRoutes, routeCable } from './index';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };
const CODES = ['frozenMoved', 'farFromRoute', 'routeUnused', 'routeOffWall'];

/** Místnost 8 × 3 m, rozvaděč vlevo nahoře a dvě zásuvky na horní stěně, vše na jednom obvodu. */
function house() {
  const ids = createSeededIdGenerator(5);
  let p: Project = createProject({ name: 'T' }, ids);
  const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 8000, y: 0 },
        { x: 8000, y: 3000 },
        { x: 0, y: 3000 },
      ],
      closed: true,
      thicknessMm: 100,
    }),
  );
  const [top, , bottom] = Object.values(p.walls);
  const place = (code: string, offsetMm: number, heightMm: number): Id => {
    const id = ids.next();
    const placement = { kind: 'wall' as const, wallId: top!.id, offsetMm, side: 'right' as const };
    run(placeDevice({ id, floorId, catalogCode: code, placement, mounting: 'wall', heightMm }));
    return id;
  };
  const panelId = ids.next();
  const box = place('GEN-RZV', 1000, 1500);
  run(createPanel({ id: panelId, deviceId: box, label: 'R' }));
  const fa = ids.next();
  run(addPanelDevice({ id: fa, panelId, kind: 'breaker', label: 'F1' }));
  const [near, far] = [place('GEN-ZAS-1', 3000, 300), place('GEN-ZAS-1', 7000, 300)];
  run(
    connectDevice({ deviceId: near, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
  );
  run(connectDevice({ deviceId: far, to: { kind: 'device', deviceId: near } }));
  return {
    run,
    floorId,
    box,
    near,
    far,
    top: top!,
    get p() {
      return p;
    },
    route: () => {
      for (const c of proposeRoutes(p, { ...opts, ids, routesOnly: true }).commands)
        run(c, 'automation');
    },
    move: (id: Id, offsetMm: number, wallId = top!.id) =>
      run(moveDevice({ id, placement: { kind: 'wall', wallId, offsetMm, side: 'right' } })),
    bottom: bottom!,
    stale: () =>
      projectFindings(p, opts, cableTable(p, opts).rows)
        .filter((f) => CODES.includes(f.code))
        .map((f) => [f.code, f.entity.kind === 'device' ? f.entity.id : f.params['m']]),
  };
}

describe('trasy neplatné po posunutí', () => {
  it('hotový návrh nic nehlásí a malý posun také ne', () => {
    const h = house();
    h.route();
    expect(h.stale()).toEqual([]);
    h.move(h.far, 7200);
    expect(h.stale()).toEqual([]);
  });

  it('po přiblížení zásuvky zbude konec trasy, nový návrh ho uklidí', () => {
    const h = house();
    h.route();
    h.move(h.far, 5000);
    expect(h.stale()).toEqual([['routeUnused', '2,0']]);
    h.route();
    expect(h.stale()).toEqual([]);
  });

  it('zásuvka odsunutá od konce trasy se ohlásí a opraví ji nový návrh', () => {
    const h = house();
    h.route();
    h.move(h.far, 4000, h.bottom.id);
    const found = h.stale();
    expect(found).toContainEqual(['farFromRoute', h.far]);
    expect(found.some(([code]) => code === 'routeUnused')).toBe(true);
    h.route();
    expect(h.stale()).toEqual([]);
  });

  it('zamčený kabel pozná posun prvku i rozvaděče, návrat na místo ho zase uklidní', () => {
    const h = house();
    h.route();
    const c = routeCable(h.p, opts, h.near, 'power')!;
    h.run(
      setCableLocked({
        deviceId: h.near,
        kind: 'power',
        locked: true,
        frozen: { points: c.points, edgeIds: c.edgeIds, lengthMm: c.pathMm + c.stubMm },
      }),
    );
    expect(h.stale()).toEqual([]);
    h.move(h.near, 3400);
    expect(h.stale()).toEqual([['frozenMoved', h.near]]);
    const frozen = currentPath(h.p, opts, h.near, 'power')!;
    const saved = h.run(setCableLocked({ deviceId: h.near, kind: 'power', locked: true, frozen }));
    expect(frozen.lengthMm).toBeCloseTo(c.pathMm + c.stubMm + 400, 0);
    expect(cableTable(saved, opts).rows.flatMap((x) => x.findings)).not.toContain('frozenMoved');
    h.move(h.near, 3000);
    expect(h.stale()).toEqual([['frozenMoved', h.near]]);
    h.move(h.near, 3400);
    expect(h.stale()).toEqual([]);
    h.move(h.box, 1400);
    expect(h.stale()).toContainEqual(['frozenMoved', h.near]);
  });

  it('trasa po stěně, která se odsunula, zůstane viset', () => {
    const h = house();
    const points = [
      { x: 1000, y: 0 },
      { x: 7000, y: 0 },
    ];
    h.run(addRoutePath({ floorId: h.floorId, points, laying: 'wallChase', zMm: 300 }));
    // souběžná podlahová trasa se stěnou nesouvisí
    h.run(addRoutePath({ floorId: h.floorId, points, laying: 'floorConduit', zMm: 0 }));
    expect(h.stale()).toEqual([]);
    for (const id of [h.top.startNode, h.top.endNode])
      h.run(moveWallNode({ id, x: h.p.wallNodes[id]!.x, y: -500 }));
    expect(h.stale()).toEqual([['routeOffWall', undefined]]);
  });

  it('nepoužitou trasu nakreslenou uživatelem nehlásí', () => {
    const h = house();
    const points = [
      { x: 1000, y: 1500 },
      { x: 7000, y: 1500 },
    ];
    h.run(addRoutePath({ floorId: h.floorId, points, laying: 'floorConduit', zMm: 0 }));
    expect(h.stale()).toEqual([]);
  });
});
