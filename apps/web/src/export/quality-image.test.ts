import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Project,
  createSeededIdGenerator,
  execute,
  saveVisualMaterial,
  saveVisualView,
  assignSurface,
} from '@ed/core';
import { addRoom, createTracer, placeDevice, updateDevice } from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { beforeAll, expect, test } from 'vitest';
import { buildTwin } from '../../../../fixtures/twin/house';
import { sameScene } from '../compute/image-job';
import i18n from '../i18n';
import { imageScene, imageSettings, renderImage, skyLux } from './quality-image';

const ids = createSeededIdGenerator(77);
const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const input = { asset: () => null, itemOf: (c: string) => byCode.get(c) ?? null, cables: [] };
let p: Project;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const NOON = '2026-06-21T11:00:00Z';
const EVENING = '2026-06-21T21:30:00Z';
const outside = {
  ...{ position: { x: 9000, y: 18_000, z: 4500 }, target: { x: -1500, y: 4000, z: 2500 } },
  fovDeg: 44,
};
const inside = {
  ...{ position: { x: 1500, y: 7300, z: 1650 }, target: { x: -1900, y: 0, z: 1300 } },
  fovDeg: 70,
};
const small = (at: string) => ({
  ...imageSettings('draft', at),
  ...{ width: 128, height: 72, samples: 8 },
});
const shoot = (view: typeof outside, image: ReturnType<typeof small>) =>
  renderImage(p, 'Pohled', view, image, input, i18n.t, async () => null);

beforeAll(() => {
  p = buildTwin();
  const floorId = p.floorOrder[0]!;
  run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 0, y: 6500 } } }));
  const id = ids.next();
  run(
    placeDevice({
      ...{ id, floorId, catalogCode: 'GEN-LED24-CCT', mounting: 'ceiling', heightMm: null },
      placement: { kind: 'free', x: -3000, y: 6500, rotationDeg: 0 },
    }),
  );
  run(
    updateDevice({
      id,
      light: { watts: 8, lumens: 800, beamDeg: 120, warmShare: 0.5, warmK: 2700, coolK: 6500 },
      led: { lengthM: 2.5, wattsPerM: 8, colorWattsPerM: [4, 4] },
    }),
  );
});

test('obloha: poledne, obzor, konec občanského soumraku a noc', () => {
  expect(skyLux(90)).toBeCloseTo(16_300, 0);
  expect(skyLux(0)).toBeCloseTo(800, 0);
  expect(skyLux(-6)).toBeCloseTo(3.4, 5);
  expect(skyLux(-30)).toBeLessThan(0.01);
});

test('den zvenku a večer uvnitř: expozice podle jasu, LED svítí, údaje sedí', async () => {
  const day = await shoot(outside, small(NOON));
  const night = await shoot(inside, small(EVENING));
  expect(day.meta).toMatchObject({ sirka: 128, paprskuNaBod: 8, stavba: 'Dům A1' });
  expect(day.meta.slunceNadObzoremDeg).toBeGreaterThan(60);
  // jasný den kolem EV 15, osvětlená místnost kolem EV 5
  expect(day.meta.expoziceEV).toBeGreaterThan(12);
  expect(day.meta.expoziceEV).toBeLessThan(16);
  expect(night.meta.expoziceEV).toBeGreaterThan(1);
  expect(night.meta.expoziceEV).toBeLessThan(8);
  expect(night.meta.svitidlaLm).toBe(2000);
  expect(night.meta.odlisnosti.join()).toContain('Sklo je tenká tabule');
  // bez svítidel je v noci uvnitř o mnoho tmavěji
  const dark = await shoot(inside, { ...small(EVENING), lights: false });
  expect(dark.meta.expoziceEV).toBeLessThan(night.meta.expoziceEV - 6);
  // vlastní expozice se dodrží
  const fixed = await shoot(outside, { ...small(NOON), samples: 1, ev: 14 });
  expect(fixed.meta.expoziceEV).toBe(14);
});

test('dům neprosvítá: z uzavřené místnosti je ven vidět jen otvory', async () => {
  const s = await imageScene(p, inside, small(NOON), input, i18n.t, async () => null);
  const tracer = createTracer(s.trace);
  const from = [0, 1, 2].map((k) => s.camera.position[k]!) as [number, number, number];
  // rovina okolo domu je zevnitř vidět jen přes sklo, na kterém paprsek skončí
  const plane = s.trace.materials.findIndex((m) => m.color[0] === 0.205);
  expect(plane).toBeGreaterThan(0);
  let out = 0;
  const rays = 4000;
  for (let i = 0; i < rays; i++) {
    const z = 1 - (2 * i + 1) / rays;
    const a = i * 2.399963;
    const r = Math.sqrt(1 - z * z);
    const hit = tracer.cast(from, [r * Math.cos(a), z, r * Math.sin(a)]);
    if (!hit || s.trace.material[hit.triangle] === plane) out++;
  }
  // sklo i dveře paprsek zastaví, takže ven nesmí uniknout žádný
  expect(out).toBe(0);
});

test('změna barvy fasády je jiná scéna, uložené nastavení pohledu ne', async () => {
  const before = p;
  const a = (await shoot(outside, { ...small(NOON), samples: 1 })).meta;
  const view = { id: 'v', name: 'Zahrada', kind: 'orbit' as const, floorId: null, ...outside };
  run(saveVisualView({ ...view, image: small(NOON) }));
  expect(sameScene(before, p)).toBe(true);
  expect(loadEdc(saveEdc(p)).project.visual!.views![0]!.image).toEqual(small(NOON));
  run(
    saveVisualMaterial({
      ...{ id: 'm', name: 'Cihlová', color: '#a04030', roughness: 0.9, metalness: 0 },
    } as never),
  );
  run(assignSurface({ target: { kind: 'type', type: 'facade' }, materialId: 'm' } as never));
  expect(sameScene(before, p)).toBe(false);
  const b = (await shoot(outside, { ...small(NOON), samples: 1 })).meta;
  expect(b.revize).not.toBe(a.revize);
});
