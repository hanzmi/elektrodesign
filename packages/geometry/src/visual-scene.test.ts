import {
  type Command,
  type Id,
  addFloor,
  assignSurface,
  createProject,
  createSeededIdGenerator,
  execute,
  removeVisualMaterial,
  saveVisualMaterial,
  setRoomFinish,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addOpening, addRoom, addWalls } from './commands';
import { buildingModel } from './building-model';
import { finishQuantities } from './finishes';
import { triangulate } from './triangulate';
import { type VisualPatch, visualScene } from './visual-scene';

let p: ReturnType<typeof createProject>;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const walls = (points: [number, number][], closed: boolean, type = 'exterior' as const) => {
  const known = new Set(Object.keys(p.walls));
  run(
    addWalls({
      ...{ floorId, closed, type, thicknessMm: 200, heightMm: 3000 },
      points: points.map(([x, y]) => ({ x, y })),
    }),
  );
  return Object.keys(p.walls).filter((id) => !known.has(id)) as Id[];
};
const material = (id: string, color: string) =>
  run(saveVisualMaterial({ id, name: id, color, roughness: 0.5, metalness: 0 }));
/** Plocha trojúhelníků, m². */
const area = (x: VisualPatch | undefined) => {
  let sum = 0;
  const q = x?.positions ?? [];
  for (let i = 0; i < q.length; i += 9) {
    const e = [0, 1, 2].map((k) => q[i + 3 + k]! - q[i + k]!) as [number, number, number];
    const f = [0, 1, 2].map((k) => q[i + 6 + k]! - q[i + k]!) as [number, number, number];
    sum +=
      Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) /
      2;
  }
  return sum / 1e6;
};
const patch = (key: string) => visualScene(p).patches.find((x) => x.key === key);

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'x' }, ids);
  run(addFloor({ name: '1NP', elevationMm: 0, clearHeightMm: 3000 }));
  floorId = p.floorOrder[0]!;
});

describe('plochy stěn', () => {
  it('stěna 5 × 3 m s otvorem 1,8 m² má jednostranně 13,2 m² ve výměře i ve scéně', () => {
    const [id] = walls(
      [
        [0, 0],
        [5000, 0],
      ],
      false,
    );
    run(
      addOpening({
        ...{ wallId: id!, kind: 'window', offsetMm: 2500 },
        ...{ widthMm: 1500, heightMm: 1200, sillMm: 900 },
      } as never),
    );
    const faces = finishQuantities(p).faces;
    expect(faces.map((f) => [f.side, Math.round(f.netM2 * 1000) / 1000])).toEqual([
      ['left', 13.2],
      ['right', 13.2],
    ]);
    const face = patch(`face:${id}:left:out`)!;
    expect(area(face)).toBeCloseTo(13.2, 6);
    // hrany otvoru leží přesně tam, kde je má technický model
    const solids = buildingModel(p).solids;
    const sill = solids.find((s) => s.z1 === 900)!;
    const xs = sill.polygon.map((q) => q.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([1750, 3250]);
    const corners = face.positions.flatMap((x, i, all) =>
      i % 3 === 0 && (x === 1750 || x === 3250) ? [`${x}:${all[i + 1]}`] : [],
    );
    for (const c of ['1750:900', '3250:900', '1750:2100', '3250:2100'])
      expect(corners).toContain(c);
  });

  it('fasáda místnosti se počítá po vnějším líci a vnitřní líc patří místnosti', () => {
    const ring = walls(
      [
        [0, 0],
        [5000, 0],
        [5000, 4000],
        [0, 4000],
      ],
      true,
    );
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 2000, y: 2000 } } }));
    const roomId = Object.keys(p.rooms)[0] as Id;
    const faces = finishQuantities(p).faces;
    const out = faces.filter((f) => !f.roomId);
    expect(out.reduce((s, f) => s + f.netM2, 0)).toBeCloseTo((5.2 + 4.2) * 2 * 3, 6);
    expect(faces.filter((f) => f.roomId === roomId)).toHaveLength(4);
    for (const f of faces)
      expect(area(patch(`face:${f.wallId}:${f.side}:${f.roomId ?? 'out'}`))).toBeCloseTo(
        f.netM2,
        6,
      );
    // všechny fasádní normály míří ven z domu
    for (const f of out) {
      const x = patch(`face:${f.wallId}:${f.side}:out`)!;
      const [mx, mz] = [x.positions[0]! - 2500, x.positions[2]! - 2000];
      expect(mx * x.normals[0]! + mz * x.normals[2]!).toBeGreaterThan(0);
    }
    expect(ring).toHaveLength(4);
  });
});

describe('přiřazení materiálů', () => {
  it('líc má přednost před místností a ta před typem; zrušení vrátí dědění', () => {
    const [w] = walls(
      [
        [0, 0],
        [5000, 0],
        [5000, 4000],
        [0, 4000],
      ],
      true,
    );
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 2000, y: 2000 } } }));
    const roomId = Object.keys(p.rooms)[0] as Id;
    const inside = finishQuantities(p).faces.find((f) => f.wallId === w && f.roomId)!;
    const look = () => patch(`face:${w}:${inside.side}:${roomId}`)!.look;
    expect(look()).toEqual({ material: null, from: null });
    for (const [m, c] of [
      ['typ', '#111111'],
      ['pokoj', '#222222'],
      ['lic', '#333333'],
    ] as const)
      material(m, c);
    const face = { kind: 'face', wallId: w!, side: inside.side } as const;
    run(assignSurface({ target: { kind: 'type', type: 'wall' }, materialId: 'typ' }));
    expect(look()).toMatchObject({ from: 'type', material: { id: 'typ' } });
    run(assignSurface({ target: { kind: 'room', roomId, surface: 'wall' }, materialId: 'pokoj' }));
    expect(look()).toMatchObject({ from: 'room', material: { id: 'pokoj' } });
    run(assignSurface({ target: face, materialId: 'lic' }));
    expect(look()).toMatchObject({ from: 'face', material: { id: 'lic' } });
    run(assignSurface({ target: face, materialId: null }));
    expect(look()).toMatchObject({ from: 'room' });
    run(removeVisualMaterial({ id: 'pokoj' }));
    expect(look()).toMatchObject({ from: 'type' });
    expect(p.visual!.surfaces).toHaveLength(1);
  });

  it('výrobek na líci odečte stejnou plochu z malby místnosti', () => {
    const [w] = walls(
      [
        [0, 0],
        [5000, 0],
        [5000, 4000],
        [0, 4000],
      ],
      true,
    );
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 2000, y: 2000 } } }));
    const roomId = Object.keys(p.rooms)[0] as Id;
    run(setRoomFinish({ ids: [roomId], finish: { wallPaint: 'Bílá' } }));
    const total = () =>
      finishQuantities(p)
        .quantities.filter((q) => q.slot === 'wallPaint')
        .reduce((s, q) => s + q.qty, 0);
    const before = total();
    const side = finishQuantities(p).faces.find((f) => f.wallId === w && f.roomId)!.side;
    run(assignSurface({ target: { kind: 'face', wallId: w!, side }, product: 'Stěrka' }));
    expect(total()).toBeCloseTo(before, 9);
    expect(finishQuantities(p).quantities.find((q) => q.name === 'Stěrka')!.qty).toBeCloseTo(
      14.4,
      6,
    );
  });

  it('vzorek na rozdělené stěně navazuje', () => {
    const [a] = walls(
      [
        [0, 0],
        [5000, 0],
      ],
      false,
    );
    const whole = patch(`face:${a}:left:out`)!;
    const at = (x: VisualPatch, px: number) =>
      x.uvs[(x.positions.findIndex((v, i) => i % 3 === 0 && Math.abs(v - px) < 1) / 3) * 2];
    const u0 = at(whole, 0)!;
    const split = walls(
      [
        [6000, 0],
        [9000, 0],
      ],
      false,
    )[0]!;
    expect(at(patch(`face:${split}:left:out`)!, 6000)! - u0).toBeCloseTo(
      at(whole, 5000)! - u0 > 0 ? 6000 : -6000,
      6,
    );
  });
});

describe('trojúhelníky', () => {
  it('zachovají plochu s otvory', () => {
    const r = (x: number, y: number, w: number, h: number) => [
      ...[
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    ];
    const outline = [...r(0, 0, 10, 8).slice(0, 3), { x: 5, y: 8 }, { x: 5, y: 6 }, { x: 0, y: 6 }];
    const holes = [r(1, 1, 2, 3), r(6, 1, 1, 1), r(8, 5, 1, 2)];
    const pts = [outline, ...holes].flat();
    const sum = triangulate(outline, holes).reduce((s, [a, b, c]) => {
      const [p, q, t] = [pts[a]!, pts[b]!, pts[c]!];
      return s + ((q.x - p.x) * (t.y - p.y) - (q.y - p.y) * (t.x - p.x)) / 2;
    }, 0);
    expect(sum).toBeCloseTo(70 - 6 - 1 - 2, 9);
  });
});
