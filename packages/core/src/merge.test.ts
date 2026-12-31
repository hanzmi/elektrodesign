import { expect, it } from 'vitest';
import { addFloor } from './commands';
import { execute } from './command';
import { createSeededIdGenerator, type Id } from './ids';
import { mergeProjects } from './merge';
import { type Project, createProject } from './model';

const ids = createSeededIdGenerator(1);
const start = (): Project => {
  let p = createProject({ name: 'Dům' }, ids);
  for (const name of ['1.NP', '2.NP'])
    p = execute(p, addFloor({ name }), { ids, actor: 'user' }).state;
  return p;
};
const base = start();
const [ground, upper] = base.floorOrder as [Id, Id];
const edit = (change: (p: Project) => void): Project => {
  const p = structuredClone(base);
  change(p);
  return p;
};
const contact = (id: string, name: string) => ({ id, name }) as never;

it('beze změny na jedné straně platí druhá strana', () => {
  const mine = edit((p) => (p.name = 'Chata'));
  expect(mergeProjects(base, mine, base)).toEqual({ project: mine, conflicts: [] });
  expect(mergeProjects(base, base, mine)).toEqual({ project: mine, conflicts: [] });
});

it('spojí změny různých údajů i různých prvků', () => {
  const mine = edit((p) => {
    p.floors[ground]!.name = 'Přízemí';
    p.contacts = [contact('a', 'Elektrikář')];
  });
  const theirs = edit((p) => {
    p.floors[upper]!.name = 'Podkroví';
    p.contacts = [contact('b', 'Zedník')];
    p.mainBreakerA = 25;
  });
  const { project, conflicts } = mergeProjects(base, mine, theirs);
  expect(conflicts).toEqual([]);
  expect(project.floors[ground]!.name).toBe('Přízemí');
  expect(project.floors[upper]!.name).toBe('Podkroví');
  expect(project.contacts!.map((c) => c.name)).toEqual(['Elektrikář', 'Zedník']);
  expect(project.mainBreakerA).toBe(25);
});

it('stejný prvek změněný na obou stranách je střet, zůstane moje verze celá', () => {
  const mine = edit((p) => (p.floors[ground]!.name = 'Přízemí'));
  const theirs = edit((p) => {
    p.floors[ground]!.name = 'Parter';
    p.floors[ground]!.clearHeightMm = 2700;
  });
  const { project, conflicts } = mergeProjects(base, mine, theirs);
  expect(project.floors[ground]).toEqual(mine.floors[ground]);
  expect(conflicts).toEqual([{ field: 'floors', id: ground, kept: 'mine' }]);
});

it('smazání na jedné straně platí, změna na druhé straně ho přebije', () => {
  const removed = edit((p) => {
    delete p.floors[upper];
    p.floorOrder = [ground];
  });
  expect(mergeProjects(base, base, removed).project.floorOrder).toEqual([ground]);
  const renamed = edit((p) => (p.floors[upper]!.name = 'Podkroví'));
  const mine = mergeProjects(base, renamed, removed);
  expect(mine.project.floors[upper]!.name).toBe('Podkroví');
  expect(mine.conflicts).toEqual([{ field: 'floors', id: upper, kept: 'mine' }]);
  const theirs = mergeProjects(base, removed, renamed);
  expect(theirs.project.floors[upper]!.name).toBe('Podkroví');
  expect(theirs.conflicts).toEqual([{ field: 'floors', id: upper, kept: 'theirs' }]);
  // vrácené podlaží patří i do pořadí
  expect(mine.project.floorOrder).toEqual([ground, upper]);
  expect(theirs.project.floorOrder).toEqual([ground, upper]);
});

it('seznam bez id a hodnota změněná na obou stranách se nemíchá', () => {
  const mine = edit((p) => (p.name = 'A'));
  const theirs = edit((p) => (p.name = 'B'));
  expect(mergeProjects(base, mine, theirs)).toEqual({
    project: mine,
    conflicts: [{ field: 'name', id: null, kept: 'mine' }],
  });
});

it('jiná stavba se sloučit nedá a vstupy zůstanou beze změny', () => {
  expect(() => mergeProjects(base, base, start())).toThrow();
  const before = structuredClone(base);
  mergeProjects(
    base,
    base,
    edit((p) => (p.name = 'X')),
  );
  expect(base).toEqual(before);
});
