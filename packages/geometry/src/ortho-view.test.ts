import type { Id } from '@ed/core';
import { expect, test } from 'vitest';
import { type OrthoLine, TOP_FRAME, orthoLines, sideFrame } from './ortho-view';
import type { VisualType } from './visual-scene';

/** Kvádr v osách výkresu (x, y dolů) a výšce z, každá stěna ze dvou trojúhelníků. */
function box(x: number[], y: number[], z: number[], type: VisualType = 'facade') {
  const at = (i: number, j: number, k: number) => [x[i]!, z[k]!, y[j]!];
  const quad = (q: number[][]) => [q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!].flat();
  const ring = (f: (a: number, b: number) => number[]) =>
    quad([f(0, 0), f(1, 0), f(1, 1), f(0, 1)]);
  const positions = [0, 1].flatMap((s) => [
    ...ring((a, b) => at(s, a, b)),
    ...ring((a, b) => at(a, s, b)),
    ...ring((a, b) => at(a, b, s)),
  ]);
  return { positions, type, sourceId: type as unknown as Id };
}
const sum = (list: OrthoLine[], type?: VisualType) =>
  Math.round(
    list
      .filter((l) => !type || l.type === type)
      .reduce((s, l) => s + Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]), 0),
  );
// jižní pohled: oko dole na výkrese se dívá nahoru, vpravo je x
const south = sideFrame({ x: 0, y: -1 });

test('kvádr je z každé strany obdélník bez úhlopříček', () => {
  const b = box([0, 10000], [0, 6000], [0, 3000]);
  const lines = orthoLines([b], south);
  expect(lines).toHaveLength(4);
  expect(sum(lines)).toBe(26000);
  const xs = lines.flatMap((l) => [l.a[0], l.b[0]]);
  expect([Math.min(...xs), Math.max(...xs)].map(Math.round)).toEqual([0, 10000]);
  expect(sum(orthoLines([b], sideFrame({ x: 1, y: 0 })))).toBe(18000);
  expect(sum(orthoLines([b], TOP_FRAME))).toBe(32000);
});

test('přední kvádr zakryje zadní, částečně zakrytá hrana se zkrátí', () => {
  const house = box([0, 10000], [0, 6000], [0, 3000]);
  const near = box([2000, 4000], [7000, 8000], [0, 1000], 'fence');
  const back = box([5000, 6000], [-3000, -2000], [0, 4000], 'neighbour');
  const lines = orthoLines([house, near, back], south);
  expect(sum(lines, 'neighbour')).toBe(1000 + 2 * 1000);
  // dolní hrana domu je za plotem zakrytá, ale leží na stejné čáře jako dolní hrana plotu
  expect(sum(lines)).toBe(26000 + 2 * 1000 + 2000 + 3000);
  // ze severu je vidět celý zadní kvádr
  expect(
    sum(orthoLines([house, near, back], sideFrame({ x: 0, y: 1 })), 'neighbour'),
  ).toBeGreaterThan(8000);
});

test('sousední kusy jedné stěny nemají spáru, i když se dotýkají jen částí hrany', () => {
  const parts = [
    box([0, 4000], [0, 300], [0, 3000]),
    box([4000, 6000], [0, 300], [2100, 3000]),
    box([4000, 6000], [0, 300], [0, 900]),
    box([6000, 9000], [0, 300], [0, 3000]),
  ];
  // obvod 2 × (9 + 3) m a okno 2 × (2 + 1,2) m
  expect(sum(orthoLines(parts, south))).toBe(24000 + 6400);
});

test('řez odřízne, co je před rovinou, a zbytek nechá', () => {
  const near = box([0, 1000], [5000, 6000], [0, 1000], 'fence');
  const far = box([3000, 5000], [0, 1000], [0, 2000]);
  const cut = orthoLines([near, far], { ...south, fromMm: -4000 });
  expect(cut.some((l) => l.type === 'fence')).toBe(false);
  expect(sum(cut)).toBe(8000);
});
