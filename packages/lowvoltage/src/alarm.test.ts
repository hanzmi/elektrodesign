import { ALARM_SENSORS, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  type AlarmLinkInput,
  type AlarmUnitInput,
  type AlarmZoneInput,
  alarmReport,
  freeInputs,
  proposeAlarm,
  removeAlarmLink,
  removeAlarmPartition,
  removeAlarmUnit,
  removeAlarmZone,
  setAlarmLink,
  setAlarmPartition,
  setAlarmUnit,
  setAlarmZone,
} from './alarm';
import { isLvSymbol } from './symbols';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(102);
  let p: Project = createProject({ name: 'EZS' }, ids);
  const run = (c: Parameters<typeof execute>[1], actor: CommandContext['actor'] = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP' }));
  const place = (catalogCode: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const made =
    <T extends { id?: Id | undefined }>(set: (f: T) => Parameters<typeof execute>[1]) =>
    (f: T) => {
      const id = f.id ?? ids.next();
      run(set({ ...f, id }));
      return id;
    };
  const unit = made<AlarmUnitInput>(setAlarmUnit);
  const zone = made<AlarmZoneInput>(setAlarmZone);
  const link = made<AlarmLinkInput>(setAlarmLink);
  const partition = made(setAlarmPartition);
  const panelDevice = place('GEN-EZS-UST', 0);
  const panel = unit({ deviceId: panelDevice, label: 'EZS1', inputs: 4 });
  const report = () => alarmReport(p, itemOf);
  return { ids, run, place, unit, zone, link, partition, panel, panelDevice, report, project: () => p }; // prettier-ignore
}

describe('EZS: ústředna, zóny a zapojení', () => {
  it('čidlo na vstupu, tamper na vlastním vstupu, obsazenost a rozsah', () => {
    const s = setup();
    const [a, b] = [s.place('GEN-EZS-PIR', 1000), s.place('GEN-EZS-MK', 2000)];
    const zone = s.zone({ panelId: s.panel, number: 1, name: 'Chodba' });
    s.link({ deviceId: a, unitId: s.panel, input: 0, tamper: 'separate', tamperInput: 1, zoneId: zone }); // prettier-ignore
    expect(freeInputs(s.project(), s.panel)).toEqual([2, 3]);
    expect(() => s.link({ deviceId: b, unitId: s.panel, input: 1 })).toThrow('obsazený');
    expect(() => s.link({ deviceId: b, unitId: s.panel, input: 4 })).toThrow('nemá');
    expect(() => s.link({ deviceId: b, unitId: s.panel })).toThrow('Vyberte vstup');
    expect(() => s.link({ deviceId: a, unitId: s.panel, input: 3 })).toThrow('zapojený');
    expect(() => s.unit({ id: s.panel, inputs: 1 })).toThrow('obsazený vstup');
    s.link({ deviceId: b, unitId: s.panel, input: 2 });
    const report = s.report();
    expect(report.units[0]).toMatchObject({ usedInputs: 3, devices: 2 });
    expect(report.links.map((l) => l.issues)).toEqual([[], ['noZone', 'noTamper']]);
  });

  it('expandér a sběrnice: řetěz, smyčka, vyřazení ze středu', () => {
    const s = setup();
    const ex = s.place('GEN-EZS-EXP', 1000);
    const [k1, k2] = [s.place('GEN-EZS-KL', 2000), s.place('GEN-EZS-KL', 3000)];
    const exp = s.unit({ deviceId: ex, panelId: s.panel, label: 'EX1', inputs: 8 });
    const l1 = s.link({ deviceId: k1, unitId: s.panel, connection: 'bus', afterDeviceId: ex });
    const l2 = s.link({ deviceId: k2, unitId: s.panel, connection: 'bus', afterDeviceId: k1 });
    expect(() => s.unit({ id: exp, afterDeviceId: k2 })).toThrow('smyčku');
    expect(() => s.link({ id: l1, afterDeviceId: s.panelDevice })).toThrow('není');
    expect(() => s.unit({ deviceId: k1, label: 'X', panelId: exp })).toThrow('expandér, ne');
    s.link({ id: l2, locked: true });
    expect(() => s.run(removeAlarmLink({ id: l1 }))).toThrow('zamčená');
    s.link({ id: l2, locked: false });
    s.run(removeAlarmLink({ id: l1 }));
    expect(s.project().alarmLinks[l2]!.afterDeviceId).toBe(ex);
    s.run(removeDevice({ id: ex }));
    expect(s.project().alarmUnits[exp]).toBeUndefined();
    expect(s.project().alarmLinks[l2]!.afterDeviceId).toBeNull();
  });

  it('zóny a podsystémy: čísla, typ podle čidla, vazba KNX a mazání', () => {
    const s = setup();
    const part = s.partition({ panelId: s.panel, number: 1, name: 'Dům' });
    const z1 = s.zone({ panelId: s.panel, number: 1, name: 'A', partitionIds: [part] });
    const z2 = s.zone({ panelId: s.panel, number: 1, name: 'B', knxAddress: '1/2/3' });
    const link = s.link({ deviceId: s.place('GEN-EZS-MK', 1), unitId: s.panel, input: 0, tamper: 'loop', zoneId: z1 }); // prettier-ignore
    const issues = () => Object.fromEntries(s.report().zones.map((x) => [x.name, x.issues]));
    expect(issues()).toEqual({
      A: ['duplicateNumber'],
      B: ['duplicateNumber', 'emptyZone', 'noPartition', 'knxMissing'],
    });
    expect(() => s.zone({ id: z2, knxAddress: '1-2-3' })).toThrow('1/2/3');
    expect(() => s.run(removeAlarmPartition({ id: part }))).toThrow('má zóny');
    expect(() => s.run(removeAlarmZone({ id: z1 }))).toThrow('má čidla');
    expect(() => s.run(removeAlarmUnit({ id: s.panel }))).toThrow('se používá');
    s.link({ id: link, zoneId: null });
    s.run(removeAlarmZone({ id: z1 }));
    s.run(removeDevice({ id: s.panelDevice }));
    const p = s.project();
    for (const k of ['alarmUnits', 'alarmZones', 'alarmPartitions', 'alarmLinks'] as const)
      expect(p[k]).toEqual({});
  });

  it('návrh zapojí jen nezapojené: vstupy, sběrnice, výstup a přetečení', () => {
    const s = setup();
    s.unit({ id: s.panel, inputs: 2 });
    const own = s.place('GEN-EZS-MK', 500);
    const manual = s.link({ deviceId: own, unitId: s.panel, input: 1, tamper: 'loop' });
    const near = s.place('GEN-EZS-PIR', 1000);
    s.place('GEN-EZS-MK', 9000);
    const [far, close] = [s.place('GEN-EZS-KL', 6000), s.place('GEN-EZS-KL', 2000)];
    const siren = s.place('GEN-EZS-SIR', 4000);
    const before = s.project();
    const r = proposeAlarm(before, { itemOf, ids: s.ids });
    expect(s.project()).toBe(before);
    expect(r.warnings).toEqual([{ code: 'inputsFull', count: 1 }]);
    const of = (id: Id) => r.links.find((l) => l.deviceId === id);
    expect(of(near)).toMatchObject({ connection: 'input', input: 0, origin: 'auto' });
    expect(of(close)).toMatchObject({ connection: 'bus', afterDeviceId: null, zoneId: null });
    expect(of(far)).toMatchObject({ connection: 'bus', afterDeviceId: close });
    expect(of(siren)).toMatchObject({ connection: 'output' });
    expect(r.zones).toHaveLength(1);
    expect(r.preview.alarmLinks[manual]).toEqual(before.alarmLinks[manual]);
    // opakovaný návrh už nic dalšího nezapojí
    expect(proposeAlarm(r.preview, { itemOf, ids: s.ids }).commands).toEqual([]);
  });

  it('automatika nepřepíše ruční ani zamčené položky a bez ústředny jen upozorní', () => {
    const s = setup();
    expect(() => s.run(setAlarmUnit({ id: s.panel, label: 'X' }), 'automation')).toThrow('ruční');
    s.unit({ id: s.panel, locked: true });
    expect(() => s.unit({ id: s.panel, label: 'X' })).toThrow('zamčená');
    s.unit({ id: s.panel, locked: false });
    s.place('GEN-EZS-PIR', 1);
    s.run(removeAlarmUnit({ id: s.panel }));
    expect(s.report().withoutUnit).toEqual([s.panelDevice]);
    expect(proposeAlarm(s.project(), { itemOf, ids: s.ids })).toMatchObject({
      commands: [],
      warnings: [{ code: 'noUnit', count: 1 }],
    });
  });
});

describe('druhy čidel EZS', () => {
  it('katalog má čidla všech druhů se značkou a návrh jim dá správný typ zóny', () => {
    const sensors = DEFAULT_CATALOG_CZ.items.flatMap((i) => i.lowVoltage?.alarm?.sensor ?? []);
    expect(new Set(sensors)).toEqual(new Set(ALARM_SENSORS));
    const s = setup();
    s.unit({ id: s.panel, inputs: 16 });
    const codes = ['MK', 'PIR', 'DUAL', 'SKLO', 'KOUR', 'CO', 'VODA', 'SIR-V'];
    const devices = codes.map((c, i) => s.place('GEN-EZS-' + c, 1000 * (i + 1)));
    const { links, preview } = proposeAlarm(s.project(), { itemOf, ids: s.ids });
    const type = (id: Id) => {
      const zone = links.find((l) => l.deviceId === id)!.zoneId;
      return zone && preview.alarmZones[zone]!.type;
    };
    expect(devices.map(type)).toEqual([
      'instant',
      'instant',
      'instant',
      'instant',
      'fire',
      'gas',
      'flood',
      null,
    ]);
    const smoke = links.find((l) => l.deviceId === devices[4])!;
    s.link({
      deviceId: smoke.deviceId,
      unitId: s.panel,
      input: 0,
      zoneId: s.zone({ panelId: s.panel, number: 1, name: 'Kouř' }),
    });
    expect(s.report().links[0]!.issues).toContain('zoneType');
    for (const c of codes) expect(isLvSymbol(itemOf('GEN-EZS-' + c)!.symbol)).toBe(true);
  });
});
