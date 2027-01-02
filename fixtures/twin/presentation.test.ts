import {
  type Command,
  DEFAULT_PRESENTATION,
  type Presentation,
  type Project,
  createSeededIdGenerator,
  execute,
  savePresentation,
} from '../../packages/core/src';
import {
  buildingSet,
  eyeOf,
  frameInk,
  isFlat,
  presentationClip,
  projector,
  titleBox,
  TITLE_SAFE,
} from '../../packages/electrical/src';
import { updateOpening, sceneRevision } from '../../packages/geometry/src';
import { loadEdc, saveEdc } from '../../packages/io/src';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const house = loadEdc(readFileSync(new URL('./house.edc', import.meta.url))).project;
const NOW = Date.UTC(2027, 0, 2, 12);
const clip = (p: Project = house, o: Presentation = DEFAULT_PRESENTATION) =>
  presentationClip(
    p,
    o,
    buildingSet(p, (k) => k, { date: '1. 1. 2027' }),
    NOW,
  )!;
const ids = createSeededIdGenerator(3);
const apply = (p: Project, c: Command) => execute(p, c, { ids, actor: 'user' }).state;
const main = clip();

test('36 s při 30 fps je 1 080 snímků a první i poslední mají hotový obraz', () => {
  expect(main).toMatchObject({ total: 1080, durationS: 36, width: 1920, height: 1080 });
  expect(main.scenes.map((s) => s.start)).toEqual([0, 240, 450, 690, 930]);
  const first = main.frame(0);
  expect(first).toMatchObject({ kind: 'plan', house: 0, dip: 0, title: { alpha: 1 } });
  const last = main.frame(1079);
  expect(last).toMatchObject({ kind: 'dusk', house: 1, lamps: 1, grow: 1, dip: 0 });
  expect(last.title!.alpha).toBe(1);
  for (const fps of [24, 25, 30] as const)
    expect(clip(house, { ...DEFAULT_PRESENTATION, fps }).total).toBe(36 * fps);
});

test('roh domu při přechodu z půdorysu do prostoru v obraze stojí', () => {
  const aspect = main.width / main.height;
  const at = [450, 500, 560, 620, 689].map((i) => {
    const { camera } = main.frame(i);
    return projector(camera, aspect)(main.corner)!;
  });
  for (const q of at) {
    expect(q[0]).toBeCloseTo(at[0]![0], 9);
    expect(q[1]).toBeCloseTo(at[0]![1], 9);
  }
  expect(isFlat(main.frame(450).camera)).toBe(true);
  expect(main.frame(689).camera.fovDeg).toBeGreaterThan(30);
});

test('kamera mezi navazujícími scénami neskočí', () => {
  const aspect = main.width / main.height;
  for (const { start } of main.scenes.slice(1)) {
    const [a, b] = [main.frame(start - 1), main.frame(start)];
    const q = [0, 1].map((i) => projector([a, b][i]!.camera, aspect)(main.corner)!);
    expect(Math.hypot(q[0]![0] - q[1]![0], q[0]![1] - q[1]![1])).toBeLessThan(0.02);
    expect(b.dip).toBe(0);
  }
});

test('dům je v každém snímku celý v obraze', () => {
  for (const format of ['16:9', '9:16'] as const) {
    const c = clip(house, { ...DEFAULT_PRESENTATION, format });
    const walls = c.scene.patches.filter((x) => x.type === 'roof' || x.type === 'facade');
    for (let i = 689; i < 1080; i += 30) {
      const at = projector(c.frame(i).camera, c.width / c.height);
      for (const { positions: q } of walls)
        for (let k = 0; k < q.length; k += 9) {
          const v = at([q[k]!, q[k + 2]!, q[k + 1]!])!;
          expect(Math.max(Math.abs(v[0]), Math.abs(v[1]))).toBeLessThan(0.95);
        }
    }
  }
});

test('posun okna změní půdorys, fasádu i večer; klip drží jednu revizi', () => {
  const o = Object.values(house.openings).find((x) => x.kind === 'window')!;
  const moved = apply(house, updateOpening({ id: o.id, offsetMm: o.offsetMm + 300 }));
  const next = clip(moved);
  expect(next.revision).toBe(sceneRevision(moved));
  expect(next.revision).not.toBe(main.revision);
  const drawn = (c: typeof main) => JSON.stringify(frameInk(c, c.frame(230)));
  expect(drawn(next)).not.toBe(drawn(main));
  const facade = (c: typeof main) =>
    JSON.stringify(c.scene.patches.filter((x) => x.type === 'facade').map((x) => x.positions));
  expect(facade(next)).not.toBe(facade(main));
  // oblet i večer kreslí tutéž scénu, liší se jen kamera a čas
  expect(next.frame(900).utcMs).toBeLessThan(next.frame(1079).utcMs);
  expect(JSON.stringify(house)).toBe(JSON.stringify(loadEdc(saveEdc(house)).project));
});

test('přehozené scény, procházka a stavba', () => {
  const scene = (id: string, kind: Presentation['scenes'][number]['kind']) => ({
    ...{ id, kind, seconds: 4, title: kind },
  });
  const c = clip(house, {
    ...DEFAULT_PRESENTATION,
    scenes: [scene('a', 'dusk'), scene('b', 'walk'), scene('c', 'build'), scene('d', 'plan')],
  });
  expect(c.total).toBe(480);
  expect(c.frame(130)).toMatchObject({ kind: 'walk', lamps: 1 });
  expect(c.frame(120).dip).toBe(1);
  const eye = eyeOf(c.frame(150).camera);
  expect(eye[2]).toBeGreaterThan(1000);
  const steps = [...Array(120).keys()].map((i) => c.frame(240 + i).built);
  expect(steps[0]).toBe('sewage');
  expect(new Set(steps).size).toBeGreaterThan(3);
  expect(c.frame(479)).toMatchObject({ house: 0, ink: { structure: { drawn: 1 } } });
});

test('titulek zůstane v bezpečných okrajích i na výšku', () => {
  const measure = (s: string, size: number) => s.length * size * 0.6;
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1920],
    [720, 1280],
  ] as const)
    for (const text of [
      'Dům',
      'Velmi dlouhý titulek, který se musí vejít na dva řádky obrazu',
      'x'.repeat(80),
    ]) {
      const b = titleBox(text, w, h, measure);
      expect(b.lines.length).toBeLessThanOrEqual(2);
      expect(b.x).toBeGreaterThanOrEqual(w * TITLE_SAFE.side - 1e-6);
      expect(b.x + b.w).toBeLessThanOrEqual(w * (1 - TITLE_SAFE.side) + 1e-6);
      expect(b.y + b.h).toBeLessThanOrEqual(h * (1 - TITLE_SAFE.bottom) + 1e-6);
    }
});

test('nastavení se uloží do EDC, výchozí se v projektu nedrží', () => {
  const p = apply(house, savePresentation({ presentation: { ...DEFAULT_PRESENTATION, fps: 25 } }));
  expect(loadEdc(saveEdc(p)).project.visual!.presentation!.fps).toBe(25);
  expect(apply(p, savePresentation({ presentation: null })).visual).toEqual(house.visual);
  expect(() =>
    apply(
      house,
      savePresentation({
        presentation: {
          ...DEFAULT_PRESENTATION,
          scenes: [...Array(6)].map((_, i) => ({
            ...{ id: String(i), kind: 'orbit' as const, seconds: 60, title: '' },
          })),
        },
      }),
    ),
  ).toThrow();
});
