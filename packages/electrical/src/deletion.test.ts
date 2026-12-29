import {
  type Command,
  type Id,
  type Project,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
} from '@ed/core';
import { placeDevice, setDeviceFlags } from '@ed/geometry';
import { addRackDevice, createRack, updateRackDevice } from '@ed/lowvoltage';
import { beforeEach, describe, expect, it } from 'vitest';
import { addPanelDevice, createPanel } from './connection-commands';
import { deletionOf } from './deletion';

const ids = createSeededIdGenerator(5);
let h: History;
const p = (): Project => h.state;
const run = (c: Command) => h.execute(c, { ids, actor: 'user' });
const place = (catalogCode: string): Id => {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p().floorOrder[0]!,
      catalogCode,
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: null,
    }),
  );
  return id;
};
const apply = (d: ReturnType<typeof deletionOf>) =>
  h.executeBatch(d.commands, { ids, actor: 'user' }, d.label);

beforeEach(() => {
  h = new History(createProject({ name: 'E' }, ids));
  run(addFloor({ name: '1.NP' }));
});

describe('mazání objektů', () => {
  it('výběr smaže jako jeden krok, opakované a chybějící vynechá', () => {
    const a = place('GEN-ZAS-1');
    const b = place('GEN-ZAS-1');
    const before = p();
    const targets = [a, b, a, 'neni' as Id].map((id) => ({ kind: 'device' as const, id }));
    const d = deletionOf(p(), targets);
    expect(d).toMatchObject({ label: 'device.remove', locked: [], contents: 0 });
    expect(d.commands).toHaveLength(2);
    apply(d);
    expect(p().devices).toEqual({});
    expect(h.past.at(-1)?.commands).toEqual([{ type: 'device.remove', count: 2 }]);
    h.undo();
    expect(p()).toEqual(before);
  });

  it('zamčený prvek hlásí', () => {
    const a = place('GEN-ZAS-1');
    const b = place('GEN-ZAS-1');
    run(setDeviceFlags({ id: b, locked: true }));
    expect(
      deletionOf(p(), [
        { kind: 'device', id: a },
        { kind: 'device', id: b },
      ]).locked,
    ).toEqual([b]);
  });

  it('u skříně spočítá vybavení a respektuje zámek uvnitř', () => {
    const box = place('GEN-RZV');
    const panelId = ids.next();
    run(createPanel({ id: panelId, deviceId: box, label: 'RP' }));
    for (const label of ['FA1', 'FA2']) run(addPanelDevice({ panelId, kind: 'breaker', label }));
    expect(deletionOf(p(), [{ kind: 'device', id: box }])).toMatchObject({
      locked: [],
      contents: 2,
    });

    const cabinet = place('GEN-RACK');
    const rackId = ids.next();
    const sw = ids.next();
    run(createRack({ id: rackId, deviceId: cabinet, label: 'DR1', heightU: 9 }));
    run(addRackDevice({ id: sw, rackId, kind: 'switch', label: 'SW1', ports: 8 }));
    run(updateRackDevice({ id: sw, locked: true }));
    expect(deletionOf(p(), [{ kind: 'device', id: cabinet }])).toMatchObject({
      locked: [cabinet],
      contents: 1,
    });
    expect(deletionOf(p(), [{ kind: 'rackDevice', id: sw }]).locked).toEqual([sw]);
  });

  it('prázdný výběr nemá co mazat', () => {
    expect(deletionOf(p(), [])).toEqual({ commands: [], label: '', locked: [], contents: 0 });
  });
});
