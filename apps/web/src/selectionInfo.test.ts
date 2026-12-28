import type { Finding } from '@ed/rules';
import type { Id, Project } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { customOf, findingsOf } from './selectionInfo';

const id = (s: string) => s as Id;
const project = (over: object) =>
  ({ devices: {}, cables: {}, rooms: {}, openings: {}, assemblies: {}, ...over }) as Project;
const finding = (kind: string, of: string, severity = 'warning', ruleId = 'R') =>
  ({ ruleId, severity, code: 'x', params: {}, entity: { kind, id: of } }) as unknown as Finding;

describe('ruční odchylky', () => {
  const cable = {
    deviceId: 'd',
    kind: 'power',
    cableType: 'CYKY-J 5×2,5',
    viaRoutes: [],
    free: true,
  };
  const p = project({
    devices: { d: { installMode: 'knx', cableEntry: null } },
    cables: { c: cable, x: { ...cable, deviceId: 'jiný', locked: true } },
    rooms: { r: { floorBuildUpMm: 0 } },
  });
  it('u prvku vypíše i jeho kabely, u kabelu jen kabel', () => {
    expect(customOf(p, { kind: 'device', id: id('d') })).toEqual([
      'installMode',
      'cableType',
      'cableFree',
    ]);
    expect(customOf(p, { kind: 'cable', id: id('d'), cable: 'power' })).toEqual([
      'cableType',
      'cableFree',
    ]);
    expect(customOf(p, { kind: 'cable', id: id('d'), cable: 'bus' })).toEqual([]);
  });
  it('nulová skladba je zadaná hodnota', () => {
    expect(customOf(p, { kind: 'room', id: id('r') })).toEqual(['floorBuildUp']);
    expect(customOf(p, null)).toEqual([]);
  });
});

it('nálezy výběru: rámeček sbírá své prvky, rady a cizí objekty vynechá', () => {
  const p = project({ assemblies: { a: { members: ['d', 'e'] } } });
  const all = [
    finding('device', 'd'),
    finding('device', 'e', 'error', 'CABLE'),
    finding('device', 'd', 'info'),
    finding('device', 'z'),
    finding('room', 'd'),
  ];
  expect(findingsOf(p, all, { kind: 'assembly', id: id('a') })).toEqual([all[0], all[1]]);
  expect(findingsOf(p, all, { kind: 'device', id: id('d') })).toEqual([all[0]]);
  expect(findingsOf(p, all, { kind: 'cable', id: id('e'), cable: 'power' })).toEqual([all[1]]);
  expect(findingsOf(p, all, null)).toEqual([]);
});
