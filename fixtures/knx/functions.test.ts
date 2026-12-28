import { describe, expect, it } from 'vitest';
import { type Id, type KnxFunction, type Project, gaRoleOf } from '../../packages/core/src/index';
import {
  type KnxFunctionData,
  addControlLink,
  groupAddressCsv,
  knxFindings,
  knxFunctionReport,
  knxPlanCommands,
  planKnx,
  removeKnxFunction,
  setGroupAddress,
  setKeyBinding,
  setKnxFunction,
} from '../../packages/electrical/src/index';
import { removeDevice } from '../../packages/geometry/src/index';
import { parseProject } from '../../packages/io/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import { buildKnxHouse, itemOf } from './house';

function setup() {
  const s = buildKnxHouse();
  const add = (data: KnxFunctionData) => {
    const id = s.ids.next();
    s.run(setKnxFunction({ id, data }));
    return id;
  };
  const plan = () => planKnx(s.p, { groupAddresses: 'all' }, { itemOf, ids: s.ids, templates: [] });
  const address = () => {
    for (const c of knxPlanCommands(plan())) s.run(c);
  };
  const row = (id: Id) => knxFunctionReport(s.p, itemOf).find((r) => r.id === id)!;
  const allOff = (): KnxFunctionData => ({
    kind: 'central',
    name: 'Vše vypnout',
    scope: { kind: 'project' },
    role: 'light.switch',
    except: [],
  });
  const scenes = (deviceId: Id): KnxFunctionData => ({
    kind: 'scenes',
    name: 'Scény',
    scope: { kind: 'project' },
    scenes: [{ number: 3, name: 'Kino', states: [{ deviceId, role: 'light.switch', value: 0 }] }],
  });
  const target = (functionId: Id) => ({ kind: 'function' as const, functionId });
  return { s, add, plan, address, row, allOff, scenes, target };
}

const codes = (p: Project) =>
  knxFindings(p, { itemOf, profile: loadBuiltinProfile(p.rulesProfile) }).map((f) => f.code);

describe('centrální funkce', () => {
  it('působí na všechna světla rozsahu kromě vyjmutých', () => {
    const { s, add, row, allOff } = setup();
    const hall = s.devices['hallLight']!;
    const all = add(allOff());
    const every = row(all).members;
    expect(every.length).toBeGreaterThan(2);
    expect(every.every((e) => e.kind === 'light')).toBe(true);
    s.run(setKnxFunction({ id: all, data: { ...allOff(), except: [hall] } as KnxFunctionData }));
    expect(row(all).members).toHaveLength(every.length - 1);
    const room = add({
      ...allOff(),
      scope: { kind: 'room', roomId: s.rooms['hall']! },
    } as KnxFunctionData);
    expect(row(room).members.map((e) => e.deviceId)).toEqual([hall]);
  });

  it('dostane adresu ve vyhrazené hlavní skupině a znovu se nenavrhne', () => {
    const { s, add, address, plan, row, allOff, scenes } = setup();
    const off = add(allOff());
    const set = add(scenes(s.devices['hallLight']!));
    expect(row(off).issues).toEqual(['noAddress']);
    address();
    expect([row(off).address, row(set).address]).toEqual(['0/0/1', '0/2/1']);
    expect(plan().items).toEqual([]);
    expect(Object.values(s.p.groupAddresses).find((g) => g.address === '0/2/1')).toMatchObject({
      name: 'Scény',
      function: 'scene',
      dpt: '17.001',
    });
    const csv = groupAddressCsv(s.p, { itemOf });
    expect(csv).toContain('"Scény","0/2/-"');
    expect(csv).toContain('"Vše vypnout","0/0/1"');
    expect(() => parseProject(s.p)).not.toThrow();
  });

  it('tlačítko volá jen povel a scénu, které funkce zná', () => {
    const { s, add, address, allOff, scenes, target } = setup();
    const controllerId = s.devices['livingButton']!;
    const off = add(allOff());
    const set = add(scenes(s.devices['hallLight']!));
    const link = (functionId: Id, key: number, action: 'off' | 'up' | 'scene', scene?: number) =>
      addControlLink({
        id: s.ids.next(),
        controllerId,
        target: target(functionId),
        function: 'switch',
        binding: { key, long: true, action, ...(scene ? { scene } : {}) },
      });
    s.run(link(off, 1, 'off'));
    s.run(link(set, 2, 'scene', 3));
    expect(() => s.run(link(off, 3, 'up'))).toThrow(/odpovídajícím povelem/);
    expect(() => s.run(link(set, 3, 'scene', 4))).toThrow(/nemá scénu 4/);
    const own = Object.values(s.p.controlLinks).find(
      (l) => l.target.kind === 'function' && l.target.functionId === set,
    )!;
    expect(() =>
      s.run(setKeyBinding({ id: own.id, binding: { key: 2, long: true, action: 'toggle' } })),
    ).toThrow();
    address();
    expect(groupAddressCsv(s.p, { itemOf })).toMatch(/0\/2\/1".*Vyvolat scénu 3/);
    // vymazaná scéna, kterou tlačítko dál volá
    s.run(
      setKnxFunction({
        id: set,
        data: { ...scenes(s.devices['hallLight']!), scenes: [] } as KnxFunctionData,
      }),
    );
    expect(codes(s.p)).toContain('fnSceneUnknown');
    // zrušení funkce vezme vazbu i adresu
    s.run(removeKnxFunction({ id: set }));
    expect(Object.values(s.p.controlLinks).some((l) => l.id === own.id)).toBe(false);
    expect(Object.values(s.p.groupAddresses).some((g) => gaRoleOf(g) === 'scene')).toBe(false);
    expect(() => parseProject(s.p)).not.toThrow();
  });
});

describe('scény a časování', () => {
  it('ověří hodnoty a ohlásí přístroj, který roli nemá', () => {
    const { s, add, row, scenes } = setup();
    const id = s.devices['hallLight']!;
    const wrong = (role: string, value: number | string) => () =>
      add({
        ...scenes(id),
        scenes: [{ number: 1, name: 'A', states: [{ deviceId: id, role, value }] }],
      } as KnxFunctionData);
    expect(wrong('light.switch', 2)).toThrow(/0 nebo 1/);
    expect(wrong('light.value', 101)).toThrow(/0–100/);
    expect(wrong('colour.rgbw', '#ffffff')).toThrow(/rrggbbww/);
    // světlo v chodbě je jen spínané
    const set = (() => {
      wrong('light.value', 50)();
      return Object.values(s.p.knxFunctions).at(-1)!.id;
    })();
    expect(row(set).issues).toContain('stateUnsupported');
  });

  it('program spouští centrální povel nebo scénu, zpoždění má prvek jen jedno', () => {
    const { s, add, row, allOff } = setup();
    const off = add(allOff());
    const program = (functionId: Id, value: number): KnxFunctionData => ({
      kind: 'schedule',
      name: 'Noc',
      days: [7, 1, 7],
      at: { kind: 'sunset', offsetMin: 30 },
      functionId,
      value,
    });
    const night = add(program(off, 0));
    expect(s.p.knxFunctions[night]).toMatchObject({ days: [1, 7] });
    expect(() => add(program(off, 5))).toThrow(/0 nebo 1/);
    expect(() => add(program(night, 1))).toThrow(/centrální povel nebo scénu/);
    const motion = s.devices['hallMotion']!;
    const delay = add({ kind: 'offDelay', deviceId: motion, seconds: 90 });
    expect(row(delay).issues).toEqual([]);
    expect(() => add({ kind: 'offDelay', deviceId: motion, seconds: 30 })).toThrow(/už zpožděné/);
    s.run(removeKnxFunction({ id: off }));
    expect(s.p.knxFunctions[night]).toBeUndefined();
    s.run(removeDevice({ id: motion }));
    expect(s.p.knxFunctions[delay]).toBeUndefined();
  });

  it('automatika ruční ani zamčenou funkci nemění a adresa musí sedět k povelu', () => {
    const { s, add, allOff, target } = setup();
    const off = add(allOff());
    expect(s.p.knxFunctions[off]).toMatchObject({
      origin: 'manual',
    } satisfies Partial<KnxFunction>);
    expect(() => s.run(setKnxFunction({ id: off, data: allOff() }), s.auto)).toThrow(/automatika/);
    s.run(setKnxFunction({ id: off, data: allOff(), locked: true }));
    expect(() => s.run(removeKnxFunction({ id: off }))).toThrow(/zamčená/);
    expect(() =>
      s.run(setGroupAddress({ target: target(off), function: 'scene', address: '0/2/9' })),
    ).toThrow(/neodpovídá/);
  });
});
