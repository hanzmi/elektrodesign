import { describe, expect, it } from 'vitest';
import {
  etsHandover,
  etsLinkGaps,
  handoverAddresses,
  knxPlanCommands,
  planKnx,
  setKnxFunction,
} from '../../packages/electrical/src/index';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import { handoverRows } from '../../apps/web/src/knxHandover';
import { buildKnxHouse, itemOf } from './house';

function setup() {
  const s = buildKnxHouse();
  const light = s.devices['hallLight']!;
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
  s.run(
    setKnxFunction({
      data: {
        kind: 'scenes',
        name: 'Scény',
        scope: { kind: 'project' },
        scenes: [
          {
            number: 2,
            name: 'Odchod',
            states: [{ deviceId: light, role: 'light.switch', value: 0 }],
          },
        ],
      },
    }),
  );
  s.run(setKnxFunction({ data: { kind: 'offDelay', deviceId: light, seconds: 120 } }));
  s.run(
    setKnxFunction({
      data: {
        kind: 'schedule',
        name: 'Noc',
        days: [1, 5],
        at: { kind: 'time', minutes: 1320 },
        functionId: off,
        value: 0,
      },
    }),
  );
  const plan = planKnx(
    s.p,
    { groupAddresses: 'all', busAddresses: true },
    { itemOf, ids: s.ids, templates: ROOM_TEMPLATES },
  );
  for (const c of knxPlanCommands(plan)) s.run(c);
  const actuator = () =>
    etsHandover(s.p, itemOf).devices.find(
      (d) => d.ref.kind === 'panelDevice' && d.ref.panelDeviceId === s.panel['AK2'],
    )!;
  return { s, light, actuator };
}

describe('předání do ETS', () => {
  it('objekt spínání má vlastní i centrální adresu, scéna a zpoždění jsou parametry', () => {
    const { light, actuator } = setup();
    const mine = actuator().tasks.filter((t) => t.kind !== 'key' && t.deviceId === light);
    expect(mine).toMatchObject([
      { kind: 'object', channel: 1, role: 'light.switch', addresses: ['1/0/1', '0/0/1'] },
      { kind: 'object', role: 'light.switchStatus', addresses: ['1/3/1'], verify: true },
      { kind: 'object', role: 'scene', addresses: ['0/2/1'], dpt: '17.001' },
      { kind: 'scene', number: 2, name: 'Odchod', value: 0 },
      { kind: 'delay', seconds: 120 },
    ]);
  });

  it('klávesa, která přepíná, potřebuje i stav; program je bez přístroje', () => {
    const { s } = setup();
    const { devices, schedules } = etsHandover(s.p, itemOf);
    const button = devices.find(
      (d) => d.ref.kind === 'device' && d.ref.deviceId === s.devices['livingButton'],
    )!;
    const toggle = button.tasks.find((t) => t.kind === 'key' && t.binding?.action === 'toggle')!;
    expect(toggle).toMatchObject({ role: 'light.switch', dpt: '1.001' });
    expect(toggle.kind === 'key' && toggle.status).toMatch(/^1\/3\//);
    expect(schedules).toMatchObject([{ address: '0/0/1', function: { name: 'Noc' } }]);
  });

  it('porovnání s ETS najde chybějící vazby a přečíslovanou adresu uzná', () => {
    const { s, actuator } = setup();
    const d = actuator();
    const wanted = handoverAddresses(d);
    const all = Object.values(s.p.groupAddresses).map((g) => ({
      address: g.address === '1/0/1' ? '1/0/200' : g.address,
      name: g.name,
      dpt: null,
    }));
    const [gap] = etsLinkGaps(s.p, itemOf, {
      lines: [],
      groupAddresses: all,
      devices: [
        {
          address: d.physical!,
          name: 'Aktor',
          room: null,
          groupAddresses: ['1/0/200', '0/0/1'],
        },
      ],
    });
    expect(gap).toMatchObject({ physical: d.physical, linked: 2 });
    expect(gap!.missing).toEqual(wanted.filter((a) => a !== '1/0/1' && a !== '0/0/1'));
  });

  it('řádky seznamu jsou česky a drží pořadí přístrojů', () => {
    const { s } = setup();
    const rows = handoverRows(s.p, itemOf);
    const row = rows.find((r) => r.addresses.startsWith('1/0/1,'))!;
    expect(row).toMatchObject({ where: 'A', addresses: '1/0/1, 0/0/1', dpt: '1.001' });
    expect(row.what).toContain('spínání');
    expect(rows.at(-1)).toMatchObject({ device: 'Časový program', addresses: '0/0/1' });
    expect(rows.map((r) => r.what).join('\n')).toContain('Scéna 2 Odchod: spínání = vypnout');
  });
});
