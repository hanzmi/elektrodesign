import { beforeEach, expect, it } from 'vitest';
import type { Id } from '@ed/core';
import cs from './locales/cs.json';
import {
  FUNCTIONS,
  functionById,
  functionRefusal,
  movePin,
  readPins,
  togglePin,
  usePins,
} from './functions';

const text = (key: string) =>
  key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], cs);

beforeEach(() => usePins.setState({ pins: [] }));

it('každá funkce má jedinečné označení, název, oblast a dřívější názvy', () => {
  expect(functionById.size).toBe(FUNCTIONS.length);
  for (const x of FUNCTIONS)
    for (const key of [x.name, `search.area.${x.area}`, `search.words.${x.id}`])
      expect(text(key), key).toEqual(expect.any(String));
});

it('připnutí, pořadí a odebrání; kraj ani cizí označení nic nezmění', () => {
  togglePin('plan.wall');
  togglePin('wiring.routes');
  togglePin('site.diary');
  movePin('site.diary', -1);
  expect(usePins.getState().pins).toEqual(['plan.wall', 'site.diary', 'wiring.routes']);
  movePin('plan.wall', -1);
  movePin('wiring.routes', 1);
  movePin('nic', 1);
  togglePin('site.diary');
  expect(usePins.getState().pins).toEqual(['plan.wall', 'wiring.routes']);
});

it('z úložiště vynechá neznámé, opakované a poškozené', () => {
  expect(readPins('["plan.wall","stara.funkce","plan.wall",3]')).toEqual(['plan.wall']);
  expect(readPins('{')).toEqual([]);
  expect(readPins('{"a":1}')).toEqual([]);
  expect(readPins(null)).toEqual([]);
});

it('jednoduchý režim a chybějící podlaží mají stejná omezení jako lišta', () => {
  const at = (id: string, simple: boolean, floorId: Id | null) =>
    functionRefusal(functionById.get(id)!, { simple, floorId });
  const floor = 'f' as Id;
  expect(at('wiring.cables', true, floor)).toBe('search.fullOnly');
  expect(at('wiring.cables', false, floor)).toBeNull();
  expect(at('wiring.propose', true, floor)).toBeNull();
  expect(at('wiring.routes', true, floor)).toBeNull();
  expect(at('plan.lighting', false, null)).toBe('search.noFloor');
  expect(at('plan.wall', true, floor)).toBeNull();
});
