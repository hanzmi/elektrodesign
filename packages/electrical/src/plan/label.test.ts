import { expect, it } from 'vitest';
import { labelOrientation, labelRowShift } from './label';

it('popisek vede od značky do místnosti a je čitelný zleva nebo zdola', () => {
  expect(labelOrientation({ x: 1, y: 0 })).toEqual({ angle: 0, anchor: 'start' });
  expect(labelOrientation({ x: -1, y: 0 })).toEqual({ angle: 0, anchor: 'end' });
  // horní stěna, prvek míří dolů: text končí u značky
  expect(labelOrientation({ x: 0, y: 1 })).toEqual({ angle: -90, anchor: 'end' });
  expect(labelOrientation({ x: 0, y: -1 })).toEqual({ angle: -90, anchor: 'start' });
  // zaokrouhlení goniometrie směr nezmění
  expect(labelOrientation({ x: 6e-17, y: 1 }).angle).toBe(-90);
});

it('další řádek leží pod prvním ve směru čtení', () => {
  expect(labelRowShift(0, 2)).toEqual({ x: 0, y: 2 });
  expect(labelRowShift(-90, 2)).toEqual({ x: 2, y: 0 });
});
