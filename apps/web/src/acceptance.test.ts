/**
 * Celková přejímka digitálního dvojčete (#362): jeden posun okna a jedna změna povrchu projdou všemi
 * výstupy, potom totéž bez obrazovky přes MCP. S ACCEPT_OUT=složka uloží soubory pro kontrolu cizími
 * programy, postup je v docs/plan/prejimka-dvojcete.md.
 */
import 'fake-indexeddb/auto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  DEFAULT_PRESENTATION as CLIP,
  type Command,
  type Id,
  type Project,
  addFloor,
  applyPatches,
  assignSurface,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBuildPlan,
  saveDrawingSection,
  savePresentation,
  saveRoof,
  setMaterialPrice,
} from '@ed/core';
import {
  type BomTrade,
  HIDDEN_LAYERS,
  presentationClip,
  projectBom,
  projectCatalogItems,
  sectionThrough,
} from '@ed/electrical';
import { importPlan, sceneRevision, updateOpening, visualScene, withoutShape } from '@ed/geometry';
import {
  buildImportPlan,
  dxfDrawing,
  dxfMmPerPt,
  proposeImport,
  suggestCrop,
  suggestDxfProfile,
} from '@ed/import';
import { loadEdc, saveEdc } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { ACCEPT, acceptA, acceptB } from '../../../fixtures/twin/acceptance';
import { bomRow } from './bomView';
import { routedFor, tableFor } from './editor/routing';
import { drawSet, exportDrawingSet } from './export/drawing-set';
import { type HandoverOptions, houseHandover, houseScene } from './export/house-model';
import i18n from './i18n';
import type { Proposal } from './mcpData';
import { type McpSession, createMcpSession } from './mcpSession';
import { useProjectStore } from './store';

const fixture = (file: string) =>
  new Uint8Array(readFileSync(new URL('../../../fixtures/' + file, import.meta.url)));
const open = (file: string) => loadEdc(fixture(file)).project;
const { t } = i18n;
const OUT = process.env['ACCEPT_OUT'];
const write = (name: string, bytes: Uint8Array) => {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}`, bytes);
};
const routing = (p: Project) => {
  const items = projectCatalogItems(p, DEFAULT_CATALOG_CZ);
  return {
    profile: loadBuiltinProfile('CZ-2026-12'),
    itemOf: (code: string) => items.get(code) ?? null,
  };
};
const user = createSeededIdGenerator(362);
const run = (p: Project, c: Command, ids = user) => execute(p, c, { ids, actor: 'user' }).state;
function build(
  start: (ids: typeof user) => Project,
  steps: (p: () => Project) => Generator<Command>,
) {
  const ids = createSeededIdGenerator(1000);
  let p = start(ids);
  for (const c of steps(() => p)) p = run(p, c, ids);
  return p;
}
const houseA = () => build(() => open('twin/house.edc'), acceptA);
const houseB = () => build((ids) => createProject({ name: 'Dům B' }, ids), acceptB);

/** Ukázkové soubory pro e2e a ruční zkoušení; po změně domů je přepíše UPDATE_FIXTURES=1. */
test('ukázkové soubory odpovídají postupu v acceptance.ts', () => {
  for (const [name, p] of [
    ['a', houseA()],
    ['b', houseB()],
  ] as const) {
    const file = `twin/acceptance-${name}.edc`;
    if (process.env['UPDATE_FIXTURES'])
      writeFileSync(new URL('../../../fixtures/' + file, import.meta.url), saveEdc(p));
    expect(open(file)).toEqual(p);
  }
});
const bill = (p: Project) =>
  projectBom(p, DEFAULT_CATALOG_CZ, tableFor(p, routing(p))).lines.map((l) => {
    const { key, name, qty, unit, price, cost } = bomRow(p, l, t);
    return { key, name, qty, unit, price, cost };
  });
const changedRows = (a: Project, b: Project) => {
  const [x, y] = [a, b].map((p) => new Map(bill(p).map((r) => [r.key, JSON.stringify(r)])));
  return [...new Set([...x!.keys(), ...y!.keys()])].filter((k) => x!.get(k) !== y!.get(k));
};
const at = new Date('2027-06-21T10:00:00Z');
const model = (p: Project, o: HandoverOptions) => {
  const { itemOf } = routing(p);
  return houseHandover(
    p,
    o,
    { asset: () => null, itemOf, cables: routedFor(p, routing(p)).list },
    t,
    at,
  );
};
const everything = { layers: HIDDEN_LAYERS, furniture: true, surroundings: true, lights: true };
const drawings = (p: Project, format: 'pdf' | 'dxf' | 'svg') =>
  exportDrawingSet(p, { format }, routing(p).itemOf, new Map(), t);
const mainWindow = (p: Project) =>
  Object.values(p.openings).find(
    (o) => o.kind === 'window' && p.walls[o.wallId]!.floorId === p.floorOrder[0],
  )!;
const center = (values: readonly number[]) => (Math.min(...values) + Math.max(...values)) / 2;
/** Střed obálky prvku ve scéně obrazu, v mm. */
const seen = (p: Project, id: Id) => {
  const xyz = visualScene(p).patches.flatMap((q) => (q.sourceId === id ? q.positions : []));
  return [0, 1, 2].map((k) => center(xyz.filter((_, i) => i % 3 === k)));
};
const glb = (p: Project, id: Id) => {
  const scene = houseScene(p, {}, { asset: () => null, itemOf: routing(p).itemOf, cables: [] }, t);
  const nodes = scene.data.nodes!.flatMap((n) => n.children ?? []);
  const own = nodes.filter((n) => n.extras!['id'] === id);
  const xyz = own.flatMap((n) => n.part!.flatMap((i) => [...scene.data.parts[i]!.positions]));
  return [0, 1, 2].map(
    (k) => center(xyz.filter((_, i) => i % 3 === k)) * 1000 + scene.originMm[k]!,
  );
};
const far = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((v, i) => v - b[i]!));

beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const file = /(4|7)00(Regular|Bold)\/NotoSans_\w+\.ttf/.exec(url)![0];
    const at = new URL('../node_modules/@expo-google-fonts/noto-sans/' + file, import.meta.url);
    return new Response(readFileSync(at));
  });
});
afterAll(() => vi.unstubAllGlobals());

test('dům A: okno o 300 mm vedle sedí v půdorysu, řezu, fasádě, 3D i souborech, Zpět vrátí původní', async () => {
  const window = mainWindow(houseA());
  let p = houseA();
  // stejný dům dvakrát má stejné prvky z výkresu
  expect(mainWindow(p).id).toBe(window.id);
  p = run(p, saveDrawingSection({ id: 'okno', name: 'O', ...sectionThrough(p, window.id)! }));
  const step = execute(p, updateOpening({ id: window.id, offsetMm: window.offsetMm + 300 }), {
    ...{ ids: user, actor: 'user' },
  });
  const moved = step.state;
  const hit = (q: Project, sheet: string) =>
    drawSet(q, t, false, at)
      .sheets.find((s) => s.number === sheet)!
      .hits.find((h) => h.id === window.id)!;
  const scaleOf = (sheet: string) =>
    drawSet(p, t, false, at).sheets.find((s) => s.number === sheet)!.views[0]!.scale;
  for (const sheet of ['A101', 'A301'])
    expect(Math.abs(hit(moved, sheet).x - hit(p, sheet).x) * scaleOf(sheet)).toBeCloseTo(300, 3);
  // řez vedený původním otvorem okno pořád řeže, ve stejné výšce
  expect(hit(moved, 'A201').y).toBeCloseTo(hit(p, 'A201').y, 6);
  expect(far(seen(moved, window.id), seen(p, window.id))).toBeCloseTo(300, 1);
  expect(far(glb(moved, window.id), glb(p, window.id))).toBeCloseTo(300, 1);
  for (const [name, q] of [
    ['pred', p],
    ['po', moved],
  ] as const) {
    write(`dum-a-${name}.edc`, saveEdc(q));
    write(`dum-a-${name}.ifc`, model(q, { format: 'ifc', ...everything }).bytes);
    write(`dum-a-${name}.glb`, model(q, { format: 'glb', ...everything }).bytes);
    write(`dum-a-${name}.pdf`, (await drawings(q, 'pdf')).bytes);
    write(`dum-a-${name}.dxf`, (await drawings(q, 'dxf')).bytes);
  }
  write('okno.json', new TextEncoder().encode(JSON.stringify({ id: window.id })));
  const back = applyPatches(moved, step.inversePatches);
  expect(back).toEqual(p);
  expect(sceneRevision(back)).toBe(sceneRevision(p));
  expect(model(back, { format: 'ifc' }).bytes).toEqual(model(p, { format: 'ifc' }).bytes);
});

const faceOf = (p: Project, n: number) => {
  const walls = new Set(
    visualScene(p).patches.flatMap((q) =>
      q.target?.kind === 'face' && q.type === 'facade' ? [JSON.stringify(q.target)] : [],
    ),
  );
  return JSON.parse([...walls].sort()[n]!) as { kind: 'face'; wallId: Id; side: 'left' | 'right' };
};
test('dům A: povrch líce mění jediný řádek výkazu, den, noc a prezentace žádný', () => {
  let p = run(houseA(), assignSurface({ target: faceOf(houseA(), 0), product: 'Omítka A' }));
  p = run(
    p,
    setMaterialPrice({ key: 'finish:' + JSON.stringify(['facade', 'Omítka A']), price: 200 }),
  );
  const wider = run(p, assignSurface({ target: faceOf(p, 1), product: 'Omítka A' }));
  // jediný materiál a práce, která k němu patří; jiný materiál ani práce se nehne
  expect(changedRows(p, wider)).toEqual(['finish:["facade","Omítka A"]', 'work:finish:facade']);
  const row = (q: Project) => bill(q).find((r) => r.key.startsWith('finish:["facade"'))!;
  expect(row(wider).qty).toBeGreaterThan(row(p).qty);
  expect(row(wider).cost).toBe(Math.round(row(wider).qty * 200 * 100));

  const before = JSON.stringify(wider);
  const rows = bill(wider);
  const clip = presentationClip(wider, { ...CLIP }, drawSet(wider, t, true, at), at.getTime())!;
  for (let i = 0; i < clip.total; i += 90) clip.frame(i);
  for (const utcMs of [Date.UTC(2027, 5, 21, 10), Date.UTC(2027, 11, 21, 22)])
    expect(model(wider, { format: 'glb', utcMs, lights: true }).bytes.length).toBeGreaterThan(1000);
  expect(JSON.stringify(wider)).toBe(before);
  expect(bill(wider)).toEqual(rows);
});

test('dům B: chybějící podklady se ohlásí a výstupy vzniknou i ze svahu a otočeného patra', async () => {
  const p = houseB();
  const set = await drawings(p, 'pdf');
  expect(set.sheets).toEqual(['A101', 'A102', 'A201', 'A301', 'A401']);
  expect(set.omitted).toHaveLength(2);
  expect(set.omitted.join(' ')).toMatch(/Sever.*Střecha/is);
  const ifc = model(p, { format: 'ifc', ...everything });
  const house = model(p, { format: 'glb', ...everything });
  // střecha bez sklonu se nevymyslí: chybí i v souborech a je to napsané
  for (const { omitted } of [ifc, house])
    expect(omitted).toContain('Střecha bez tvaru, chybí jí sklon nebo nesedí půdorys: 1');
  expect(ifc.omitted.join(' ')).toContain('Pozemek a okolí');
  const complete = run(p, saveRoof({ id: p.roofs![0]!.id, pitchDeg: 35 }));
  expect(withoutShape(complete)).toEqual([]);
  // okno v patře otočeném o 12° je v prostoru tam, kde na výkresu
  const upper = Object.values(p.openings).find(
    (o) => p.walls[o.wallId]!.floorId === p.floorOrder[1],
  )!;
  const moved = run(p, updateOpening({ id: upper.id, offsetMm: upper.offsetMm + 300 }));
  const [a, b] = [seen(p, upper.id), seen(moved, upper.id)];
  expect(far(a, b)).toBeCloseTo(300, 1);
  const turn = (Math.atan2(Math.abs(b[2]! - a[2]!), Math.abs(b[0]! - a[0]!)) * 180) / Math.PI;
  expect(Math.min(turn, 90 - turn)).toBeCloseTo(12, 1);
  expect(far(glb(moved, upper.id), glb(p, upper.id))).toBeCloseTo(300, 1);
  write('dum-b.edc', saveEdc(p));
  write('dum-b.ifc', ifc.bytes);
  write('dum-b.glb', house.bytes);
  write('dum-b.pdf', set.bytes);
  write('dum-b.dxf', (await drawings(p, 'dxf')).bytes);
  expect(loadEdc(saveEdc(p)).project).toEqual(p);
});

/** Dům z cizího DXF stejnou cestou jako okno importu. */
function fromDxf(name: string) {
  const d = dxfDrawing(fixture('dxf/' + name));
  const mmPerPt = dxfMmPerPt(d, d.unit);
  const base = { id: 'x', name: 'x', styleRules: [], wallThicknessesMm: [] };
  const profile = suggestDxfProfile(d.page, base, { mmPerPt });
  const proposal = proposeImport(d.page, profile, {
    ...{ mmPerPt, crop: suggestCrop(d.page, profile)! },
  });
  let p = run(createProject({ name: 'Z výkresu' }, user), addFloor({ name: '1. NP' }));
  const { payload } = buildImportPlan(proposal, {
    ...{ floorId: p.floorOrder[0]!, originMm: { x: 0, y: 0 }, reason: () => '' },
  });
  p = run(p, importPlan(payload));
  return p;
}
test.each([
  ['EDC schématu 66', () => open('foundation/house-v66.edc')],
  ['EDC schématu 66 s hromosvodem', () => open('foundation/house-lps-v66.edc')],
  ['DXF v metrech', () => fromDxf('dum-m-r2018.dxf')],
  ['DXF v milimetrech', () => fromDxf('dum-mm-r2000.dxf')],
])('%s: výkresy, IFC, GLB a prezentace vzniknou, projekt se nezmění', async (_, load) => {
  const p = load();
  const before = JSON.stringify(p);
  const set = await drawings(p, 'dxf');
  expect(set.sheets).toContain('A101');
  expect(set.sheets).toContain('A301');
  for (const format of ['ifc', 'glb'] as const)
    expect(model(p, { format, ...everything }).bytes.length).toBeGreaterThan(5000);
  expect(presentationClip(p, CLIP, drawSet(p, t, true, at), at.getTime())!.total).toBe(1080);
  expect(JSON.stringify(p)).toBe(before);
  expect(loadEdc(saveEdc(p)).project).toEqual(p);
});

let session: McpSession;
let pending: Proposal | null = null;
function connect(trades: BomTrade[] | null) {
  session?.dispose();
  session = createMcpSession({
    ...{ routing: () => routing(project()), catalog: () => DEFAULT_CATALOG_CZ, trades, gui: null },
    onPending: (next) => (pending = next),
    onMessage: () => {},
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: () => {},
  });
}
const project = () => useProjectStore.getState().project;
async function call(name: string, args: object = {}) {
  const raw = await session.handle(JSON.stringify({ key: 'k', name, args }));
  const { result } = JSON.parse(raw!) as {
    result: {
      isError?: boolean;
      content: { text: string; resource?: { text?: string; blob?: string } }[];
    };
  };
  const [first, second] = result.content;
  if (result.isError) throw Error(first!.text);
  const { text, blob } = second?.resource ?? {};
  return {
    ...{ data: JSON.parse(first!.text) },
    file: blob ? new Uint8Array(Buffer.from(blob, 'base64')) : new TextEncoder().encode(text ?? ''),
  };
}
const propose = (c: Command) => {
  const { type, payload } = c as unknown as { type: string; payload: object };
  const operation = { action: 'update', entity: 'command', data: { type, payload } };
  return call('preview_edit', { operations: [operation] });
};
async function approved(c: Command) {
  const before = project();
  await propose(c);
  expect(project()).toBe(before);
  session.approve(pending!);
  expect(project()).not.toBe(before);
}
/** Nově vzniklá ID jsou pokaždé jiná, porovnává se jejich pořadí. */
function plain(p: Project, known: Project) {
  const text = JSON.stringify({ ...p, id: '', meta: null });
  const old = JSON.stringify(known);
  const names = new Map<string, string>();
  return text.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, (id) => {
    if (old.includes(id) || Object.values(ACCEPT).includes(id as Id)) return id;
    if (!names.has(id)) names.set(id, 'nové-' + names.size);
    return names.get(id)!;
  });
}

test('dům A přes MCP bez obrazovky: stejné prvky, výkaz, světla, listy i soubory, Zpět po krocích', async () => {
  const start = open('twin/house.edc');
  const direct = houseA();
  useProjectStore.getState().replace(start);
  connect(null);
  let steps = 0;
  const it = acceptA(project);
  for (let c = it.next(); !c.done; c = it.next(), steps++) await approved(c.value);
  expect(JSON.parse(plain(project(), start))).toEqual(JSON.parse(plain(direct, start)));
  expect(bill(project())).toEqual(bill(direct));

  // okno, řez, výrobek povrchu: totéž co v aplikaci
  const window = mainWindow(project());
  const built = project();
  const { data: cut } = await call('drawing_set', { view: 'section', through: window.id });
  expect(cut).toMatchObject(sectionThrough(built, window.id)!);
  const { data: scene } = await call('visual_check', { view: 'scene' });
  expect(scene.revision).toBe(sceneRevision(built));
  await approved(updateOpening({ id: window.id, offsetMm: window.offsetMm + 300 }));
  const expected = run(built, updateOpening({ id: window.id, offsetMm: window.offsetMm + 300 }));
  const { data: hits } = await call('drawing_set', { view: 'hits', sheet: 'A101' });
  const mine = hits.items.find((h: { id: string }) => h.id === window.id);
  const same = drawSet(expected, t).sheets[0]!.hits.find((h) => h.id === window.id)!;
  expect(mine).toMatchObject({ x: same.x, y: same.y });

  const { data: lit } = await call('simulate_lighting', {
    roomId: Object.values(project().rooms).find((r) => r.number === '101')!.id,
  });
  expect(JSON.stringify(lit)).toContain(ACCEPT.light);

  const { file: ifc, data: about } = await call('export_document', {
    ...{ document: 'building', format: 'ifc', ...everything },
  });
  const mineIfc = model(expected, { format: 'ifc', ...everything });
  // hlavička nese čas vydání, zbytek souboru je stejný
  const body = (b: Uint8Array) =>
    new TextDecoder()
      .decode(b)
      .split('DATA;')[1]!
      .replace(/IFCOWNERHISTORY[^;]*;/g, '');
  const count = (b: Uint8Array) => body(b).match(/=IFC/g)!.length;
  expect(count(ifc)).toBe(count(mineIfc.bytes));
  expect(about.omitted).toEqual(mineIfc.omitted);
  for (const format of ['pdf', 'dxf'] as const) {
    const { data, file } = await call('export_document', { document: 'drawings', format });
    expect(data.sheets ?? data.sheetNumbers).toEqual([
      'A101',
      'A102',
      'A103',
      'A201',
      'A301',
      'A401',
    ]);
    expect(file.length).toBeGreaterThan(20_000);
  }
  expect((await call('presentation')).data).toMatchObject({ total: 1080, durationS: 36 });

  // obnova: krok po kroku zpět až na původní dům
  for (let i = 0; i <= steps; i++) useProjectStore.getState().undo();
  expect(project()).toEqual(start);
});

test('připojení jen pro elektro nezmění dům, povrch, pozemek ani plán stavby a projekt zůstane', async () => {
  const p = houseA();
  useProjectStore.getState().replace(p);
  connect(['electrical']);
  const window = mainWindow(p);
  const foreign: Command[] = [
    updateOpening({ id: window.id, offsetMm: window.offsetMm + 300 }),
    assignSurface({ target: faceOf(p, 0), product: 'Omítka A' }),
    saveDrawingSection({ id: 's', name: 'S', ...sectionThrough(p, window.id)! }),
    [...acceptA(() => p)].find((c) => c.type === 'plot.save')!,
    savePresentation({ presentation: CLIP }),
    saveBuildPlan({ plan: null }),
  ];
  for (const c of foreign) await expect(propose(c), c.type).rejects.toThrow();
  expect(pending).toBeNull();
  expect(project()).toBe(p);
});
