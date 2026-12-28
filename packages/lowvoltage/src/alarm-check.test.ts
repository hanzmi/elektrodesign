import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addOpening, addRoom, addWalls, placeDevice, updateWall } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { setAlarmLink, setAlarmUnit } from './alarm';
import { alarmOpenings, alarmPower } from './alarm-check';

const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
/** Prvky s odběrem jako z listu výrobce. */
const spec = (code: string, base: string, alarm: object): [string, CatalogItem] => {
  const item = items.get(base)!;
  return [
    code,
    {
      ...item,
      code,
      lowVoltage: { ...item.lowVoltage!, alarm: { ...item.lowVoltage!.alarm, ...alarm } },
    },
  ];
};
const all = new Map([
  ...items,
  spec('PIR-10', 'GEN-EZS-PIR', { standbyMa: 10, alarmMa: 12 }),
  spec('EX-20', 'GEN-EZS-EXP', { standbyMa: 20, alarmMa: 20 }),
]);
const itemOf = (code: string) => all.get(code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(103);
  let p: Project = createProject({ name: 'EZS' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const place = (
    catalogCode: string,
    placement: Parameters<typeof placeDevice>[0]['placement'],
  ) => {
    const id = ids.next();
    run(placeDevice({ id, floorId, catalogCode, placement, mounting: 'wall', heightMm: 300 }));
    return id;
  };
  const at = (code: string, x: number, y = 1000) =>
    place(code, { kind: 'free', x, y, rotationDeg: 0 });
  const panel = ids.next();
  return { ids, run, floorId, place, at, panel, project: () => p };
}

describe('otvory bez čidla', () => {
  it('kontakt, nezapojený kontakt, KNX, čidlo v místnosti a nic; vnitřní dveře se nepočítají', () => {
    const s = setup();
    const { run, ids, floorId } = s;
    const wall = (points: [number, number][], closed: boolean, type: 'exterior' | 'partition') =>
      run(
        addWalls({
          floorId,
          points: points.map(([x, y]) => ({ x, y })),
          closed,
          thicknessMm: 200,
          type,
        }),
      );
    wall([[0, 0], [10000, 0], [10000, 4000], [0, 4000]], true, 'exterior'); // prettier-ignore
    wall([[5000, 0], [5000, 4000]], false, 'partition'); // prettier-ignore
    for (const [from, to] of [
      [100, 4900],
      [5100, 9900],
    ] as const)
      // prettier-ignore
      run(addRoom({
        floorId,
        boundary: {
          kind: 'manual',
          polygon: [{ x: from, y: 100 }, { x: to, y: 100 }, { x: to, y: 3900 }, { x: from, y: 3900 }],
        },
      }));
    const walls = Object.values(s.project().walls);
    const south = walls[0]!.id;
    const inner = walls.find((w) => w.type === 'partition')!.id;
    const opening = (wallId: Id, offsetMm: number, kind: 'window' | 'door', code: string) => {
      const id = ids.next();
      run(
        addOpening({ id, wallId, kind, offsetMm, widthMm: 900, heightMm: 1500, sillMm: 0, code }),
      );
      return id;
    };
    const o1 = opening(south, 1000, 'window', 'o1');
    const o2 = opening(south, 2200, 'window', 'o2');
    const o3 = opening(south, 3400, 'door', 'o3');
    opening(south, 7500, 'window', 'o4');
    opening(inner, 2000, 'door', 'd1');
    const on = (code: string, openingId: Id) =>
      s.place(code, { kind: 'opening', openingId, alongMm: 0, side: 'left' });
    const contact = on('GEN-EZS-MK', o1);
    on('GEN-EZS-MK', o2);
    on('GEN-OKNO-KONTAKT', o3);
    run(setAlarmUnit({ id: s.panel, deviceId: s.at('GEN-EZS-UST', 1000), label: 'EZS1', inputs: 8 })); // prettier-ignore
    run(setAlarmLink({ deviceId: contact, unitId: s.panel, input: 0 }));
    const cover = () =>
      Object.fromEntries(alarmOpenings(s.project(), itemOf).map((o) => [o.code, o.cover]));
    expect(cover()).toEqual({ o1: 'contact', o2: 'contactUnlinked', o3: 'knx', o4: 'none' });
    const pir = s.at('GEN-EZS-PIR', 7500);
    expect(cover()['o4']).toBe('none');
    run(setAlarmLink({ deviceId: pir, unitId: s.panel, input: 1 }));
    expect(cover()['o4']).toBe('room');
    // obvod nakreslený výchozím typem stěny se počítá také
    run(updateWall({ id: south, type: 'partition' }));
    expect(Object.keys(cover()).sort()).toEqual(['o1', 'o2', 'o3', 'o4']);
  });
});

describe('odběr a výdrž baterie', () => {
  const options = { itemOf, backupHours: null, usablePct: null };

  it('sečte prvky podle zdroje, bezdrátové vynechá a chybějící vypíše', () => {
    const s = setup();
    const [ex1, ex2] = [s.ids.next(), s.ids.next()];
    const unit = (f: Parameters<typeof setAlarmUnit>[0]) => s.run(setAlarmUnit(f));
    unit({ id: s.panel, deviceId: s.at('GEN-EZS-UST', 0), label: 'EZS1', inputs: 8, standbyMa: 90, supplyMa: 150, batteryAh: 2.6 }); // prettier-ignore
    unit({ id: ex1, deviceId: s.at('EX-20', 1000), panelId: s.panel, label: 'EX1', inputs: 8 });
    unit({ id: ex2, deviceId: s.at('EX-20', 2000), panelId: s.panel, label: 'EX2', inputs: 8, supplyMa: 500 }); // prettier-ignore
    const link = (code: string, unitId: Id, f: object = { input: 0 }) => {
      const id = s.ids.next();
      s.run(setAlarmLink({ id, deviceId: s.at(code, 3000), unitId, ...f }));
      return id;
    };
    link('PIR-10', s.panel);
    link('PIR-10', ex1);
    link('PIR-10', ex2);
    link('GEN-EZS-MK', s.panel, { input: 1 });
    link('GEN-EZS-PIR', s.panel, { connection: 'wireless' });
    const [e2, e1] = alarmPower(s.project(), options);
    expect(e1).toMatchObject({
      label: 'EZS1',
      supply: { status: 'ok', needMa: 134, haveMa: 150, missing: [] },
      battery: { status: 'unknown', standbyMa: 130, hours: null, needAh: null, lastsHours: null },
    });
    expect(e2).toMatchObject({ label: 'EX2', battery: { standbyMa: 30 } });
    const siren = link('GEN-EZS-SIR', s.panel, { connection: 'output' });
    expect(alarmPower(s.project(), options)[1]!.supply).toMatchObject({
      status: 'unknown',
      missing: ['Siréna EZS'],
    });
    // odběr zadaný u prvku; prokázané překročení platí i s chybějícím klidovým odběrem
    s.run(setAlarmLink({ id: siren, alarmMa: 250 }));
    expect(alarmPower(s.project(), options)[1]).toMatchObject({
      supply: { status: 'over', needMa: 384 },
      battery: { missing: ['Siréna EZS'] },
    });
  });

  it('baterie proti listu JABLOTRON: 12 V / 18 Ah, 105 mA vlastní a 1100 mA odběr na 12 h', () => {
    const s = setup();
    s.run(setAlarmUnit({ id: s.panel, deviceId: s.at('GEN-EZS-UST', 0), label: 'EZS1', standbyMa: 1205, batteryAh: 18, backupHours: 12 })); // prettier-ignore
    const battery = (usablePct: number | null) =>
      alarmPower(s.project(), { ...options, usablePct })[0]!.battery;
    // bez využitelného podílu nejde vyhovění potvrdit
    expect(battery(null)).toMatchObject({ status: 'unknown', needAh: 14.46, lastsHours: null });
    expect(battery(81)).toMatchObject({ status: 'ok' });
    expect(battery(80)).toMatchObject({ status: 'over' });
    expect(battery(100).lastsHours).toBeCloseTo(14.94, 1);
  });
});
