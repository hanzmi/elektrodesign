import { it, expect } from 'vitest';
import { groupMix, lightingResult, type roomLighting } from './roomLighting';

/** Dva spojené CCT pásky (6 + 8 W/m, 400 + 1200 lm/m), každý na jiném výstupu, a jeden samostatný. */
function scene() {
  const light = (id: string) => ({
    d: { id },
    cct: true,
    length: 1,
    warmShare: 0.25,
    channelW: [6, 8],
    light: { lumens: 1600 },
    values: [100],
  });
  return {
    g: { points: [{ x: 0, y: 0 }] },
    lights: ['a', 'b', 'c'].map(light),
    groups: new Map([
      ['a', 'g'],
      ['b', 'g'],
      ['c', 'c'],
    ]),
    outputs: new Map([['a', 'panel/1']]),
  } as unknown as ReturnType<typeof roomLighting>;
}

it('kanály CCT celé skupiny se regulují odděleně, i když má každý úsek jiný výstup', () => {
  const s = scene();
  const r = lightingResult(s, {}, groupMix(s, { g: [100, 0] }));
  expect(['a', 'b', 'c'].map((id) => r.output.get(id as never)!.watts)).toEqual([6, 6, 14]);
  expect(r.output.get('b' as never)!.flux).toBe(400);
  expect(r.avg).toBeCloseTo(25 + 25 + 100);
});

it('společný jas násobí oba kanály skupiny', () => {
  const s = scene();
  const r = lightingResult(s, { g: 50 }, groupMix(s, { g: [50, 100] }));
  expect(r.output.get('a' as never)!.watts).toBe(5.5);
  expect(r.output.get('b' as never)!.watts).toBe(5.5);
});
