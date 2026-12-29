import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  AutomationGuardError,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { rackModels } from './unifi';
import {
  addRackDevice,
  createRack,
  firstFreeU,
  linkPort,
  removeRackDevice,
  setLowVoltageSettings,
  setRackDeviceModel,
  unlinkPort,
  updateRack,
  updateRackDevice,
} from './rack-commands';

function setup() {
  const ids = createSeededIdGenerator(2101);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'S2' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const place = (code: string, x: number): Id => {
    const id = ids.next();
    p = execute(
      p,
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
      user,
    ).state;
    return id;
  };
  const rackDev = place('GEN-DR', 0);
  const outlet = place('GEN-DZ-2', 3000);
  const rackId = ids.next();
  p = execute(
    p,
    createRack({ id: rackId, deviceId: rackDev, label: 'DR1', heightU: 12 }),
    user,
  ).state;
  return {
    get p() {
      return p;
    },
    set p(v: Project) {
      p = v;
    },
    run: (c: Command) => {
      p = execute(p, c, user).state;
    },
    ids,
    user,
    auto,
    rackDev,
    outlet,
    rackId,
  };
}

describe('datový rozvaděč – příkazy (v2 S2)', () => {
  it('rack nad prvkem; podruhé nad stejným prvkem nejde', () => {
    const s = setup();
    expect(s.p.racks[s.rackId]).toMatchObject({ label: 'DR1', heightU: 12, floorIds: null });
    expect(() =>
      execute(s.p, createRack({ deviceId: s.rackDev, label: 'X', heightU: 6 }), s.user),
    ).toThrow(/už je/);
  });

  it('přístroje se skládají shora na volné U, kolize a přetečení se odmítnou', () => {
    const s = setup();
    const a = s.ids.next();
    s.p = execute(
      s.p,
      addRackDevice({ id: a, rackId: s.rackId, kind: 'patchPanel', ports: 24 }),
      s.user,
    ).state;
    const b = s.ids.next();
    s.p = execute(
      s.p,
      addRackDevice({ id: b, rackId: s.rackId, kind: 'switch', ports: 24, heightU: 1 }),
      s.user,
    ).state;
    expect(s.p.rackDevices[a]).toMatchObject({ label: 'P1', positionU: 1 });
    expect(s.p.rackDevices[b]).toMatchObject({ label: 'SW1', positionU: 2 });
    expect(firstFreeU(s.p, s.rackId, 2)).toBe(3);
    expect(() => execute(s.p, updateRackDevice({ id: b, positionU: 1 }), s.user)).toThrow(
      /obsazen/,
    );
    expect(() =>
      execute(
        s.p,
        addRackDevice({ rackId: s.rackId, kind: 'shelf', positionU: 12, heightU: 2 }),
        s.user,
      ),
    ).toThrow(/nevejde/);
    expect(() => execute(s.p, updateRack({ id: s.rackId, heightU: 1 }), s.user)).toThrow(
      /zabírají/,
    );
  });

  it('propojení portu: ruční se zamkne, obsazený port se odmítne, automatika ruční nemění', () => {
    const s = setup();
    const pp = s.ids.next();
    s.p = execute(
      s.p,
      addRackDevice({ id: pp, rackId: s.rackId, kind: 'patchPanel', ports: 24 }),
      s.user,
    ).state;
    const ref = { deviceId: s.outlet, kind: 'data' as const };
    s.p = execute(s.p, linkPort({ ...ref, port: 0, rackDeviceId: pp, rackPort: 0 }), s.user).state;
    const l = Object.values(s.p.portLinks)[0]!;
    expect(l).toMatchObject({ origin: 'manual', locked: true, rackPort: 0 });
    expect(() =>
      execute(s.p, linkPort({ ...ref, port: 1, rackDeviceId: pp, rackPort: 0 }), s.user),
    ).toThrow(/obsazený/);
    expect(() =>
      execute(s.p, linkPort({ ...ref, port: 0, rackDeviceId: pp, rackPort: 5 }), s.auto),
    ).toThrow();
    expect(() => execute(s.p, unlinkPort({ ...ref, port: 0 }), s.auto)).toThrow();
    // koax na patch panel nejde
    expect(() =>
      execute(
        s.p,
        linkPort({ deviceId: s.outlet, kind: 'coax', port: 0, rackDeviceId: pp, rackPort: 3 }),
        s.user,
      ),
    ).toThrow(/rozbočovač/);
  });

  it('automatika nesmaže ruční přístroj; smazání přístroje odpojí porty; smazání prvku racku smaže rack', () => {
    const s = setup();
    const pp = s.ids.next();
    s.p = execute(
      s.p,
      addRackDevice({ id: pp, rackId: s.rackId, kind: 'patchPanel', ports: 24 }),
      s.user,
    ).state;
    expect(() => execute(s.p, removeRackDevice({ id: pp }), s.auto)).toThrow(
      /ruční|AutomationGuard|zamčen/,
    );
    s.p = execute(
      s.p,
      linkPort({ deviceId: s.outlet, kind: 'data', port: 0, rackDeviceId: pp, rackPort: 2 }),
      s.user,
    ).state;
    const afterRemove = execute(s.p, removeRackDevice({ id: pp }), s.user).state;
    expect(afterRemove.portLinks).toEqual({});
    const noRack = execute(s.p, removeDevice({ id: s.rackDev }), s.user).state;
    expect(noRack.racks).toEqual({});
    expect(noRack.rackDevices).toEqual({});
    expect(noRack.portLinks).toEqual({});
    const noOutlet = execute(s.p, removeDevice({ id: s.outlet }), s.user).state;
    expect(noOutlet.portLinks).toEqual({});
    expect(AutomationGuardError).toBeDefined();
  });

  it('nastavení slaboproudu: přiřazení k rackům a typy kabelů (prázdný text = nezvoleno)', () => {
    const s = setup();
    s.p = execute(
      s.p,
      setLowVoltageSettings({
        rackAssignment: 'single',
        dataCableType: ' U/UTP Cat6 ',
        coaxCableType: '',
      }),
      s.user,
    ).state;
    expect(s.p.lowVoltage).toEqual({
      rackAssignment: 'single',
      dataCableType: 'U/UTP Cat6',
      coaxCableType: null,
    });
  });
});

describe('výměna modelu přístroje v racku', () => {
  const models = (p: Project) => rackModels(p).filter((m) => m.kind === 'switch' && !m.desktop);
  const switchIn = (s: ReturnType<typeof setup>, ports: number) => {
    const id = s.ids.next();
    s.run(addRackDevice({ id, rackId: s.rackId, kind: 'switch', ports, label: 'SW1' }));
    return id;
  };
  it('převezme porty, výšku a PoE, označení a pozice zůstanou', () => {
    const s = setup();
    const id = switchIn(s, 8);
    const before = s.p.rackDevices[id]!;
    const model = models(s.p).find((m) => m.ports >= 24 && m.poeBudgetW)!;
    s.run(setRackDeviceModel({ id, modelCode: model.code }));
    expect(s.p.rackDevices[id]).toMatchObject({
      label: 'SW1',
      positionU: before.positionU,
      modelCode: model.code,
      ports: model.ports,
      heightU: model.heightU,
      poeBudgetW: model.poeBudgetW,
    });
    s.run(setRackDeviceModel({ id, modelCode: null }));
    expect(s.p.rackDevices[id]).not.toHaveProperty('modelCode');
    expect(s.p.rackDevices[id]!.ports).toBe(model.ports);
  });
  it('nepustí model bez zapojeného portu, jiný druh a zamčený přístroj', () => {
    const s = setup();
    const id = switchIn(s, 48);
    const panel = s.ids.next();
    s.run(addRackDevice({ id: panel, rackId: s.rackId, kind: 'patchPanel', ports: 24 }));
    s.run(
      linkPort({
        deviceId: s.outlet,
        kind: 'data',
        port: 0,
        rackDeviceId: panel,
        rackPort: 0,
        switchDeviceId: id,
        switchPort: 40,
      }),
    );
    const small = models(s.p).find((m) => m.ports <= 26)!;
    const before = s.p;
    expect(() => s.run(setRackDeviceModel({ id, modelCode: small.code }))).toThrow('porty 41');
    expect(() => s.run(setRackDeviceModel({ id: panel, modelCode: small.code }))).toThrow(
      'neodpovídající',
    );
    s.run(updateRackDevice({ id, locked: true }));
    expect(() => s.run(setRackDeviceModel({ id, modelCode: null }))).toThrow('zamčený');
    expect(s.p.rackDevices[id]).toEqual({ ...before.rackDevices[id], locked: true });
  });
});
