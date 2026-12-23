import { expect, it } from 'vitest';
import { placeToolbar } from './toolbarPlacement';

const size = { w: 184, h: 44 };
const canvas = { width: 1300, height: 640 };
const at = (x: number, y: number) => ({ left: x, right: x, top: y, bottom: y });
/** Svislá kóta s popiskem vpravo od čáry. */
const dim = (x: number, top: number, bottom: number) => ({
  left: x - 6,
  right: x + 90,
  top,
  bottom,
});

it('bez kót je lišta uprostřed nad prvkem, u horního okraje pod ním', () => {
  expect(placeToolbar(at(600, 300), size, canvas, 22, [])).toEqual({ x: 508, y: 204 });
  expect(placeToolbar(at(600, 60), size, canvas, 22, [])).toEqual({ x: 508, y: 88 });
});

it('svislé kótě uhne doleva, u levého okraje doprava za popisek', () => {
  expect(placeToolbar(at(600, 300), size, canvas, 22, [dim(600, 0, 300)])).toEqual({
    x: 404,
    y: 204,
  });
  expect(placeToolbar(at(100, 300), size, canvas, 22, [dim(100, 0, 300)])).toEqual({
    x: 196,
    y: 204,
  });
});

it('když nahoře není místo, přejde pod prvek', () => {
  const narrow = { width: 300, height: 640 };
  expect(placeToolbar(at(150, 300), size, narrow, 22, [dim(150, 0, 300)])).toEqual({
    x: 58,
    y: 328,
  });
});

it('bez volného místa zůstane na původním místě', () => {
  const all = [{ left: 0, right: 1300, top: 0, bottom: 640 }];
  expect(placeToolbar(at(600, 300), size, canvas, 22, all)).toEqual({ x: 508, y: 204 });
});
