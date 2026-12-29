import { describe, expect, it, vi } from 'vitest';
import { addFloor, renameProject } from './commands';
import { History } from './history';
import { fixture } from './testing';

describe('History', () => {
  it('undo/redo vrátí bajtově stejné stavy', () => {
    const { project, user } = fixture();
    const h = new History(project);
    const snapshots = [JSON.stringify(h.state)];
    h.execute(renameProject({ name: 'A' }), user);
    snapshots.push(JSON.stringify(h.state));
    h.execute(addFloor({ name: '1.NP' }), user);
    snapshots.push(JSON.stringify(h.state));

    expect(h.undoLabel).toBe('floor.add');
    h.undo();
    expect(JSON.stringify(h.state)).toBe(snapshots[1]);
    h.undo();
    expect(JSON.stringify(h.state)).toBe(snapshots[0]);
    expect(h.canUndo).toBe(false);
    expect(h.undo()).toBe(h.state);

    expect(h.redoLabel).toBe('project.rename');
    h.redo();
    h.redo();
    expect(JSON.stringify(h.state)).toBe(snapshots[2]);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBe(h.state);
  });

  it('dávka je jeden krok historie', () => {
    const { project, auto } = fixture();
    const h = new History(project);
    h.executeBatch(
      [addFloor({ name: '1.NP' }), addFloor({ name: '2.NP' }), renameProject({ name: 'Návrh' })],
      auto,
      'Automatický návrh',
    );
    expect(h.state.floorOrder).toHaveLength(2);
    expect(h.undoLabel).toBe('Automatický návrh');
    h.undo();
    expect(h.state).toEqual(project);
    expect(h.canUndo).toBe(false);
  });

  it('selhání uprostřed dávky nezmění stav ani historii', () => {
    const { project, user } = fixture();
    const h = new History(project);
    expect(() =>
      h.executeBatch([addFloor({ name: 'ok' }), renameProject({ name: '' })], user, 'x'),
    ).toThrow();
    expect(h.state).toBe(project);
    expect(h.canUndo).toBe(false);
  });

  it('nový příkaz zahodí redo; prázdná změna se nezapisuje', () => {
    const { project, user } = fixture();
    const h = new History(project);
    h.execute(renameProject({ name: 'A' }), user);
    h.undo();
    h.execute(renameProject({ name: 'B' }), user);
    expect(h.canRedo).toBe(false);
    h.execute(renameProject({ name: 'B' }), user);
    h.undo();
    expect(h.state.name).toBe('Test');
  });

  it('posluchači dostanou nový stav, reset vymaže historii', () => {
    const { project, user } = fixture();
    const h = new History(project);
    const fn = vi.fn();
    const off = h.subscribe(fn);
    h.execute(renameProject({ name: 'A' }), user);
    expect(fn).toHaveBeenLastCalledWith(h.state);
    h.reset(project);
    expect(h.canUndo).toBe(false);
    expect(h.undoLabel).toBeNull();
    expect(h.redoLabel).toBeNull();
    off();
    h.execute(renameProject({ name: 'C' }), user);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

it('spojí opakované změny jednoho gesta a zachová pořadí při zpět a vpřed', () => {
  const { project, user } = fixture();
  const h = new History(project);
  const group = Symbol();
  const change = (name: string, key: symbol) =>
    h.executeBatch([renameProject({ name })], user, 'změna', key);
  change('A', group);
  change('B', group);
  change('C', Symbol());
  expect(h.undo().name).toBe('B');
  expect(h.undo()).toEqual(project);
  expect(h.canUndo).toBe(false);
  expect(h.redo().name).toBe('B');
  change('D', group);
  expect(h.canRedo).toBe(false);
  expect(h.undo().name).toBe('B');
});

it('krok zná své příkazy a čas; Zpět a Znovu ho přesune beze změny', () => {
  const { project, user } = fixture();
  const h = new History(project);
  const from = Date.now();
  h.executeBatch(
    [addFloor({ name: 'A' }), addFloor({ name: 'B' }), renameProject({ name: 'X' })],
    user,
    'Návrh',
  );
  const [entry] = h.past;
  expect(entry).toMatchObject({
    label: 'Návrh',
    commands: [
      { type: 'floor.add', count: 2 },
      { type: 'project.rename', count: 1 },
    ],
  });
  expect(entry!.at).toBeGreaterThanOrEqual(from);
  h.undo();
  expect(h.past).toEqual([]);
  expect(h.future).toEqual([entry]);
  h.redo();
  expect(h.past[0]).toBe(entry);
});
