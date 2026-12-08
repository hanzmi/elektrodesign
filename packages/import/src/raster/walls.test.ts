import { describe, expect, it } from 'vitest';
import type { Mask } from './image';
import { maskOutline, proposeRasterWalls } from './walls';
import { flatImage } from './synthetic';

const mask = (rows: string[]): Mask => ({
  width: rows[0]!.length,
  height: rows.length,
  data: Uint8Array.from(rows.join('').split(''), (c) => (c === '#' ? 1 : 0)),
});

describe('rastr: obrys masky → líce stěn', () => {
  it('hrany po okrajích pixelů, sloučené do úseček, v mm', () => {
    const m = mask(['......', '.####.', '.####.', '......']);
    const segs = maskOutline(m, 10).map((s) => [s.a.x, s.a.y, s.b.x, s.b.y, s.ink]);
    // ink: strana zdiva vůči perpLeft(b − a) při ose y dolů (1 = dolů u vodorovné, vlevo u svislé)
    expect(segs).toEqual([
      [10, 10, 50, 10, 1],
      [10, 30, 50, 30, -1],
      [10, 10, 10, 30, -1],
      [50, 10, 50, 30, 1],
    ]);
  });

  it('krátké schody pod mez délky se vynechají', () => {
    const m = mask(['##........', '##########', '##########']);
    const segs = maskOutline(m, 1, { minLengthPx: 3 });
    expect(segs.every((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) >= 3)).toBe(true);
    expect(segs).toHaveLength(3); // y=1 (8 px), y=3 (10 px), x=0 (3 px)
  });

  it('schod o 1 px v líci se srovná do jedné úsečky (vážený průměr)', () => {
    // levý líc: x = 1 v řádcích 0..5, x = 0 v řádcích 6..9 (vyhlazení v exportu)
    const rows = [...Array(10).keys()].map((y) => (y < 6 ? '.#####....' : '######....'));
    const segs = maskOutline(mask(rows), 10, { minLengthPx: 2 });
    const vertical = segs.filter((s) => s.a.x === s.b.x);
    expect(vertical.map((s) => [s.a.x, s.a.y, s.b.y])).toEqual([
      [6, 0, 100],
      [60, 0, 100],
    ]);
  });

  it('skladby zadané uživatelem: tloušťka se přichytí na ně', () => {
    const r = proposeRasterWalls(flatImage(), { mmPerPx: 10, thicknessesMm: [125, 290] });
    expect(r.thicknessesMm).toEqual([125, 290]);
    expect([...new Set(r.walls.walls.map((w) => w.thicknessMm))].sort()).toEqual([125, 290]);
  });

  it('byt: obvod 300 mm, příčka 120 mm s T-styky, mezery okna a dveří', () => {
    const r = proposeRasterWalls(flatImage(), { mmPerPx: 10 });
    expect(r.thicknessesMm).toEqual([120, 300]);
    const { nodes, walls, gaps } = r.walls;
    const seg = (i: number) => {
      const w = walls[i]!;
      return [nodes[w.start]!, nodes[w.end]!, w.thicknessMm] as const;
    };
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      650, 6350, 650, 3950,
    ]);
    const partition = walls.map((_, i) => seg(i)).filter(([, , t]) => t === 120);
    expect(partition).toHaveLength(1);
    expect(partition[0]![0].x).toBe(4000);
    const len = walls.reduce((s, _, i) => {
      const [a, b] = seg(i);
      return s + Math.hypot(b.x - a.x, b.y - a.y);
    }, 0);
    expect(len).toBe(2 * (5700 + 3300) + 3300);
    // mezery: okno v horní stěně 2500..3500, dveře v příčce 2000..2900
    const abs = gaps.map((g) => {
      const [a, b] = seg(g.wall);
      const u = {
        x: (b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y),
        y: (b.y - a.y) / Math.hypot(b.x - a.x, b.y - a.y),
      };
      return [
        a.x + u.x * g.fromMm,
        a.y + u.y * g.fromMm,
        a.x + u.x * g.toMm,
        a.y + u.y * g.toMm,
      ].map(Math.round);
    });
    expect(abs).toEqual(
      expect.arrayContaining([
        [2500, 650, 3500, 650],
        [4000, 2000, 4000, 2900],
      ]),
    );
    expect(abs).toHaveLength(2);
  });
});
