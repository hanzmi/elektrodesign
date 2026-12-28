import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  type StripSpec,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, updateDevice } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { profilePurchase, setStripSpec, stripParts, stripPurchase, stripRun } from './led-run';
import { planConnectBehind } from './switch-wiring';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const ONE = 'GEN-LED24-1';
let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (cmd: Command) => (p = execute(p, cmd, { ids, actor: 'user' }).state);
type Led = NonNullable<Project['devices'][Id]['led']>;

function strip(
  lengthM: number | null,
  more: Partial<Led> = {},
  x = 0,
  y = 0,
  rotationDeg = 0,
  code = ONE,
) {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode: code,
      placement: { kind: 'free', x, y, rotationDeg },
      mounting: 'ceiling',
      heightMm: 2600,
    }),
  );
  run(updateDevice({ id, led: { lengthM, wattsPerM: 12, ...more } }));
  return id;
}
const runOf = (id: Id) => stripRun(p, itemOf, id);
const spec = (s: StripSpec, code = ONE) => run(setStripSpec({ code, spec: s }));
const behind = (a: Id, b: Id) => {
  const plan = planConnectBehind(p, itemOf, a, b);
  if (!plan.ok) throw Error(plan.reason);
  plan.commands.forEach(run);
};

beforeEach(() => {
  ids = createSeededIdGenerator(9);
  p = createProject({ name: 'T' }, ids);
  run(addFloor({ name: '1.NP' }));
});

describe('úbytek a jas po délce pásku', () => {
  const i = 12 / 24; // A/m
  const r = 0.06; // Ω/m tam a zpět

  it('stálý odběr: na konci r·i·L²/2, z obou konců čtvrtina uprostřed', () => {
    spec({ loopOhmPerM: r });
    const a = strip(5);
    expect((runOf(a)!.dropPct! / 100) * 24).toBeCloseTo((r * i * 25) / 2, 9);
    run(updateDevice({ id: a, led: { lengthM: 5, wattsPerM: 12, feed: 'both' } }));
    const x = runOf(a)!;
    expect((x.dropPct! / 100) * 24).toBeCloseTo((r * i * 25) / 8, 9);
    expect(x.reachM).toBe(2.5);
    expect(x.profile[20]!.v).toBeCloseTo(Math.min(...x.profile.map((q) => q.v)), 9);
    // bez úbytku diod jas neznáme
    expect(x.minBrightnessPct).toBeNull();
    expect(x.gaps).toContain('forward');
  });

  it('s úbytkem diod odpovídá přesnému řešení 1/cosh(kL)', () => {
    spec({ loopOhmPerM: r, forwardV: 18 });
    const x = runOf(strip(5))!;
    const k = Math.sqrt((r * i) / (24 - 18));
    expect(x.minBrightnessPct! / 100).toBeCloseTo(1 / Math.cosh(k * 5), 3);
    expect(x.profile[0]!.brightnessPct).toBe(100);
    // menší proud konce dá menší úbytek než stálý odběr
    expect((x.dropPct! / 100) * 24).toBeLessThan((r * i * 25) / 2);
  });

  it('dva pásky za sebou dají totéž co jeden dlouhý', () => {
    spec({ loopOhmPerM: r, maxRunM: 5 });
    const one = runOf(strip(5))!;
    const a = strip(2, {}, 0, 1000);
    const b = strip(3, {}, 2000, 1000);
    behind(b, a);
    const x = runOf(b)!;
    expect(x.dropPct).toBeCloseTo(one.dropPct!, 9);
    expect(x.reachM).toBe(5);
    expect(runOf(a)!.dropPct!).toBeGreaterThan(0);
  });

  it('nejvyšší délka: vyhoví, nevyhoví, nejde posoudit; napoví oba konce', () => {
    const a = strip(8);
    expect(runOf(a)).toMatchObject({ length: 'unknown', bothHelps: null });
    spec({ maxRunM: 5 });
    expect(runOf(a)).toMatchObject({ length: 'over', bothHelps: true, reachM: 8 });
    run(updateDevice({ id: a, led: { lengthM: 8, wattsPerM: 12, feed: 'both' } }));
    expect(runOf(a)!.length).toBe('ok');
    expect(runOf(strip(11))!.bothHelps).toBe(false);
    expect(runOf(strip(null))).toMatchObject({ reachM: null, length: 'unknown' });
  });

  it('odmítne neplatné údaje a null je smaže', () => {
    expect(() => spec({ cutMm: 0 })).toThrow('Neplatné');
    spec({ cutMm: 50 });
    run(setStripSpec({ code: ONE, spec: null }));
    expect(p.stripSpecs).toEqual({});
  });
});

describe('nákup pásků a profilů', () => {
  it('délku zkrátí na dělení, přidá rezervu a rozdělí na role', () => {
    spec({ rollM: 5, cutMm: 50, reserveMm: 60 });
    [3.23, 1.6, 2.4, 2.4].forEach((m, k) => strip(m, {}, 0, k * 500));
    strip(null);
    const [x] = stripPurchase(p, itemOf);
    expect(x).toMatchObject({ missing: 1, unlitMm: 30, reserveM: 0.4, installedM: 9.6 });
    // 3300 + 1700, 2500 + 2500
    expect(x!.plan!.units).toBe(2);
    expect(x!.plan!.bins.every((b) => b.leftMm === 0)).toBe(true);
  });

  it('bez délky role plán není, zbytky ze skladu sníží nákup', () => {
    strip(3);
    expect(stripPurchase(p, itemOf)[0]!.plan).toBeNull();
    spec({ rollM: 5, offcutsMm: [3200] });
    expect(stripPurchase(p, itemOf)[0]).toMatchObject({ splicedRolls: 0, plan: { units: 0 } });
  });

  it('CCT světlo ze dvou navazujících úseků má dvě koncovky a jednu spojku', () => {
    const profile = { stickM: 2, diffuser: true };
    const led = { colorWattsPerM: [6, 6], profile, connectors: true as const };
    const a = strip(2, led, 0, 0, 0, 'GEN-LED24-CCT');
    const b = strip(1.5, led, 2000, 0, 90, 'GEN-LED24-CCT');
    const total = () => {
      const x = stripParts(p, itemOf);
      const sum = (k: 'caps' | 'joints' | 'connectors' | 'profileM' | 'diffuserM') =>
        x.reduce((s, q) => s + q[k], 0);
      return [sum('caps'), sum('joints'), sum('connectors'), sum('profileM'), sum('diffuserM')];
    };
    // každé světlo zvlášť: čtyři koncovky
    expect(total()).toEqual([4, 0, 0, 3.5, 3.5]);
    for (const id of [a, b]) run(updateDevice({ id, lightGroupId: a }));
    expect(total()).toEqual([2, 1, 0, 3.5, 3.5]);
    behind(b, a);
    expect(total()).toEqual([2, 1, 1, 3.5, 3.5]);
    expect(profilePurchase(p, itemOf)).toMatchObject([{ stickM: 2, plan: { units: 2 } }]);
  });

  it('tři úseky v jednom bodě mají v uzlu dvě spojky; dlouhý profil spojku uprostřed', () => {
    const profile = { stickM: 2, diffuser: false };
    const xs = [0, 90, 180].map((deg) => strip(1, { profile }, 0, 0, deg));
    for (const id of xs) run(updateDevice({ id, lightGroupId: xs[0]! }));
    const parts = stripParts(p, itemOf);
    expect(parts.reduce((s, x) => s + x.joints, 0)).toBe(2);
    expect(parts.reduce((s, x) => s + x.caps, 0)).toBe(3);
    const long = strip(5, { profile }, 9000, 9000);
    expect(stripParts(p, itemOf).find((x) => x.deviceId === long)).toMatchObject({
      caps: 2,
      joints: 2,
      diffuserM: 0,
    });
  });
});
