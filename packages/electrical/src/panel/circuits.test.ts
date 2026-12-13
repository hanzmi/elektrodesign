import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoom, placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, connectDevice, createPanel } from '../connection-commands';
import type { CableRow } from '../routing/table';
import { setCircuitPhase } from '../wiring-commands';
import { circuitTable } from './circuits';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
/** Katalog s příkonem zásuvky 200 W a svítidla 40 W (testovací hodnoty, ne z normy). */
const itemOf = (code: string): CatalogItem | null => {
  const i = base.get(code);
  if (!i) return null;
  const power: Record<string, number> = { 'GEN-ZAS-1': 200, 'GEN-SV-STROP': 40 };
  return code in power && i.electrical
    ? { ...i, electrical: { ...i.electrical, powerW: power[code]! } }
    : i;
};

function setup() {
  const ids = createSeededIdGenerator(77);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'O' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const square = (x: number) => [
    { x, y: 0 },
    { x: x + 3000, y: 0 },
    { x: x + 3000, y: 3000 },
    { x, y: 3000 },
  ];
  run(
    addRoom({
      floorId,
      boundary: { kind: 'manual', polygon: square(0) },
      number: '1.01',
      name: 'Obývák',
    }),
  );
  run(
    addRoom({
      floorId,
      boundary: { kind: 'manual', polygon: square(3000) },
      number: '1.02',
      name: 'Kuchyň',
    }),
  );
  const place = (code: string, x: number, y = 1000) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const rzv = place('GEN-RZV', 100, 100);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: 'RP' }));
  const pd = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  const connect = (deviceId: Id, panelDeviceId: Id, channel = 1) =>
    run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId, channel } }));
  return {
    get p() {
      return p;
    },
    run,
    place,
    pd,
    connect,
    panelId,
  };
}

const cable = (
  circuit: string,
  deviceId: Id,
  lengthMm: number | null,
  cableType: string | null,
): CableRow => ({
  id: '',
  deviceId,
  kind: 'power',
  port: 0,
  cableType,
  from: '',
  to: '',
  circuit,
  lengthMm,
  layings: [],
  routes: [],
  status: 'route',
  findings: [],
  locked: false,
});

describe('tabulka obvodů (M5b R7)', () => {
  it('řádek na vývod: jištění, chránič, fáze, místnosti, kabel, délka, příkon a Ib', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01', { poles: 4, residualMa: 30 });
    const fa1 = s.pd('breaker', 'FA01', {
      poles: 1,
      characteristic: 'B',
      ratedCurrentA: 16,
      rcdId: fi,
    });
    s.pd('breaker', 'FA02', { poles: 3, characteristic: 'C', ratedCurrentA: 16 });
    const z1 = s.place('GEN-ZAS-1', 1000);
    const z2 = s.place('GEN-ZAS-1', 4000);
    s.connect(z1, fa1);
    s.run(connectDevice({ deviceId: z2, to: { kind: 'device', deviceId: z1 } }));
    s.run(setCircuitPhase({ panelDeviceId: fa1, phase: 'L2' }));

    const rows = circuitTable(s.p, s.panelId, {
      itemOf,
      voltageV: 230,
      cables: [
        cable('RP/FA01', z1, 5200, 'CYKY-J 3×2,5'),
        cable('RP/FA01', z2, 4100, 'CYKY-J 3×2,5'),
      ],
    });
    expect(rows.map((r) => r.circuit)).toEqual(['RP/FA01', 'RP/FA02']);
    expect(rows[0]).toMatchObject({
      panelDeviceId: fa1,
      channel: 1,
      protection: 'B16',
      poles: 1,
      rcd: 'FI01',
      phase: 'L2',
      deviceIds: [z1, z2],
      rooms: ['1.01 Obývák', '1.02 Kuchyň'],
      cableTypes: ['CYKY-J 3×2,5'],
      feederCables: ['CYKY-J 3×2,5'],
      lengthMm: 9300,
      powerW: 400,
      powerMissing: 0,
    });
    expect(rows[0]!.ibA).toBeCloseTo(400 / 230, 6);
    // prázdný 3f vývod = rezerva
    expect(rows[1]).toMatchObject({
      protection: 'C16',
      poles: 3,
      rcd: null,
      deviceIds: [],
      rooms: [],
      lengthMm: null,
      powerW: null,
      ibA: null,
    });
  });

  it('bez příkonu u některého prvku se Ib nepočítá; 3f obvod dělí třemi fázemi', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA05', { poles: 3, characteristic: 'B', ratedCurrentA: 16 });
    const sv = s.place('GEN-SV-STROP', 1000);
    const z = s.place('GEN-ZAS-1', 2000);
    s.connect(sv, fa);
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: '3f' }));
    let rows = circuitTable(s.p, s.panelId, { itemOf, voltageV: 230, cables: [] });
    expect(rows[0]).toMatchObject({ powerW: 40, powerMissing: 0 });
    expect(rows[0]!.ibA).toBeCloseTo(40 / (3 * 230), 6);

    s.run(connectDevice({ deviceId: z, to: { kind: 'device', deviceId: sv } }));
    const noPower = (code: string) => {
      const i = itemOf(code);
      return code === 'GEN-ZAS-1' && i?.electrical
        ? { ...i, electrical: { ...i.electrical, powerW: null } }
        : i;
    };
    rows = circuitTable(s.p, s.panelId, { itemOf: noPower, voltageV: 230, cables: [] });
    expect(rows[0]).toMatchObject({ powerW: 40, powerMissing: 1, ibA: null });
    // bez napětí z profilu také ne
    rows = circuitTable(s.p, s.panelId, { itemOf, voltageV: null, cables: [] });
    expect(rows[0]!.ibA).toBeNull();
  });

  it('RCBO má chránič v sobě; KNX aktor dává řádek na kanál s jištěním přes napájecí jistič', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01');
    const fa = s.pd('breaker', 'FA10', { characteristic: 'B', ratedCurrentA: 10, rcdId: fi });
    const rcbo = s.pd('rcbo', 'FA11', { characteristic: 'B', ratedCurrentA: 16 });
    const ak = s.pd('knxActuator', 'AK1', { channels: 2, supplyId: fa });
    const rows = circuitTable(s.p, s.panelId, { itemOf, voltageV: 230, cables: [] });
    expect(rows.map((r) => r.circuit)).toEqual(['RP/AK1.A', 'RP/AK1.B', 'RP/FA10', 'RP/FA11']);
    expect(rows.find((r) => r.panelDeviceId === rcbo)).toMatchObject({
      rcd: 'RCBO',
      protection: 'B16',
    });
    expect(rows.find((r) => r.circuit === 'RP/AK1.B')).toMatchObject({
      panelDeviceId: ak,
      channel: 2,
      protection: 'FA10 · B10',
      rcd: 'FI01',
    });
  });

  it('fáze obvodu z jističe (1F → fáze, 3F → 3f), jinak z jednofázového chrániče', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01', { phases: ['L2'] });
    const a = s.pd('breaker', 'FA01', { phases: ['L3'] });
    const b = s.pd('breaker', 'FA02', { phases: ['L1', 'L2', 'L3'] });
    const c = s.pd('breaker', 'FA03', { rcdId: fi });
    const d = s.pd('breaker', 'FA04', { phases: ['L1', 'L2'] });
    const rows = circuitTable(s.p, s.panelId, { itemOf, voltageV: 230, cables: [] });
    const ph = (id: Id) => rows.find((r) => r.panelDeviceId === id)?.phase;
    expect([ph(a), ph(b), ph(c), ph(d)]).toEqual(['L3', '3f', 'L2', null]);
  });
});
