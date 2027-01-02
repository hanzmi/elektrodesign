import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Project, createSeededIdGenerator, execute } from '@ed/core';
import { HIDDEN_LAYERS } from '@ed/electrical';
import { addWalls, describeModel, saveEquipment, updateOpening } from '@ed/geometry';
import { loadEdc, readIfc, readModel, stripJpeg, unpackModelZip } from '@ed/io';
import { expect, test } from 'vitest';
import i18n from '../i18n';
import { type HandoverOptions, houseHandover, houseScene } from './house-model';

const ids = createSeededIdGenerator(5);
const open = (file: string) =>
  loadEdc(readFileSync(new URL('../../../../fixtures/' + file, import.meta.url))).project;
const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const input = {
  asset: () => null,
  itemOf: (c: string) => byCode.get(c) ?? null,
  cables: [],
};
const at = new Date('2026-06-21T10:00:00Z');
const make = (p: Project, o: HandoverOptions) => houseHandover(p, o, input, i18n.t, at);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const glbJson = (b: Uint8Array) =>
  JSON.parse(text(b.subarray(20, 20 + new DataView(b.buffer, b.byteOffset).getUint32(12, true))));

test('stěna 5 000 mm má v GLB 5 m a dům není zrcadlený', () => {
  let p = open('twin/house.edc');
  const before = new Set(Object.keys(p.walls));
  p = execute(
    p,
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 20_000, y: 0 },
        { x: 25_000, y: 0 },
      ],
      ...{ thicknessMm: 200, heightMm: 2600, type: 'partition' },
    } as never),
    { ids, actor: 'user' },
  ).state;
  const id = Object.keys(p.walls).find((w) => !before.has(w))!;
  const scene = houseScene(p, {}, input, i18n.t);
  const own = scene.data
    .nodes!.flatMap((n) => n.children ?? [])
    .filter((n) => n.extras!['id'] === id);
  const parts = own.flatMap((n) => n.part!.map((i) => scene.data.parts[i]!));
  const size = describeModel(parts, { mmPerUnit: 1000, up: 'y', turns: 0 });
  expect(size.widthMm).toBeCloseTo(5000, 1);
  expect(size.heightMm).toBeCloseTo(2600, 1);
  // střed stěny leží v osách glTF na x projektu vpravo a z podle osy y výkresu
  const xs = parts.flatMap((q) => [...q.positions].filter((_, i) => i % 3 === 0));
  const zs = parts.flatMap((q) => [...q.positions].filter((_, i) => i % 3 === 2));
  const mid = (v: number[], k: number) =>
    ((Math.min(...v) + Math.max(...v)) / 2) * 1000 + scene.originMm[k]!;
  expect(mid(xs, 0)).toBeCloseTo(22_500, 0);
  expect(mid(zs, 2)).toBeCloseTo(0, 0);
});

test('GLB jde přečíst, má strom podlaží a ID prvků', () => {
  const p = open('twin/house.edc');
  const { bytes, omitted } = make(p, { format: 'glb', layers: ['sewage'], furniture: true });
  const json = glbJson(bytes);
  const floors = json.scenes[0].nodes.map((i: number) => json.nodes[i]);
  expect(floors.map((n: { extras: { id: string } }) => n.extras.id)).toEqual(p.floorOrder);
  const kinds = new Set(json.nodes.map((n: { extras?: { druh?: string } }) => n.extras?.druh));
  expect(kinds).toContain('sewage');
  expect(readModel('dum.glb', bytes).missing).toEqual([]);
  expect(omitted.join('\n')).toContain('Kamery');
  // stejný návrh, stejné bajty
  expect(make(p, { format: 'glb', layers: ['sewage'], furniture: true }).bytes).toEqual(bytes);
});

test('posun okna v IFC nezmění žádné GlobalId a změní jen to okno', () => {
  const p = open('twin/house.edc');
  const window = Object.values(p.openings).find((o) => o.kind === 'window')!;
  const moved = execute(
    p,
    updateOpening({ id: window.id, offsetMm: window.offsetMm + 300 } as never),
    { ids, actor: 'user' },
  ).state;
  const guids = (q: Project) =>
    [...text(make(q, { format: 'ifc' }).bytes).matchAll(/=(IFC\w+)\('([0-3][\w$]{21})'/g)].map(
      (m) => m[1] + m[2]!,
    );
  const before = guids(p);
  expect(new Set(before).size).toBe(before.length);
  expect(guids(moved)).toEqual(before);
});

test('IFC s rozvody, prvky a vybavením: vlastní import je nepřevezme podruhé', () => {
  let p = open('m4/reference.edc');
  const floorId = p.floorOrder[0]!;
  const box = { floorId, y: -1000, widthMm: 600, heightMm: 600 };
  for (const [i, kind] of (['bath', 'fridge', 'sofa'] as const).entries())
    p = execute(p, saveEquipment({ ...box, kind, x: 500 + i * 900 }), { ids, actor: 'user' }).state;
  const { written, bytes, omitted } = make(p, {
    ...{ format: 'ifc', layers: HIDDEN_LAYERS, furniture: true },
  });
  expect(written).toMatchObject({
    ...{ IFCSANITARYTERMINAL: 1, IFCELECTRICAPPLIANCE: 1, IFCFURNITURE: 1 },
    ...{ IFCELECTRICDISTRIBUTIONBOARD: 1, IFCLIGHTFIXTURE: 2, IFCCABLECARRIERSEGMENT: 5 },
  });
  expect(readIfc(text(bytes)).lost).toEqual([]);
  expect(omitted.join('\n')).toContain('KNX');
});

test('skryté údaje, licencovaný model a chybějící textura', () => {
  const base = open('m4/reference.edc');
  const floorId = base.floorOrder[0]!;
  const model = {
    ...{ id: 'kreslo', name: 'Křeslo od babičky', assetId: `models/${'a'.repeat(64)}.glb` },
    ...{ source: '', licence: 'jen osobní', shareable: false, mmPerUnit: 1000, up: 'y', turns: 0 },
    ...{ widthMm: 500, depthMm: 500, heightMm: 900, triangles: 12, missing: [] },
    ...{ cornerMm: { x: 0, y: 0, z: 0 }, anchorMm: { x: 250, y: 250, z: 0 } },
    outline: [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 500 },
    ],
  };
  let p = {
    ...base,
    name: 'Novákovi',
    visual: {
      materials: [
        {
          ...{ id: 'm', name: 'Omítka', color: '#ffffff', roughness: 1, metalness: 0 },
          texture: {
            ...{ name: 'dvůr.jpg', source: '', licence: '', widthMm: 500, heightMm: 500 },
            ...{ assetId: `textures/${'b'.repeat(64)}.jpg`, rotationDeg: 0 },
          },
        },
      ],
      surfaces: [{ target: { kind: 'type', type: 'facade' }, materialId: 'm' }],
      models: [model],
    },
  } as unknown as Project;
  p = execute(
    p,
    saveEquipment({
      ...{ floorId, kind: 'chair', x: 1000, y: -1000, widthMm: 500, heightMm: 500 },
      modelId: 'kreslo',
    }),
    { ids, actor: 'user' },
  ).state;
  const full = make(p, { format: 'glb', furniture: true }).omitted.join('\n');
  expect(full).toContain('Křeslo od babičky se nepřenesl, licence nedovoluje předání');
  expect(full).toContain('dvůr.jpg');
  const room = Object.values(p.rooms)[0]!.name;
  const ifc = text(make(p, { format: 'ifc', anonymous: true }).bytes);
  expect(text(make(p, { format: 'ifc' }).bytes)).toContain('Nov\\X2\\');
  for (const s of ['Nov\\X2\\', room]) expect(ifc).not.toContain(s);

  const zip = make(p, { format: 'blender', anonymous: true, utcMs: at.getTime() });
  const files = unpackModelZip(zip.bytes);
  expect(Object.keys(files).sort()).toEqual([
    'CTETE-NEJDRIV.txt',
    'dum.glb',
    'protokol.txt',
    'scena.json',
  ]);
  const json = glbJson(files['dum.glb']!);
  expect(json.extensions.KHR_lights_punctual.lights[0].type).toBe('directional');
  expect(JSON.stringify(json)).not.toMatch(/Novákovi|file:|https?:/);
  const scene = JSON.parse(text(files['scena.json']!));
  expect(scene.slunce.vyskaDeg).toBeGreaterThan(55);
});

test('z JPEG zmizí EXIF, obraz a barvy zůstanou', () => {
  const block = (marker: number, data: number[]) => [0xff, marker, 0, data.length + 2, ...data];
  const image = [0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9];
  const jpeg = Uint8Array.from([
    ...[0xff, 0xd8, ...block(0xe0, [1]), ...block(0xe1, [9, 9, 9]), ...block(0xdb, [5])],
    ...image,
  ]);
  expect([...stripJpeg(jpeg)]).toEqual([
    ...[0xff, 0xd8, ...block(0xe0, [1]), ...block(0xdb, [5])],
    ...image,
  ]);
});
