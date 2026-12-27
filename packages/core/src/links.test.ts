import { describe, expect, it } from 'vitest';
import { createSeededIdGenerator } from './ids';
import { connectionOfDevice } from './links';
import { type Connection, type Project, createProject } from './model';

const ids = createSeededIdGenerator(1);
const base = createProject({ name: 'Test' }, ids);
const [a, b, c] = [ids.next(), ids.next(), ids.next()];
const link = (deviceId: typeof a, to: typeof a) =>
  ({ id: ids.next(), deviceId, to: { kind: 'device', deviceId: to } }) as unknown as Connection;
const withLinks = (...list: Connection[]): Project => ({
  ...base,
  connections: Object.fromEntries(list.map((x) => [x.id, x])),
});

describe('connectionOfDevice', () => {
  it('ve zmrazeném stavu vrací totéž co přímé hledání, i při dvou připojeních', () => {
    const p = withLinks(link(a, b), link(a, c), link(b, c));
    const expected = [a, b, c].map((id) => connectionOfDevice(p, id));
    Object.freeze(p.connections);
    expect([a, b, c].map((id) => connectionOfDevice(p, id))).toEqual(expected);
    expect(expected[2]).toBeUndefined();
  });

  it('nezmrazený projekt nemá mezipaměť, změna se projeví hned', () => {
    const p = withLinks(link(a, b));
    expect(connectionOfDevice(p, b)).toBeUndefined();
    const added = link(b, c);
    (p.connections as Record<string, Connection>)[added.id] = added;
    expect(connectionOfDevice(p, b)).toBe(added);
  });
});
