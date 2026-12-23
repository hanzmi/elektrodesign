import { it, expect } from 'vitest';
import { lightWall, snapLightEnd } from './light-layout';
import { dot, sub } from './vec2';
const a = { x: 1000, y: 1000 },
  b = { x: 3000, y: 3000 },
  c = { x: 1000, y: 3000 };
it('přichytí konec kolmo i rovnoběžně k šikmé stěně, šikmý směr ponechá', () => {
  const w = lightWall([a, b, c], 0);
  expect(dot(sub(snapLightEnd(a, { x: 2000, y: 30 }, [w]), a), w.u)).toBeCloseTo(0);
  expect(dot(sub(snapLightEnd(a, { x: 2000, y: 1970 }, [w]), a), w.n)).toBeCloseTo(0);
  expect(snapLightEnd(a, c, [w])).toEqual(c);
});
it('kóty měří dovnitř místnosti v obou orientacích a posun drží druhou kótu', () => {
  for (const poly of [
    [a, b, c],
    [b, a, c],
  ]) {
    const w = lightWall(poly, 0);
    const m = w.measure(c);
    expect(m.offset).toBeCloseTo(Math.sqrt(2) * 1000);
    const moved = w.measure(w.locate(m.along, 500));
    expect(moved.offset).toBeCloseTo(500);
    expect(moved.along).toBeCloseTo(m.along);
  }
});
