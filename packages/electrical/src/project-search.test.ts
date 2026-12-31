import type { CatalogItem } from '@ed/catalog';
import type { Device, Id, Project } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { findObjects, objectPoints, searchIndex, type SearchNames } from './project-search';

const names: SearchNames = {
  unnamed: 'Místnost',
  panelDevice: (k) => (k === 'breaker' ? 'Jistič' : k),
  rackDevice: (k) => k,
  unit: (k) => k,
  wall: 'Stěna',
  opening: 'Otvor',
  cable: 'Kabel',
  foundation: (k) => k,
};
const itemOf = (code: string) =>
  ({ code, name: 'Zásuvka 230 V', category: 'socket' }) as unknown as CatalogItem;
const id = (s: string) => s.padEnd(26, '0') as Id;

/** Dvě podlaží, na každém místnost Ložnice; zásuvky a jeden obvod. */
function project(devices = 3): Project {
  const floors = [id('01FLOORA'), id('01FLOORB')];
  const square = (o: number) => [
    { x: o, y: 0 },
    { x: o + 3000, y: 0 },
    { x: o + 3000, y: 3000 },
    { x: o, y: 3000 },
  ];
  const room = (n: string, floorId: Id) => ({
    id: id(n),
    floorId,
    name: 'Ložnice',
    number: '',
    boundary: { kind: 'manual', polygon: square(0) },
  });
  const list = Array.from({ length: devices }, (_, i) => ({
    id: id(`01DEV${String(i).padStart(6, '0')}`),
    floorId: floors[i % 2]!,
    catalogCode: 'GEN-ZAS-1',
    placement: { kind: 'free', x: 500 + (i % 2000), y: 500, rotationDeg: 0 },
    mounting: { heightMm: 300 },
  }));
  return {
    floors: {
      [floors[0]!]: { id: floors[0], name: '1.NP' },
      [floors[1]!]: { id: floors[1], name: '2.NP' },
    },
    floorOrder: floors,
    rooms: Object.fromEntries(
      [room('01ROOMA', floors[0]!), room('01ROOMB', floors[1]!)].map((r) => [r.id, r]),
    ),
    walls: { [id('01WALLA')]: { id: id('01WALLA'), floorId: floors[0] } },
    wallNodes: {},
    openings: {},
    devices: Object.fromEntries(list.map((d) => [d.id, d])) as unknown as Record<Id, Device>,
    assemblies: {},
    panels: { [id('01PANEL')]: { id: id('01PANEL'), deviceId: list[0]?.id, label: 'RP' } },
    panelDevices: Object.fromEntries(
      ['FA10', 'FA1', 'FA2'].map((label) => [
        id('01PD' + label + 'X'),
        {
          id: id('01PD' + label + 'X'),
          panelId: id('01PANEL'),
          label,
          kind: 'breaker',
          characteristic: 'B',
          ratedCurrentA: 16,
        },
      ]),
    ),
    connections: {},
    racks: {},
    rackDevices: {},
    units: {},
    groupAddresses: {},
    routes: {},
    foundation: null,
    invoices: [{ supplier: 'Tajný dodavatel', number: 'F-1' }],
    diary: [{ work: 'Tajný zápis' }],
  } as unknown as Project;
}
const find = (p: Project, q: string) => findObjects(searchIndex(p, itemOf, names), q);

describe('hledání objektů (#151)', () => {
  it('stejnojmenné místnosti rozliší podlaží a najde je i bez diakritiky', () => {
    const p = project();
    const rooms = find(p, 'loznice').filter((o) => o.kind === 'room');
    expect(rooms.map((o) => [o.label, p.floors[o.floorId!]!.name])).toEqual([
      ['Ložnice', '1.NP'],
      ['Ložnice', '2.NP'],
    ]);
    expect(find(p, 'loznice 2.np').filter((o) => o.kind === 'room')).toHaveLength(1);
  });

  it('obvod: přesné označení první, pak přirozené pořadí', () => {
    const p = project();
    expect(find(p, 'fa1').map((o) => o.label)).toEqual(['RP/FA1', 'RP/FA10']);
    expect(find(p, 'jistic b16a')).toHaveLength(3);
    expect(find(p, 'RP/FA2')[0]).toMatchObject({ kind: 'circuit', detail: 'Jistič B16 A' });
  });

  it('shodné prvky odliší konec ID, ID najde i stěnu beze jména', () => {
    const p = project();
    const found = find(p, 'zasuvka 230v 1.np');
    expect(found).toHaveLength(2);
    expect(found.every((o) => o.tail.length === 4)).toBe(true);
    expect(find(p, '01WALLA')).toMatchObject([{ kind: 'wall', label: 'Stěna' }]);
    expect(find(p, 'stena')).toEqual([]);
    expect(find(p, '01dev000001')).toMatchObject([{ kind: 'device' }]);
  });

  it('deník ani doklady nehledá, prázdný dotaz nic nevrátí', () => {
    expect(find(project(), 'tajny')).toEqual([]);
    expect(find(project(), '  ')).toEqual([]);
  });

  it('body pro přiblížení', () => {
    const p = project();
    expect(objectPoints(p, 'room', id('01ROOMA'))).toHaveLength(4);
    expect(objectPoints(p, 'device', id('01DEV000001'))).toEqual([{ x: 501, y: 500 }]);
    expect(objectPoints(p, 'wall', id('01NIC'))).toEqual([]);
  });

  it('velký projekt: jedno hledání v 5 000 prvcích pod 100 ms', () => {
    const index = searchIndex(project(5000), itemOf, names);
    const from = performance.now();
    expect(findObjects(index, 'zasuvka loznice')).toHaveLength(5000);
    expect(performance.now() - from).toBeLessThan(100);
  });

  it('najde prvek podle vlastního označení a výrobek nechá v podrobnostech', () => {
    const p = project(1);
    const [d] = Object.values(p.devices);
    const own = { ...p, devices: { [d!.id]: { ...d!, label: 'Zásuvka za televizí' } } };
    const [found] = findObjects(searchIndex(own, itemOf, names), 'za televizi');
    expect(found).toMatchObject({ kind: 'device', id: d!.id, label: 'Zásuvka za televizí' });
    expect(found!.detail).toContain('Zásuvka 230 V');
  });
});
