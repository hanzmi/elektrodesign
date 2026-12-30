import { expect, it } from 'vitest';
import { availableFunction, functionById } from './functions';
import { readDisabled, professionDefaults, routeProfession, unitProfession } from './professions';
import { useProjectStore } from './store';

it('Domů nejde skrýt ani poškozenou volbou', () => {
  expect(readDisabled('["home","wiring","site","wiring","other"]')).toEqual(['wiring', 'site']);
  expect(readDisabled('{')).toEqual([]);
});
it('Rozpočet patří k Řízení a dřívější vypnutí samotného Rozpočtu neplatí', () => {
  expect(readDisabled('["budget"]')).toEqual([]);
  for (const id of ['budget.summary', 'budget.actual']) {
    expect(availableFunction(functionById.get(id)!, [])).toBe(true);
    expect(availableFunction(functionById.get(id)!, ['site'])).toBe(false);
  }
});
it('Elektro zahrnuje slaboproud, rozvaděče i osvětlení', () => {
  for (const id of [
    'network.rack',
    'network.alarm',
    'panels.panel',
    'plan.energy',
    'plan.lighting',
    'wiring.knx',
    'plan.route',
  ]) {
    expect(availableFunction(functionById.get(id)!, ['wiring'])).toBe(false);
  }
  expect(availableFunction(functionById.get('home.settings')!, ['wiring', 'plan'])).toBe(true);
});
it('změna profese nepřenese médium a průměr předchozího potrubí', () => {
  const settings = useProjectStore.getState().settings;
  const water = {
    ...settings,
    routePipe: { discipline: 'water' as const, diameterMm: 30, medium: 'cold' as const },
  };
  const vent = professionDefaults('ventilation', water);
  expect(vent.routePipe).toEqual({ discipline: 'ventilation', medium: 'supplyAir' });
  expect(professionDefaults('wiring', water).routePipe).toBeNull();
  expect(unitProfession('manifold')).toBe('heating');
  expect(routeProfession('waste')).toBe('water');
  expect(unitProfession('earthRod')).toBe('wiring');
});
