import { describe, expect, it } from 'vitest';
import { type TreeBounds, type TreeNet, planTree, treeCrossings, treePath } from './tree';

const bounds: TreeBounds = { left: 40, right: 500, step: 3, channels: 3 };
const net = (
  id: string,
  pins: [number, 'top' | 'bottom', number][],
  gutter: 'left' | 'right' = 'right',
): TreeNet => ({ id, gutter, pins: pins.map(([channel, side, x]) => ({ channel, side, x })) });
const crossings = (nets: TreeNet[]) => treeCrossings(nets, planTree(nets, bounds), bounds);

describe('vedení vodičů do stromečku', () => {
  it('souběh ve stejném pořadí se nekříží, ať jde doprava nebo doleva', () => {
    const right = [0, 1, 2, 3].map((i) =>
      net(`r${i}`, [
        [0, 'top', 50 + i * 10],
        [0, 'bottom', 200 + i * 40],
      ]),
    );
    const left = [0, 1, 2, 3].map((i) =>
      net(`l${i}`, [
        [0, 'top', 300 + i * 10],
        [0, 'bottom', 60 + i * 40],
      ]),
    );
    expect(crossings(right)).toBe(0);
    expect(crossings(left)).toBe(0);
  });

  it('opačné pořadí svorek: každá dvojice se kříží právě jednou', () => {
    const nets = [0, 1, 2].map((i) =>
      net(`x${i}`, [
        [0, 'top', 50 + i * 10],
        [0, 'bottom', 300 - i * 40],
      ]),
    );
    expect(crossings(nets)).toBe(3);
  });

  it('vývody aktoru z jiné řady jdou svazkem u boku bez křížení', () => {
    const nets = Array.from({ length: 8 }, (_, i) =>
      net(`ak${i}`, [
        [1, 'bottom', 60 + i * 18],
        [0, 'top', 300 + i * 12],
      ]),
    );
    const plan = planTree(nets, bounds);
    expect(treeCrossings(nets, plan, bounds)).toBe(0);
    expect(plan.tracks).toEqual({ left: 0, right: 8 });
    // pravý vývod je ve svazku nejvíc vně
    expect(plan.routes['ak7']!.track).toBe(7);
  });

  it('výstup ze spodku přístroje a vývody z nižší řady se ve svazku nekříží', () => {
    const nets = [
      net('n', [
        [1, 'top', 180],
        [0, 'top', 100],
      ]),
      net('a', [
        [1, 'bottom', 60],
        [0, 'top', 300],
      ]),
    ];
    expect(crossings(nets)).toBe(0);
  });

  it('kmen s odbočkami: jeden vodič pro všechny chrániče', () => {
    const nets = [1, 2, 3].map((k) =>
      net(`L${k}`, [
        [0, 'top', 40 + k * 12],
        [0, 'bottom', 60 + k * 36],
        [0, 'bottom', 300 + k * 36],
      ]),
    );
    const plan = planTree(nets, bounds);
    expect(plan.channelLanes[0]).toBe(3);
    // odbočky k prvnímu chrániči kříží kmeny dalších fází jen tam, kde to jinak nejde
    expect(treeCrossings(nets, plan, bounds)).toBe(3);
  });

  it('nepřekrývající se vodiče sdílejí stopu, stejný vstup dá stejný výsledek', () => {
    const nets = [
      net('a', [
        [0, 'top', 50],
        [0, 'bottom', 90],
      ]),
      net('b', [
        [0, 'top', 200],
        [0, 'bottom', 260],
      ]),
    ];
    expect(planTree(nets, bounds).channelLanes).toEqual([1, 0, 0]);
    expect(planTree(nets, bounds)).toEqual(planTree(structuredClone(nets), bounds));
  });

  it('trasa mezi svorkami vede po kmeni a bokem, v přímce bez kmene', () => {
    const n = net('a', [
      [1, 'bottom', 60],
      [0, 'top', 300],
    ]);
    const r = planTree([n], bounds).routes['a']!;
    const laneY = (c: number, l: number) => c * 100 + l * 3;
    expect(treePath(n.pins[0]!, n.pins[1]!, r, 500, laneY)).toEqual([
      { x: 60, y: 100 },
      { x: 500, y: 100 },
      { x: 500, y: 0 },
      { x: 300, y: 0 },
    ]);
    const s = net('s', [
      [0, 'top', 80],
      [0, 'bottom', 80],
    ]);
    const rs = planTree([s], bounds).routes['s']!;
    expect(treePath(s.pins[0]!, s.pins[1]!, rs, null, laneY)).toEqual([]);
  });
});
