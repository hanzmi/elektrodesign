import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { lineAt, nodeAt } from './routeHit';
import { coversCanvas, mmPerPx, viewTransform, zoomAt } from './view';

const id = (s: string) => s as Id;

describe('výběr trasy pod kurzorem', () => {
  const lines = [
    { id: id('a'), a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } },
    { id: id('b'), a: { x: 500, y: -500 }, b: { x: 500, y: 500 } },
  ];

  it('v křížení vybere úsek nakreslený navrch', () => {
    expect(lineAt(lines, { x: 500, y: 0 }, 50)).toBe('b');
    expect(lineAt(lines, { x: 200, y: 20 }, 50)).toBe('a');
  });

  it('na vyhlazeném okraji vezme nejbližší úsek', () => {
    expect(lineAt(lines, { x: 100, y: 52 }, 50)).toBe('a');
    expect(lineAt([], { x: 0, y: 0 }, 50)).toBeNull();
  });

  it('u překrytých uzlů vybere poslední nakreslený', () => {
    const nodes = [
      { id: id('n1'), x: 0, y: 0 },
      { id: id('n2'), x: 10, y: 0 },
    ];
    expect(nodeAt(nodes, { x: 1, y: 0 }, 25)?.id).toBe('n2');
    expect(nodeAt(nodes, { x: -20, y: 0 }, 25)?.id).toBe('n1');
  });
});

describe('posun hotového obrazu během gesta', () => {
  const drawn = { scale: 0.1, x: 40, y: 20 };
  const size = { width: 800, height: 600 };

  it('bod výkresu vyjde na stejném místě jako po překreslení', () => {
    const view = zoomAt(drawn, { x: 300, y: 200 }, 1.15);
    const t = viewTransform(drawn, view);
    const p = { x: 2500, y: 1700 };
    expect(t.x + (drawn.x + p.x * drawn.scale) * t.k).toBeCloseTo(view.x + p.x * view.scale);
    expect(t.y + (drawn.y + p.y * drawn.scale) * t.k).toBeCloseTo(view.y + p.y * view.scale);
  });

  it('přiblížení plátno zakryje, oddálení a posun odkryjí okraj', () => {
    const at = { x: 300, y: 200 };
    expect(coversCanvas(viewTransform(drawn, zoomAt(drawn, at, 1.15)), size)).toBe(true);
    expect(coversCanvas(viewTransform(drawn, zoomAt(drawn, at, 0.8)), size)).toBe(false);
    expect(coversCanvas(viewTransform(drawn, { ...drawn, x: 50 }), size)).toBe(false);
  });

  it('nejmenší velikost v mm platí od zvoleného přiblížení', () => {
    expect(mmPerPx({ ...drawn, scale: 0.05 }, 8)).toBe(20);
    expect(mmPerPx({ ...drawn, scale: 1 }, 8)).toBe(8);
  });
});
