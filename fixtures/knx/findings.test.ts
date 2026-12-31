import { describe, expect, it } from 'vitest';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import {
  type BusMember,
  type GroupAddress,
  type Id,
  type Project,
  createProject,
  createSeededIdGenerator,
} from '../../packages/core/src/index';
import {
  collectFindings,
  knxPlanCommands,
  planKnx,
  setGroupAddress,
} from '../../packages/electrical/src/index';
import { projectSchema } from '../../packages/io/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import cs from '../../apps/web/src/locales/cs.json';
import { findingText, remedy } from '../../apps/web/src/findingText';
import { type KnxHouse, buildKnxHouse, itemOf } from './house';

const profile = loadBuiltinProfile('CZ-2026-12');
const NEW_CODES = [
  'gaMissingStatus',
  'gaMissingDpt',
  'gaDptMismatch',
  'gaInvalid',
  'gaDuplicate',
  'gaUnlinked',
  'linkNoTarget',
  'cctSplitKeys',
  'paInvalid',
  'paDuplicate',
  'busSegmentFull',
  'busLineFull',
];
const find = (p: Project, code: string, of = itemOf) =>
  collectFindings(p, { itemOf: of, profile }).filter((f) => f.code === code);
const knxCodes = (p: Project) =>
  collectFindings(p, { itemOf, profile })
    .map((f) => f.code)
    .filter((c) => NEW_CODES.includes(c));
const addressed = () => {
  const s = buildKnxHouse();
  for (const c of knxPlanCommands(
    planKnx(
      s.p,
      { groupAddresses: 'all', busAddresses: true },
      { itemOf, ids: s.ids, templates: ROOM_TEMPLATES },
    ),
  ))
    s.run(c);
  return s;
};
/** Upraví adresu mimo příkazy (stav, který příkaz nepustí, ale soubor by ho mohl nést). */
const edit = (s: KnxHouse, address: string, over: Partial<GroupAddress> | null) => {
  const g = Object.values(s.p.groupAddresses).find((x) => x.address === address)!;
  const groupAddresses = { ...s.p.groupAddresses };
  if (over) groupAddresses[g.id] = { ...g, ...over };
  else delete groupAddresses[g.id];
  s.p = { ...s.p, groupAddresses };
};

describe('kontroly KNX', () => {
  it('každý kód má text i doporučení', () => {
    for (const code of NEW_CODES) {
      expect(cs.findings).toHaveProperty(code);
      expect(findingText(code, {})).not.toBe(code);
      expect(remedy(code)).not.toBe('');
    }
  });

  it('vygenerované adresy nemají chybu; hlásí se jen funkce bez vazby a dvě klávesy na CCT', () => {
    expect(new Set(knxCodes(addressed().p))).toEqual(new Set(['gaUnlinked', 'cctSplitKeys']));
  });

  it('povel bez stavového objektu', () => {
    const s = addressed();
    edit(s, '1/3/1', null);
    expect(find(s.p, 'gaMissingStatus').map((f) => [f.severity, f.params])).toEqual([
      [
        'warning',
        {
          address: '1/0/1',
          name: '101 Zádveří – Stropní svítidlo – spínání',
          role: 'stav spínání',
        },
      ],
    ]);
  });

  it('chybějící a neodpovídající datový typ', () => {
    const s = addressed();
    edit(s, '1/0/1', { dpt: null });
    edit(s, '1/0/2', { dpt: '5.001' });
    expect(find(s.p, 'gaMissingDpt').map((f) => f.params?.['address'])).toEqual(['1/0/1']);
    expect(find(s.p, 'gaDptMismatch').map((f) => f.params)).toMatchObject([
      { address: '1/0/2', dpt: '5.001', expected: '1.001' },
    ]);
  });

  it('adrese z dřívější verze bez role se typ odvodí z funkce', () => {
    const s = buildKnxHouse();
    s.run(
      setGroupAddress({
        target: { kind: 'channel', panelDeviceId: s.panel['AK2']!, channel: 1 },
        function: 'switch',
        address: '1/0/1',
        name: 'Stará',
      }),
    );
    expect(knxCodes(s.p)).not.toContain('gaMissingDpt');
    expect(knxCodes(s.p)).not.toContain('gaDptMismatch');
  });

  it('duplicitní a neplatná skupinová adresa', () => {
    const s = addressed();
    edit(s, '1/0/2', { address: '1/0/1' });
    edit(s, '1/0/3', { address: '0/0/0' });
    edit(s, '1/0/4', { address: '1/9/4' });
    expect(find(s.p, 'gaDuplicate')).toHaveLength(1);
    expect(
      find(s.p, 'gaInvalid')
        .map((f) => f.params?.['address'])
        .sort(),
    ).toEqual(['0/0/0', '1/9/4']);
    expect(find(s.p, 'gaDuplicate')[0]!.severity).toBe('error');
  });

  it('duplicitní a neplatná fyzická adresa', () => {
    const s = addressed();
    const [a, b, c] = Object.values(s.p.busMembers) as [BusMember, BusMember, BusMember];
    s.p = {
      ...s.p,
      busMembers: {
        ...s.p.busMembers,
        [b.id]: { ...b, index: a.index },
        [c.id]: { ...c, index: 256 },
      },
    };
    expect(find(s.p, 'paDuplicate')).toHaveLength(1);
    expect(find(s.p, 'paInvalid').map((f) => f.params?.['address'])).toEqual(['1.1.256']);
  });

  it('adresa bez vazby jednou za funkci, čidla a kontakty ne', () => {
    const s = addressed();
    const names = find(s.p, 'gaUnlinked').map((f) => String(f.params?.['name']));
    expect(names.some((n) => n.startsWith('101 Zádveří – Stropní svítidlo'))).toBe(true);
    expect(names.some((n) => /kontakt|pohybu/.test(n))).toBe(false);
    // CCT pásky i jednobarevný pásek obýváku mají klávesu, byť na druhém kanálu
    expect(names.some((n) => n.startsWith('102') && n.includes('LED'))).toBe(false);
    expect(new Set(names).size).toBe(names.length);
  });

  it('vazba na kanál, na kterém nic není', () => {
    const s = buildKnxHouse();
    expect(find(s.p, 'linkNoTarget')).toEqual([]);
    const link = Object.values(s.p.controlLinks)[0]!;
    const with_ = (channel: number, panelDeviceId = s.panel['AK2']!): Project => ({
      ...s.p,
      controlLinks: {
        ...s.p.controlLinks,
        [link.id]: { ...link, target: { kind: 'channel', panelDeviceId, channel } },
      },
    });
    expect(find(with_(8), 'linkNoTarget')).toHaveLength(1);
    expect(find(with_(1), 'linkNoTarget')).toEqual([]);
    expect(find(with_(1, 'nic' as Id), 'linkNoTarget')).toHaveLength(1);
  });

  it('dvě klávesy ovládají zvlášť dva kanály jednoho CCT pásku', () => {
    const s = buildKnxHouse();
    const found = find(s.p, 'cctSplitKeys');
    // první pásek má klávesu jen na jednom kanálu, druhý na obou
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      severity: 'warning',
      entity: { kind: 'device', id: s.devices['livingButton'] },
      params: { keys: '4 → C, 1 → D' },
    });
  });

  it('změna počtu kanálů aktoru ukáže vazbu mimo rozsah', () => {
    const s = buildKnxHouse();
    const id = s.panel['AK3']!;
    s.p = {
      ...s.p,
      panelDevices: { ...s.p.panelDevices, [id]: { ...s.p.panelDevices[id]!, channels: 3 } },
    };
    const [idle, ...rest] = find(s.p, 'linkNoTarget');
    expect(rest).toEqual([]);
    expect(idle!.params['controls']).toMatch(/ \(1\)$/);
  });
});

describe('kapacita linie TP1', () => {
  /** Linie s `n` přístroji; `tp1` je typ z katalogu (null = neuvedený). */
  const line = (n: number, tp1: '64' | '256' | null) => {
    const ids = createSeededIdGenerator(9);
    const p = createProject({ name: 'L' }, ids);
    const lineId = ids.next();
    const base = { origin: 'manual' as const, locked: false };
    const floorId = ids.next();
    const project: Project = {
      ...p,
      busLines: {
        [lineId]: { ...base, id: lineId, area: 1, line: 1, panelId: null, supplyMa: 640 },
      } as Project['busLines'],
    };
    const devices: Project['devices'] = {};
    const busMembers: Project['busMembers'] = {};
    for (let index = 0; index < n; index++) {
      const deviceId = ids.next();
      const id = ids.next();
      devices[deviceId] = {
        ...base,
        id: deviceId,
        floorId,
        catalogCode: 'GEN-KNX-TL1',
        label: '',
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      } as unknown as Project['devices'][Id];
      busMembers[id] = { ...base, id, lineId, index, member: { kind: 'device', deviceId } };
    }
    const of = (code: string) => {
      const item = itemOf(code);
      return item?.knx ? { ...item, knx: { ...item.knx, tp1 } } : item;
    };
    const p2 = { ...project, devices, busMembers };
    return [find(p2, 'busSegmentFull', of), find(p2, 'busLineFull', of)] as const;
  };

  it('segment: 64 přístrojů TP1-64 (i neuvedeného typu) projde, 65 ne', () => {
    for (const tp1 of ['64', null] as const) {
      expect(line(64, tp1)).toEqual([[], []]);
      const [segment, full] = line(65, tp1);
      expect(segment).toMatchObject([{ severity: 'error', params: { count: 65, units: 260 } }]);
      expect(full).toEqual([]);
    }
  });

  it('linie: 256 přístrojů TP1-256 projde, 257 ne', () => {
    expect(line(256, '256')).toEqual([[], []]);
    const [segment, full] = line(257, '256');
    expect(segment).toEqual([]);
    expect(full).toMatchObject([{ severity: 'error', params: { count: 257, max: 256 } }]);
  });
});

it('projekt s kompletními adresami se uloží a načte beze změny', () => {
  const s = addressed();
  expect(projectSchema.parse(JSON.parse(JSON.stringify(s.p)))).toEqual(s.p);
});
