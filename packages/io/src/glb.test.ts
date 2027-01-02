import {
  type Equipment,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  restrictedModels,
  saveVisualModel,
  type VisualModel,
} from '@ed/core';
import {
  describeModel,
  instanceMatrix,
  modelAnchor,
  saveEquipment,
  visualScene,
} from '@ed/geometry';
import { strToU8, zipSync } from 'fflate';
import { expect, test, vi } from 'vitest';
import { loadEdc, saveEdc } from './edc';
import { usedAssets } from './backup';
import { type ModelData, readModel, writeGlb } from './glb';
import { houseModel } from './house-model';

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);
const plain = {
  ...{ name: 'dřevo', roughness: 0.6, metalness: 0, doubleSided: false, blend: false },
  color: [0.6, 0.4, 0.2, 1] as [number, number, number, number],
  emissive: [0, 0, 0] as [number, number, number],
  ...{ texture: null, normal: null },
};
/** Kvádr od počátku, v metrech, osa y nahoru. */
export function boxModel(w: number, h: number, d: number): ModelData {
  const v = [0, 1].flatMap((z) => [0, 1].flatMap((y) => [0, 1].map((x) => [x * w, y * h, z * d])));
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return {
    images: [],
    parts: [
      {
        ...{ name: 'kvádr', material: plain, uvs: null },
        positions: Float32Array.from(v.flat()),
        normals: Float32Array.from(v.flatMap(() => [0, 1, 0])),
        indices: Uint32Array.from(quads.flatMap(([a, b, c, e]) => [a!, b!, c!, a!, c!, e!])),
      },
    ],
  };
}
const gltf = (extra: object = {}, uri = 'data.bin') => {
  const glb = writeGlb(boxModel(1, 0.5, 0.4));
  const d = new DataView(glb.buffer);
  const n = d.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
  json.buffers[0].uri = uri;
  return {
    json: strToU8(JSON.stringify({ ...json, ...extra })),
    bin: glb.slice(28 + n),
    raw: json,
  };
};

test('zápis a čtení GLB zachová rozměry, barvu i počet trojúhelníků', () => {
  const r = readModel('a.glb', writeGlb(boxModel(1, 0.5, 0.4)));
  expect(r.triangles).toBe(12);
  expect(r.max[0] - r.min[0]).toBeCloseTo(1, 6);
  expect(r.parts[0]!.material.color).toEqual([0.6, 0.4, 0.2, 1]);
  const size = describeModel(r.parts, { mmPerUnit: 1000, up: 'y', turns: 0 });
  expect(size).toMatchObject({ widthMm: 1000, depthMm: 400, heightMm: 500 });
  // tentýž soubor s osou z nahoru a v centimetrech
  expect(describeModel(r.parts, { mmPerUnit: 10, up: 'z', turns: 1 })).toMatchObject({
    widthMm: 5,
    depthMm: 10,
    heightMm: 4,
  });
  // stejný vstup, stejné bajty, a tím i stejné uložení
  expect(writeGlb(r)).toEqual(writeGlb(r));
});

test('glTF s místními přílohami i v balíčku ZIP; uzly s posunem a zrcadlením se sečtou', () => {
  const { bin, raw } = gltf();
  const json = strToU8(
    JSON.stringify({
      ...raw,
      nodes: [
        { children: [1], scale: [2, 2, 2] },
        { mesh: 0, translation: [1, 0, 0], scale: [-1, 1, 1] },
      ],
      scenes: [{ nodes: [0] }],
    }),
  );
  const r = readModel('x/a.gltf', json, { 'x/data.bin': bin });
  expect([r.min[0], r.max[0], r.max[1]].map((v) => +v.toFixed(4))).toEqual([0, 2, 1]);
  const zip = zipSync({ 'm/a.gltf': json, 'm/data.bin': bin });
  expect(readModel('a.zip', zip).triangles).toBe(12);
});

test('vzdálená textura a cesta mimo balíček se nestahují a vypíšou se', () => {
  const calls = vi.spyOn(globalThis, 'fetch');
  const { json, bin } = gltf({
    images: [
      { uri: 'https://example.com/wood.png' },
      { uri: '../../tajne.png' },
      { uri: 'ok.png' },
    ],
    textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
    materials: [
      {
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        normalTexture: { index: 1 },
      },
    ],
  });
  const r = readModel('a.gltf', json, { 'data.bin': bin });
  expect(r.missing).toEqual(['https://example.com/wood.png', '../../tajne.png']);
  expect(r.triangles).toBe(12);
  expect(calls).not.toHaveBeenCalled();
  // uložený soubor už žádný odkaz nemá
  expect(new TextDecoder().decode(writeGlb(r))).not.toContain('example.com');
  calls.mockRestore();
});

test('obrázky se přibalí podle obsahu, ne podle přípony', () => {
  const { json, bin } = gltf({
    images: [{ uri: 'a.jpg' }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
  });
  const r = readModel('a.gltf', json, { 'data.bin': bin, 'a.jpg': PNG });
  expect(r.images).toEqual([{ mime: 'image/png', bytes: PNG }]);
  expect(readModel('b.glb', writeGlb(r)).images[0]!.bytes).toEqual(PNG);
});

test('poškozené a nebezpečné soubory skončí srozumitelnou chybou', () => {
  const glb = writeGlb(boxModel(1, 1, 1));
  const { json, bin, raw } = gltf();
  const long = structuredClone(raw);
  long.accessors[0].count = 1e6;
  const wild = structuredClone(raw);
  wild.bufferViews[0].byteLength = 1e9;
  const loop = structuredClone(raw);
  loop.nodes = [{ mesh: 0, children: [0] }];
  const bad = (v: object) => () =>
    readModel('a.gltf', strToU8(JSON.stringify(v)), { 'data.bin': bin });
  expect(() => readModel('a.glb', glb.subarray(0, glb.length - 50))).toThrow('neúplný');
  expect(() => readModel('a.glb', PNG)).toThrow('není GLB');
  expect(() => readModel('a.gltf', json)).toThrow('.bin');
  expect(bad(long)).toThrow('přesahují');
  expect(bad(wild)).toThrow('přesahují');
  expect(bad(loop)).toThrow('zacyklený');
  expect(bad({ ...raw, extensionsRequired: ['KHR_draco_mesh_compression'] })).toThrow('Draco');
  expect(() => readModel('a.zip', zipSync({ 'a.txt': PNG }))).toThrow('není model');
});

function chairs() {
  const bytes = writeGlb(boxModel(0.5, 0.9, 0.55));
  const size = describeModel(readModel('a', bytes).parts, { mmPerUnit: 1000, up: 'y', turns: 0 });
  const model: VisualModel = {
    ...{ id: 'chair', name: 'Židle', source: '', licence: '', shareable: true },
    ...{ mmPerUnit: 1000, up: 'y', turns: 0, triangles: 12, missing: [], ...size },
    anchorMm: modelAnchor('centre', size),
    assetId: `models/${'a'.repeat(64)}.glb`,
  };
  const ids = createSeededIdGenerator(1);
  const ctx = { ids, actor: 'user' } as const;
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1' }), ctx).state;
  const floorId = p.floorOrder[0]!;
  p = execute(p, saveVisualModel(model), ctx).state;
  for (let i = 0; i < 20; i++)
    p = execute(
      p,
      saveEquipment({
        ...{ floorId, kind: 'chair', x: i * 600, y: 0, widthMm: 500, heightMm: 550 },
        ...{ modelId: 'chair', elevationMm: 900 },
      }),
      ctx,
    ).state;
  return { p, bytes, model, ctx };
}

test('dvacet židlí má jednu geometrii a po přenosu v EDC stejné rozměry', () => {
  const { p, bytes, model } = chairs();
  const used = usedAssets(p, { [model.assetId]: bytes, 'models/jine.glb': bytes });
  expect(Object.keys(used)).toEqual([model.assetId]);
  const back = loadEdc(saveEdc(p, { assets: used }));
  expect(back.project).toEqual(p);
  expect(back.assets[model.assetId]).toEqual(bytes);
  const { instances } = visualScene(back.project);
  expect(instances).toHaveLength(20);
  expect(new Set(instances.map((i) => i.assetId)).size).toBe(1);
  const r = readModel('a', back.assets[model.assetId]!);
  const xs = [r.min, r.max].map((v) => apply(instances[3]!.matrix, v));
  expect(xs[0]!.map(Math.round)).toEqual([1800, 1, 0]);
  expect(xs[1]!.map(Math.round)).toEqual([2300, 901, 550]);
});
const apply = (m: number[], [x, y, z]: readonly number[]) =>
  [0, 1, 2].map((r) => m[r]! * x! + m[4 + r]! * y! + m[8 + r]! * z! + m[12 + r]!);

test('natočení a zrcadlení drží model v obdélníku z výkresu', () => {
  const { p, bytes, model } = chairs();
  const e = Object.values(p.equipment)[0]!;
  const r = readModel('a', bytes);
  for (const turns of [0, 1, 2, 3])
    for (const mirrored of [false, true]) {
      const side = turns % 2 ? { widthMm: 550, heightMm: 500 } : {};
      const row: Equipment = {
        ...e,
        x: 100,
        y: 200,
        turns,
        ...side,
        ...(mirrored && { mirrored }),
      };
      const m = instanceMatrix(model, row, 0);
      const [a, b] = [apply(m, r.min), apply(m, r.max)];
      expect([Math.min(a[0]!, b[0]!), Math.min(a[2]!, b[2]!)].map(Math.round)).toEqual([100, 200]);
      expect(Math.abs(a[0]! - b[0]!)).toBeCloseTo(row.widthMm, 3);
      expect(Math.abs(a[2]! - b[2]!)).toBeCloseTo(row.heightMm, 3);
    }
});

test('výměna modelu drží ID a bod vložení; ručně upravený rozměr zůstane', () => {
  const { p, model, ctx } = chairs();
  const [first, second] = Object.values(p.equipment);
  const q = execute(p, saveEquipment({ ...second!, widthMm: 700 }), ctx).state;
  const size = { widthMm: 800, depthMm: 600, heightMm: 1000 };
  const next = { ...model, ...size, anchorMm: { x: 400, y: 300, z: 0 } };
  const r = execute(q, saveVisualModel(next), ctx).state;
  expect(r.equipment[first!.id]).toMatchObject({
    ...{ widthMm: 800, heightMm: 600, x: -150, y: -25, elevationMm: 1000 },
  });
  expect(r.equipment[second!.id]).toEqual(q.equipment[second!.id]);
  expect(
    restrictedModels({ visual: { ...r.visual!, models: [{ ...next, shareable: false }] } }),
  ).toHaveLength(1);
});

test('dům s dvaceti židlemi: geometrie v GLB jednou, kusy ve skutečné velikosti', () => {
  const { p, bytes, model } = chairs();
  const house = houseModel(p, {
    asset: (id) => (id === model.assetId ? bytes : null),
    name: (type) => type,
    furniture: true,
  });
  expect(house.gaps).toEqual([]);
  const glb = writeGlb(house.data);
  const n = new DataView(glb.buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
  const nodes = json.nodes.filter((x: { mesh?: number }) => x.mesh !== undefined);
  expect([nodes.length, json.meshes.length]).toEqual([20, 1]);
  const r = readModel('dum.glb', glb);
  expect(r.max[1] - r.min[1]).toBeCloseTo(0.9, 5);
  expect(r.max[0] - r.min[0]).toBeCloseTo((19 * 600 + 500) / 1000, 4);
});
