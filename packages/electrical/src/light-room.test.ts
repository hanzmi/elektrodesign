import { describe, expect, it } from 'vitest';
import {
  type LightBox,
  type LightRoom,
  type LightSource,
  lightModel,
  roomGlare,
  sourceIntensity,
  ugr,
  uniformity,
  wallDistance,
} from './light-room';
import { photometry } from './lighting-model';

const rect = (w: number, d: number) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: d },
  { x: 0, y: d },
];
const room = (rho: number, change: Partial<LightRoom> = {}): LightRoom => ({
  poly: rect(5000, 4000),
  heightMm: 2700,
  reflectance: { ceiling: rho, walls: rho, floor: rho, furniture: rho },
  boxes: [],
  windows: [],
  ...change,
});
const lamp: LightSource = {
  a: { x: 2500, y: 2000 },
  b: { x: 2500, y: 2000 },
  z: 2600,
  flux: 2000,
  beam: 120,
};
const up = (x: number, y: number, z = 800) => ({ x, y, z, n: [0, 0, 1] as const });
const gamma = Array.from({ length: 181 }, (_, i) => i);
const lambert = {
  cAngles: [0],
  gammaAngles: gamma,
  candelas: [gamma.map((g) => (g < 90 ? (1000 / Math.PI) * Math.cos((g * Math.PI) / 180) : 0))],
};

describe('osvětlení místnosti s odrazy', () => {
  it('přímá složka se shoduje s dosavadním výpočtem a křivkou Lambertova zářiče', () => {
    const m = lightModel(room(0));
    const old = photometry(lamp, 800, rect(5000, 4000));
    for (const [x, y] of [
      [2500, 2000],
      [1000, 700],
      [4800, 3900],
    ] as const) {
      const [now] = m.direct(lamp, [up(x, y)]);
      expect(now).toBeCloseTo(old({ x, y }), 6);
      expect(m.direct({ ...lamp, curve: lambert }, [up(x, y)])[0]! / now!).toBeCloseTo(1, 3);
    }
    expect(m.indirect(lamp, [up(1000, 700)])[0]).toBe(0);
  });

  it.each([0.2, 0.5, 0.8])('při odrazivosti %f pohltí plochy celý tok zdroje', (rho) => {
    const m = lightModel(room(rho));
    expect(m.absorbed(lamp) / lamp.flux).toBeCloseTo(1, 2);
    const box: LightBox = { x: 500, y: 500, w: 1200, d: 600, h: 1900 };
    expect(lightModel(room(rho, { boxes: [box] })).absorbed(lamp) / lamp.flux).toBeCloseTo(1, 2);
  });

  it('v krychli s vysokou odrazivostí se světlo blíží průměru Φ / (A(1 − ρ))', () => {
    const cube = room(0.9, { poly: rect(3000, 3000), heightMm: 3000 });
    const m = lightModel(cube);
    const s = { ...lamp, a: { x: 1500, y: 1500 }, b: { x: 1500, y: 1500 }, z: 1500, flux: 1000 };
    const mean = 1000 / (6 * 9 * 0.1);
    // zdroj svítí dolů, první odraz je proto zespodu silnější: rozhoduje průměr obou směrů
    const [top, bottom] = m.indirect(s, [
      up(700, 700, 1500),
      { ...up(700, 700, 1500), n: [0, 0, -1] },
    ]);
    const point = (top! + bottom!) / 2;
    // odražená část je ρ-násobek průměru
    expect(point / (mean * 0.9)).toBeGreaterThan(0.95);
    expect(point / (mean * 0.9)).toBeLessThan(1.05);
  });

  it('světlo ke stropu dopadne na stůl jen odrazem', () => {
    const cove = { ...lamp, z: 2300, up: true };
    const m = lightModel(room(0.7));
    expect(m.direct(cove, [up(1000, 1000)])[0]).toBe(0);
    expect(m.indirect(cove, [up(1000, 1000)])[0]).toBeGreaterThan(20);
    expect(lightModel(room(0)).indirect(cove, [up(1000, 1000)])[0]).toBe(0);
  });

  it('skříň zakryje bod za sebou a dotyk její stěny nevadí', () => {
    const box: LightBox = { x: 3000, y: 1500, w: 400, d: 1000, h: 2000 };
    const m = lightModel(room(0.5, { boxes: [box] }));
    expect(m.direct(lamp, [up(3600, 2000)])[0]).toBe(0);
    expect(m.direct(lamp, [up(2900, 2000)])[0]).toBeGreaterThan(100);
    expect(m.indirect(lamp, [up(3600, 2000)])[0]).toBeGreaterThan(5);
  });

  it('nesouměrné svítidlo se otočí se svou osou, C90 leží podél', () => {
    // svítí jen podél osy (C90 a C270)
    const curve = {
      cAngles: [0, 90, 180, 270],
      gammaAngles: [0, 90],
      candelas: [
        [0, 0],
        [500, 500],
        [0, 0],
        [500, 500],
      ],
    };
    const at = (rotationDeg: number, d: [number, number]) => {
      const l = Math.hypot(d[0], d[1], 1);
      return sourceIntensity({ ...lamp, curve, rotationDeg })([d[0] / l, d[1] / l, -1 / l]);
    };
    expect(at(0, [1, 0])).toBeCloseTo(0.5);
    expect(at(0, [0, 1])).toBeCloseTo(0);
    expect(at(90, [0, 1])).toBeCloseTo(0.5);
    expect(at(90, [1, 0])).toBeCloseTo(0);
  });

  it('denní světlo: shoda s nezávislou integrací přes směry oblohy, nejvýš polovina oblohy', () => {
    const windows = [{ a: { x: 0, y: 0 }, b: { x: 12000, y: 0 }, sillMm: 0, headMm: 6000 }];
    const m = lightModel(room(0, { poly: rect(12000, 2000), heightMm: 6000, windows }));
    const df = m.daylight([up(6000, 300, 0)], { transmission: 1, ground: 0 })[0]!;
    // vodorovná osvětlenost: ∫ L(γ) sin γ cos γ dγ dA, vztaženo k 7π/9; paprsek musí projít oknem
    const N = 600;
    let sum = 0;
    for (let i = 0; i < N; i++)
      for (let k = 0; k < N; k++) {
        const azimuth = ((i + 0.5) * Math.PI) / N;
        const elevation = ((k + 0.5) * Math.PI) / 2 / N;
        const flat = 0.3 / Math.sin(azimuth);
        const inside = Math.abs(flat * Math.cos(azimuth)) < 6 && flat * Math.tan(elevation) < 6;
        if (inside)
          sum += ((1 + 2 * Math.sin(elevation)) / 3) * Math.sin(elevation) * Math.cos(elevation);
      }
    const reference = ((sum * (Math.PI / N) * (Math.PI / 2 / N)) / ((7 * Math.PI) / 9)) * 100;
    expect(df / reference).toBeCloseTo(1, 1);
    expect(Math.abs(df / reference - 1)).toBeLessThan(0.02);
    expect(df).toBeLessThan(50);
  });

  it('denní světlo klesá s hloubkou, škálu mu dá propustnost a odrazy ho zvednou', () => {
    const windows = [{ a: { x: 1500, y: 0 }, b: { x: 3500, y: 0 }, sillMm: 900, headMm: 2300 }];
    const opts = { transmission: 0.7, ground: 0.2 };
    const at = [up(2500, 800), up(2500, 3500)];
    const dark = lightModel(room(0, { windows })).daylight(at, opts);
    const light = lightModel(room(0.6, { windows })).daylight(at, opts);
    expect(dark[0]!).toBeGreaterThan(dark[1]! * 4);
    expect(light[1]!).toBeGreaterThan(dark[1]!);
    const half = lightModel(room(0, { windows })).daylight(at, { ...opts, transmission: 0.35 });
    expect(half[0]! * 2).toBeCloseTo(dark[0]!, 6);
    expect(lightModel(room(0.6)).daylight(at, opts)[0]).toBe(0);
  });

  it('místnost do L: světlo za roh jen odrazem', () => {
    const poly = [
      ...rect(5000, 4000).slice(0, 2),
      { x: 5000, y: 1500 },
      { x: 1500, y: 1500 },
      { x: 1500, y: 4000 },
      { x: 0, y: 4000 },
    ];
    const m = lightModel(room(0.6, { poly }));
    const s = { ...lamp, a: { x: 4200, y: 700 }, b: { x: 4200, y: 700 } };
    expect(m.direct(s, [up(700, 3700)])[0]).toBe(0);
    expect(m.indirect(s, [up(700, 3700)])[0]).toBeGreaterThan(0);
    expect(m.absorbed(s) / s.flux).toBeCloseTo(1, 2);
  });
});

describe('ukazatele', () => {
  it('rovnoměrnost je podíl minima a průměru', () => {
    expect(uniformity([100, 200, 300])).toBeCloseTo(0.5);
    expect(uniformity([])).toBeNull();
    expect(uniformity([0, 0])).toBeNull();
  });

  it('UGR jednoho zdroje proti ručnímu výpočtu', () => {
    // zdroj 4 m před okem a 1,5 m nad ním, 0,36 m², 500 cd, nepřímo 60 lx na oku
    const eye = { x: 0, y: 0, z: 1200, directionDeg: 0 };
    const source = { x: 4000, y: 0, z: 2700, candela: 500, area: 0.36 };
    const L = 500 / 0.36;
    const omega = 0.36 / (16 + 2.25);
    const beta = (Math.atan(1.5 / 4) * 180) / Math.PI;
    const p = Math.exp((35.2 - 1.22) * 1e-3 * beta + 21e-5 * beta * beta);
    const expected = 8 * Math.log10((0.25 / (60 / Math.PI)) * ((L * L * omega) / (p * p)));
    expect(ugr(eye, [source], 60)).toBeCloseTo(expected, 9);
    expect(ugr({ ...eye, directionDeg: 180 }, [source], 60)).toBeNull();
    expect(ugr(eye, [source], 0)).toBeNull();
    // zdroj stranou od pohledu oslňuje méně
    expect(ugr({ ...eye, directionDeg: 50 }, [source], 60)!).toBeLessThan(expected);
  });
});

describe('oslnění v místnosti', () => {
  const luminous = { lengthMm: 600, widthMm: 600 };
  const m = lightModel(room(0.5));
  const poly = rect(5000, 4000);
  it('bez svítící plochy výsledek nedá a řekne kolik svítidel chybí', () => {
    expect(roomGlare(m, poly, [{ source: lamp, ratio: 1, luminous: null }], 1200)).toEqual({
      max: null,
      at: null,
      missing: 1,
    });
    // zhasnuté svítidlo nevadí
    expect(roomGlare(m, poly, [{ source: lamp, ratio: 0, luminous: null }], 1200).missing).toBe(0);
  });
  it('větší plocha se stejným tokem oslňuje méně, plný výkon víc než poloviční', () => {
    const of = (ratio: number, k: number) =>
      roomGlare(
        m,
        poly,
        [{ source: lamp, ratio, luminous: { lengthMm: 600 * k, widthMm: 600 * k } }],
        1200,
      ).max!;
    expect(of(1, 1)).toBeGreaterThan(5);
    expect(of(1, 1)).toBeLessThan(35);
    // čtyřnásobná plocha: Σ L²ω klesne čtyřikrát, tedy o 8·log10(4)
    expect(of(1, 1) - of(1, 2)).toBeCloseTo(8 * Math.log10(4), 6);
    expect(of(1, 1) - of(0.5, 1)).toBeCloseTo(8 * Math.log10(2), 6);
    expect(
      roomGlare(m, poly, [{ source: { ...lamp, up: true }, ratio: 1, luminous }], 1200).max,
    ).toBe(null);
  });
  it('okrajové pásmo měří vzdálenost ke stěně', () => {
    expect(wallDistance({ x: 300, y: 2000 }, poly)).toBe(300);
    expect(wallDistance({ x: 2500, y: 3600 }, poly)).toBe(400);
  });
});
