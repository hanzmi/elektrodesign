import { describe, expect, it } from 'vitest';
import {
  addControlLink,
  etsExportSummary,
  freeBusIndex,
  keyActionsFor,
  knxIndex,
  knxParticipants,
  knxPlanCommands,
  planKnx,
  setBusLineOrder,
  setBusMember,
  setKnxFunction,
} from '../../packages/electrical/src/index';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import { type KnxHouse, buildKnxHouse, itemOf } from './house';

const rows = (s: KnxHouse) => knxParticipants(s.p, itemOf);
const of = (s: KnxHouse, id: string) => rows(s).find((x) => x.id === id)!;
const addresses = (s: KnxHouse) => {
  const plan = planKnx(
    s.p,
    { rooms: [], groupAddresses: 'all', busAddresses: false },
    { itemOf, ids: s.ids, templates: ROOM_TEMPLATES },
  );
  for (const c of knxPlanCommands(plan, new Set())) s.run(c);
};
const press = (s: KnxHouse, key: number, target: string, action: 'toggle' | 'up' | 'on') =>
  s.run(
    addControlLink({
      controllerId: s.devices['roomBButton']!,
      target: { kind: 'device', deviceId: s.devices[target]! },
      function: 'switch',
      binding: { key, long: false, action },
    }),
  );

describe('účastníci KNX', () => {
  it('šestinásobné tlačítko: pozice, cílový kanál, adresa a reakce podle stavu', () => {
    const s = buildKnxHouse();
    press(s, 1, 'roomBLight', 'toggle');
    press(s, 4, 'roomBBlind', 'up');
    const before = of(s, s.devices['roomBButton']!);
    expect(before.keys).toBe(6);
    expect(before.commands.map((c) => [c.link.binding!.key, c.issues])).toEqual([
      [1, ['noAddress']],
      [4, ['noAddress']],
    ]);
    addresses(s);
    const [light, blind] = of(s, s.devices['roomBButton']!).commands;
    expect(light).toMatchObject({
      role: 'light.switch',
      reaction: 'toggleStatus',
      issues: [],
      element: { target: { panelDeviceId: s.panel['AK4'], channel: 4 }, span: [4] },
    });
    expect(light!.status!.address).not.toBe(light!.address!.address);
    expect(blind).toMatchObject({
      role: 'blind.move',
      reaction: 'up',
      status: undefined,
      issues: [],
      element: { target: { panelDeviceId: s.panel['AK1'], channel: 5 } },
    });
  });

  it('bez stavové adresy se přepíná naslepo, u žaluzie přepnutí nejde', () => {
    const s = buildKnxHouse();
    press(s, 1, 'roomBLight', 'toggle');
    press(s, 2, 'roomBBlind', 'toggle');
    addresses(s);
    s.p = {
      ...s.p,
      groupAddresses: Object.fromEntries(
        Object.entries(s.p.groupAddresses).filter(([, g]) => g.role !== 'light.switchStatus'),
      ),
    };
    const [light, blind] = of(s, s.devices['roomBButton']!).commands;
    expect(light).toMatchObject({ reaction: 'toggleBlind', issues: ['noStatus'] });
    expect(blind!.issues).toContain('unsupported');
  });

  it('vazba na prvek mimo výstup KNX nemá cíl', () => {
    const s = buildKnxHouse();
    const lamp = s.place('GEN-SV-LAMPA', s.p.floorOrder[0]!, 1000, 1000);
    s.run(
      addControlLink({
        controllerId: s.devices['hallMotion']!,
        target: { kind: 'device', deviceId: lamp },
        function: 'switch',
      }),
    );
    expect(of(s, s.devices['hallMotion']!).commands[0]).toMatchObject({
      reaction: 'motion',
      issues: ['noTarget', 'noAddress'],
    });
  });

  it('aktor zná své výstupy, tlačítka i centrální funkce; vstup své kontakty', () => {
    const s = buildKnxHouse();
    const off = s.ids.next();
    s.run(
      setKnxFunction({
        id: off,
        data: {
          kind: 'central',
          name: 'Vše vypnout',
          scope: { kind: 'project' },
          role: 'light.switch',
          except: [],
        },
      }),
    );
    const out = of(s, s.panel['AK4']!).outputs;
    expect(out.map((o) => o.element.span)).toEqual([[1], [2], [3], [4]]);
    expect(out[0]!.controls.map((l) => l.binding!.key)).toEqual([2, 3]);
    expect(out[0]!.functionIds).toEqual([off]);
    expect(of(s, s.panel['BI1']!).outputs.map((o) => o.element.kind)).toEqual([
      'contact',
      'contact',
    ]);
    expect(of(s, s.devices['hallMotion']!).outputs[0]!.element.kind).toBe('motion');
  });

  it('pořadí na kabelu: ruční změna přeskládá řádky, fyzické adresy zůstanou', () => {
    const s = buildKnxHouse();
    const chain = () => rows(s).filter((x) => x.position !== null);
    const order = chain().map((x) => x.id);
    const physical = new Map(chain().map((x) => [x.id, x.physical]));
    expect(chain().map((x) => x.position)).toEqual(order.map((_, i) => i + 1));
    const next = [order[1]!, order[0]!, ...order.slice(2)];
    s.run(setBusLineOrder({ lineId: s.lineId, order: next }));
    expect(chain().map((x) => x.id)).toEqual(next);
    for (const x of chain()) expect(x.physical).toBe(physical.get(x.id));
  });

  it('přístroje mimo linii jsou na konci a volný index je první nepoužitý', () => {
    const s = buildKnxHouse();
    const off = rows(s).filter((x) => x.lineId === null);
    expect(off.map((x) => x.id)).toEqual(
      expect.arrayContaining([s.devices['techButton'], s.devices['studyDisplay'], s.panel['AK1']]),
    );
    expect(rows(s).slice(-off.length)).toEqual(off);
    const free = freeBusIndex(s.p, s.lineId)!;
    const member = { kind: 'device' as const, deviceId: s.devices['techButton']! };
    expect(() => s.run(setBusMember({ member, lineId: s.lineId, index: 1 }))).toThrow(/1\.1\.1/);
    s.run(setBusMember({ member, lineId: s.lineId, index: free }));
    expect(of(s, member.deviceId).physical).toBe(`1.1.${free}`);
  });

  it('nabídne jen povely, které cíl umí', () => {
    const s = buildKnxHouse();
    const actions = (key: string) =>
      keyActionsFor(s.p, knxIndex(s.p, itemOf), {
        kind: 'device',
        deviceId: s.devices[key]!,
      });
    expect(actions('roomBBlind')).toEqual(['up', 'down', 'stepUp', 'stepDown', 'scene']);
    expect(actions('hallLight')).toEqual(['toggle', 'on', 'off', 'scene']);
  });

  it('souhrn exportu počítá adresy, vadné tvary a povely bez adresy', () => {
    const s = buildKnxHouse();
    expect(etsExportSummary(s.p, itemOf)).toEqual({
      addresses: 0,
      invalid: 0,
      withoutDpt: 0,
      commandsWithoutAddress: 5,
    });
    addresses(s);
    const [id, g] = Object.entries(s.p.groupAddresses)[0]!;
    const total = Object.keys(s.p.groupAddresses).length;
    s.p = { ...s.p, groupAddresses: { ...s.p.groupAddresses, [id]: { ...g, address: 'x' } } };
    expect(etsExportSummary(s.p, itemOf)).toMatchObject({ addresses: total - 1, invalid: 1 });
  });
});
