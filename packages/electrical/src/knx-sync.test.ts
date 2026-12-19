import {
  type Command,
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
import { addPanelDevice, createPanel } from './connection-commands';
import { type EtsSnapshot, applyKnxSync, diffKnxproj } from './knx-sync';
import { addBusLine, setBusMember, setGroupAddress } from './wiring-commands';

function setupKnx() {
  const ids = createSeededIdGenerator(5);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'K' }, ids);
  const run = (cmd: Command) => (p = execute(p, cmd, user).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const place = (catalogCode: string) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode,
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV'), label: 'RP' }));
  const ak = ids.next();
  run(addPanelDevice({ id: ak, panelId, kind: 'knxActuator', label: 'AK1', channels: 4 }));
  const button = place('GEN-KNX-TL2');
  return {
    get p() {
      return p;
    },
    run,
    user,
    auto,
    panelId,
    ak,
    button,
  };
}

const ets = (over: Partial<EtsSnapshot> = {}): EtsSnapshot => ({
  lines: [],
  devices: [],
  groupAddresses: [],
  ...over,
});

describe('diffKnxproj – skupinové adresy', () => {
  it('páruje podle adresy, pak podle názvu; zbytek ukáže jen v přehledu', () => {
    const s = setupKnx();
    const ch = (channel: number) => ({ kind: 'channel' as const, panelDeviceId: s.ak, channel });
    s.run(setGroupAddress({ target: ch(1), function: 'switch', address: '1/1/1', name: 'Obývák' }));
    s.run(setGroupAddress({ target: ch(2), function: 'switch', address: '1/1/2', name: 'Kuchyň' }));
    s.run(setGroupAddress({ target: ch(3), function: 'dim', address: '2/1/1', name: 'Jídelna' }));
    s.run(setGroupAddress({ target: ch(4), function: 'switch', address: '1/1/9', name: 'Sklep' }));
    const gid = (a: string) => Object.values(s.p.groupAddresses).find((g) => g.address === a)!.id;

    const plan = diffKnxproj(
      s.p,
      ets({
        groupAddresses: [
          { address: '1/1/1', name: 'Obývák – strop', dpt: '1.001' }, // přejmenovaná
          { address: '1/1/2', name: 'Kuchyň', dpt: '5.001' }, // beze změny, jiný typ
          { address: '2/1/7', name: 'jídelna ', dpt: '3' }, // přečíslovaná (název bez ohledu na velikost)
          { address: '4/0/0', name: 'Centrál vypnout', dpt: '1.001' }, // jen v ETS
          { address: '1/1/3', name: '', dpt: null }, // bez názvu: nespáruje se podle názvu
        ],
      }),
    );
    expect(plan.changes).toEqual([
      { id: gid('1/1/1'), address: '1/1/1', name: 'Obývák', toName: 'Obývák – strop' },
      {
        id: gid('2/1/1'),
        address: '2/1/1',
        name: 'Jídelna',
        toAddress: '2/1/7',
        toName: 'jídelna',
      },
    ]);
    expect(plan.dptMismatch).toEqual([
      { id: gid('1/1/2'), address: '1/1/2', expected: '1.001', ets: '5.001' },
    ]);
    expect(plan.onlyEts.map((g) => g.address)).toEqual(['1/1/3', '4/0/0']);
    expect(plan.onlyOurs).toEqual([{ id: gid('1/1/9'), address: '1/1/9', name: 'Sklep' }]);
    expect(plan.locked).toEqual([]);
  });

  it('zamčenou adresu nenavrhne ke změně, jen ji označí', () => {
    const s = setupKnx();
    const target = { kind: 'channel' as const, panelDeviceId: s.ak, channel: 1 };
    s.run(setGroupAddress({ target, function: 'switch', address: '1/1/1', name: 'A' }));
    const g = Object.values(s.p.groupAddresses)[0]!;
    const locked: Project = {
      ...s.p,
      groupAddresses: { [g.id]: { ...g, locked: true } },
    };
    const plan = diffKnxproj(
      locked,
      ets({ groupAddresses: [{ address: '1/1/1', name: 'B', dpt: null }] }),
    );
    expect(plan.changes).toEqual([]);
    expect(plan.locked).toEqual([{ id: g.id, address: '1/1/1', name: 'A', toName: 'B' }]);
  });
});

describe('diffKnxproj – zařízení a linie', () => {
  it('páruje podle fyzické adresy a ukáže linie, které u nás nejsou', () => {
    const s = setupKnx();
    const l1 = 'L1' as Id;
    s.run(addBusLine({ id: l1, area: 1, line: 1, panelId: s.panelId }));
    s.run(
      setBusMember({ member: { kind: 'panelDevice', panelDeviceId: s.ak }, lineId: l1, index: 1 }),
    );
    s.run(setBusMember({ member: { kind: 'device', deviceId: s.button }, lineId: l1, index: 3 }));
    const plan = diffKnxproj(
      s.p,
      ets({
        lines: [
          { area: 1, line: 1, name: 'Přízemí' },
          { area: 1, line: 2, name: 'Garáž' },
        ],
        devices: [
          { address: '1.1.1', name: 'Spínací aktor', room: null, groupAddresses: ['1/1/1'] },
          { address: '1.1.10', name: 'Čidlo', room: 'Koupelna', groupAddresses: [] },
        ],
      }),
    );
    expect(plan.devices).toEqual([
      {
        address: '1.1.1',
        ours: { kind: 'panelDevice', panelDeviceId: s.ak },
        label: 'AK1',
        ets: { name: 'Spínací aktor', room: null, groupAddresses: 1 },
      },
      {
        address: '1.1.3',
        ours: { kind: 'device', deviceId: s.button },
        label: s.p.devices[s.button]!.label,
        ets: null,
      },
      {
        address: '1.1.10',
        ours: null,
        label: null,
        ets: { name: 'Čidlo', room: 'Koupelna', groupAddresses: 0 },
      },
    ]);
    expect(plan.linesOnlyEts).toEqual([{ area: 1, line: 2, name: 'Garáž' }]);
  });
});

describe('applyKnxSync', () => {
  it('převezme vybrané změny jedním příkazem, i prohození dvou adres', () => {
    const s = setupKnx();
    const ch = (channel: number) => ({ kind: 'channel' as const, panelDeviceId: s.ak, channel });
    s.run(setGroupAddress({ target: ch(1), function: 'switch', address: '1/1/1', name: 'A' }));
    s.run(setGroupAddress({ target: ch(2), function: 'switch', address: '1/1/2', name: 'B' }));
    const [a, b] = Object.values(s.p.groupAddresses).map((g) => g.id) as [Id, Id];
    const r = execute(
      s.p,
      applyKnxSync({
        changes: [
          { id: a, address: '1/1/2', name: 'A nový' },
          { id: b, address: '1/1/1' },
        ],
      }),
      s.user,
    );
    expect(r.state.groupAddresses[a]).toMatchObject({
      address: '1/1/2',
      name: 'A nový',
      origin: 'manual',
    });
    expect(r.state.groupAddresses[b]).toMatchObject({ address: '1/1/1', name: 'B' });
    expect(r.inversePatches.length).toBeGreaterThan(0);
  });

  it('odmítne kolizi, neplatnou adresu, zamčenou adresu a automatiku', () => {
    const s = setupKnx();
    const ch = (channel: number) => ({ kind: 'channel' as const, panelDeviceId: s.ak, channel });
    s.run(setGroupAddress({ target: ch(1), function: 'switch', address: '1/1/1', name: 'A' }));
    s.run(setGroupAddress({ target: ch(2), function: 'switch', address: '1/1/2', name: 'B' }));
    const [a, b] = Object.values(s.p.groupAddresses).map((g) => g.id) as [Id, Id];
    const run = (p: Project, changes: { id: Id; address?: string; name?: string }[], user = true) =>
      execute(p, applyKnxSync({ changes }), user ? s.user : s.auto);
    expect(() => run(s.p, [{ id: a, address: '1/1/2' }])).toThrow(/1\/1\/2/);
    expect(() => run(s.p, [{ id: a, address: '40/0/0' }])).toThrow(/H\/S\/P/);
    expect(() => run(s.p, [{ id: 'X' as Id, name: 'x' }])).toThrow(/neexistuje/);
    expect(() => run(s.p, [{ id: a, name: 'x' }], false)).toThrow(/uživatel/);
    const g = s.p.groupAddresses[b]!;
    const locked = {
      ...s.p,
      groupAddresses: { ...s.p.groupAddresses, [b]: { ...g, locked: true } },
    };
    expect(() => run(locked, [{ id: b, name: 'x' }])).toThrow(/zamčen/);
  });
});
