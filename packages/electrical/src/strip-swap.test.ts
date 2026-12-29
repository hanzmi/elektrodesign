import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  connectionOfDevice,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, setDeviceFlags, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { beforeEach, describe, expect, it } from 'vitest';
import { addPanelDevice, connectDevice, createPanel } from './connection-commands';
import { projectBom } from './project-bom';
import { cableTable } from './routing/table';
import { planStripSwap, stripLightMembers } from './strip-swap';

const base = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const shopCct: CatalogItem = {
  ...base('GEN-LED24-CCT')!,
  code: 'LED-SHOP',
  name: 'Pásek z e-shopu',
  stripProfile: { watts: 10, lumens: 1000, cool: { watts: 10, lumens: 1100 } },
};
const itemOf = (code: string) => (code === shopCct.code ? shopCct : base(code));

const ids = createSeededIdGenerator(9);
let p: Project;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
function place(catalogCode: string): Id {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode,
      placement: { kind: 'free', x: 100, y: 200, rotationDeg: 30 },
      mounting: 'ceiling',
      heightMm: 2500,
    }),
  );
  return id;
}
function actuator(channels: number): Id {
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV'), label: 'RP' }));
  const id = ids.next();
  run(
    addPanelDevice({
      id,
      panelId,
      kind: 'knxActuator',
      label: 'AK1',
      channelType: 'ledCv',
      channels,
    }),
  );
  return id;
}
const onChannel = (deviceId: Id, panelDeviceId: Id, channel: number, more?: number[]) =>
  run(
    connectDevice({
      deviceId,
      to: { kind: 'panelDevice', panelDeviceId, channel, ...(more ? { more } : {}) },
    }),
  );
const behind = (deviceId: Id, target: Id) =>
  run(connectDevice({ deviceId, to: { kind: 'device', deviceId: target } }));
const swap = (list: Id[], code: string) => {
  const plan = planStripSwap(p, itemOf, list, code);
  plan.commands.forEach(run);
  return plan;
};
const target = (id: Id) => connectionOfDevice(p, id)?.to;

describe('výměna LED pásku', () => {
  beforeEach(() => {
    p = createProject({ name: 'T' }, ids);
    run(addFloor({ name: '1.NP' }));
  });

  it('převezme hodnoty nového typu a nechá polohu, délku, skupinu i zapojení', () => {
    const a = place('GEN-LED24-CCT');
    run(
      updateDevice({
        id: a,
        lightGroupId: a,
        label: 'Kuchyň',
        led: { lengthM: 3.2, wattsPerM: 8, colorWattsPerM: [4, 4] },
      }),
    );
    onChannel(a, actuator(6), 2, [5]);
    const before = p.devices[a]!;
    const link = target(a);
    expect(swap([a], shopCct.code)).toMatchObject({ dropped: [], moved: [] });
    const d = p.devices[a]!;
    expect(d.catalogCode).toBe(shopCct.code);
    expect(d.led).toEqual({ lengthM: 3.2, wattsPerM: 20, colorWattsPerM: [10, 10] });
    expect(d.light).toMatchObject({ watts: 20, lumens: 2100, warmShare: 1000 / 2100 });
    expect([d.placement, d.heightMm, d.label, d.lightGroupId]).toEqual([
      before.placement,
      before.heightMm,
      before.label,
      before.lightGroupId,
    ]);
    expect(target(a)).toEqual(link);
  });

  it('neznámá délka zůstane neznámá', () => {
    const a = place('GEN-LED24-CCT');
    swap([a], shopCct.code);
    expect(p.devices[a]!.led!.lengthM).toBeNull();
  });

  it('obecný typ nechá příkon a tok, rozdělí ho na barvy a zpět', () => {
    const a = place('GEN-LED24-1');
    run(
      updateDevice({
        id: a,
        led: { lengthM: 2, wattsPerM: 12 },
        light: { watts: 12, lumens: 1300, beamDeg: 90 },
      }),
    );
    swap([a], 'GEN-LED24-CCT');
    expect(p.devices[a]!.led).toEqual({ lengthM: 2, wattsPerM: 12, colorWattsPerM: [6, 6] });
    swap([a], 'GEN-LED24-1');
    expect(p.devices[a]!.led).toEqual({ lengthM: 2, wattsPerM: 12 });
    expect(p.devices[a]!.light).toEqual({ watts: 12, lumens: 1300, beamDeg: 90 });
  });

  it('zamčený pásek ani jiný prvek nezmění', () => {
    const a = place('GEN-LED24-1');
    const lamp = place('GEN-SV-STROP');
    run(setDeviceFlags({ id: a, locked: true }));
    expect(swap([a, lamp], shopCct.code).commands).toEqual([]);
    expect(p.devices[a]!.catalogCode).toBe('GEN-LED24-1');
  });

  it('více barev dostane na aktoru další volné kanály, první kanál drží', () => {
    const [a, b] = [place('GEN-LED24-1'), place('GEN-LED24-1')];
    const ak = actuator(4);
    onChannel(a, ak, 1);
    onChannel(b, ak, 2);
    expect(swap([a], shopCct.code)).toMatchObject({ dropped: [], moved: [a] });
    expect(target(a)).toMatchObject({ channel: 1, more: [3] });
    expect(target(b)).toMatchObject({ channel: 2 });
  });

  it('méně barev kanály uvolní', () => {
    const a = place('GEN-LED24-CCT');
    const ak = actuator(4);
    onChannel(a, ak, 2, [4]);
    swap([a], 'GEN-LED24-1');
    expect(target(a)).toEqual({ kind: 'panelDevice', panelDeviceId: ak, channel: 2 });
  });

  it('souběžné pásky vyměněné spolu zůstanou na stejných kanálech', () => {
    const [a, b, c] = ['1', '1', '1'].map(() => place('GEN-LED24-1')) as [Id, Id, Id];
    const ak = actuator(4);
    onChannel(a, ak, 1);
    onChannel(b, ak, 1);
    onChannel(c, ak, 2);
    expect(swap([a, b], shopCct.code).dropped).toEqual([]);
    expect(target(a)).toMatchObject({ channel: 1, more: [3] });
    expect(target(b)).toEqual(target(a));
  });

  it('bez volných kanálů se pásek odpojí a plán řekne proč', () => {
    const [a, b] = [place('GEN-LED24-1'), place('GEN-LED24-1')];
    const ak = actuator(2);
    onChannel(a, ak, 1);
    onChannel(b, ak, 2);
    expect(swap([a], shopCct.code).dropped).toEqual([{ deviceId: a, reason: 'ledSpanTaken' }]);
    expect(target(a)).toBeUndefined();
    expect(target(b)).toBeDefined();
  });

  it('řetěz: výměna celého světla spojení nechá, výměna jednoho dílu ho rozpojí', () => {
    const [a, b] = [place('GEN-LED24-1'), place('GEN-LED24-1')];
    behind(b, a);
    expect(planStripSwap(p, itemOf, [a, b], shopCct.code).dropped).toEqual([]);
    expect(planStripSwap(p, itemOf, [a], shopCct.code).dropped).toEqual([
      { deviceId: b, reason: 'ledChannels' },
    ]);
  });

  it('jedno světlo tvoří pásky ve skupině i pásky spojené kabelem', () => {
    const [a, b, c, other] = ['a', 'b', 'c', 'd'].map(() => place('GEN-LED24-1')) as Id[];
    behind(b!, a!);
    run(updateDevice({ id: b!, lightGroupId: b! }));
    run(updateDevice({ id: c!, lightGroupId: b! }));
    for (const id of [a!, b!, c!])
      expect(stripLightMembers(p, itemOf, id).sort()).toEqual([a, b, c].sort());
    expect(stripLightMembers(p, itemOf, other!)).toEqual([other]);
  });

  it('jiné napětí než zdroj spojení zruší, i přes ovladač', () => {
    const psu = place('GEN-LED-ZDR24');
    const mono = place('GEN-LED24-1');
    behind(mono, psu);
    expect(planStripSwap(p, itemOf, [mono], 'GEN-LED12-1').dropped).toEqual([
      { deviceId: mono, reason: 'ledVoltage' },
    ]);
    const ctl = place('GEN-LED-OVL5');
    const cct = place('GEN-LED24-CCT');
    behind(ctl, psu);
    behind(cct, ctl);
    expect(planStripSwap(p, itemOf, [cct], 'GEN-LED12-CCT').dropped).toEqual([
      { deviceId: cct, reason: 'ledVoltage' },
    ]);
  });

  it('ve výkazu jsou dva typy samostatně, cena se přepočítá a Zpět vrátí původní', () => {
    const [a, b] = [place('GEN-LED24-CCT'), place('GEN-LED24-CCT')];
    for (const id of [a, b]) run(updateDevice({ id, led: { lengthM: 3, wattsPerM: null } }));
    const items = [
      ...DEFAULT_CATALOG_CZ.items.filter((i) => i.code !== 'GEN-LED24-CCT'),
      { ...base('GEN-LED24-CCT')!, priceCzk: 100 },
      { ...shopCct, priceCzk: 250 },
    ];
    const rows = () => {
      const cables = cableTable(p, { itemOf, profile: loadBuiltinProfile('CZ-2026-12') });
      return projectBom(p, { ...DEFAULT_CATALOG_CZ, items }, cables)
        .lines.filter((l) => l.key.includes('LED'))
        .map((l) => [l.key, l.qty, l.priceCzk]);
    };
    expect(rows()).toEqual([['device:GEN-LED24-CCT', 6, 100]]);
    const before = p;
    swap([b], shopCct.code);
    expect(rows()).toEqual([
      ['device:GEN-LED24-CCT', 3, 100],
      ['device:LED-SHOP', 3, 250],
    ]);
    p = before;
    expect(rows()).toEqual([['device:GEN-LED24-CCT', 6, 100]]);
  });
});
