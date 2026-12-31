import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type CableSizingSettings,
  type Command,
  DEFAULT_AUTO_ROUTE,
  DEFAULT_CABLE_SIZING,
  type Project,
  SCHEMA_VERSION,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBid,
  saveContract,
  saveTender,
  emptyContact,
} from '@ed/core';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { EdcError } from './errors';
import { usedAssets } from './backup';
import { loadEdc, saveEdc } from './edc';
import { migrateProject, schemaVersionOf } from './migrations';
import { deviceSchema, parseProject } from './schema';
import { stableStringify } from './stable-json';

const fixturePath = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/edc/${name}`, import.meta.url));

function newProject() {
  const ids = createSeededIdGenerator(7);
  const empty = createProject({ name: 'Rodinný dům' }, ids);
  const withFloor = execute(empty, addFloor({ name: '1.NP', clearHeightMm: 2750 }), {
    ids,
    actor: 'user',
  }).state;
  return { empty, withFloor };
}

const savedAt = '2026-12-08T10:00:00.000Z';

function zip(files: Record<string, unknown>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([k, v]) => [
        k,
        strToU8(typeof v === 'string' ? v : JSON.stringify(v)),
      ]),
    ),
  );
}

const manifest = {
  format: 'edc',
  formatVersion: 1,
  schemaVersion: SCHEMA_VERSION,
  appVersion: 't',
  savedAt,
};

function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
    expect.unreachable(`čekala se chyba ${code}`);
  } catch (e) {
    expect(e).toBeInstanceOf(EdcError);
    expect((e as EdcError).code).toBe(code);
  }
}

describe('.edc', () => {
  it('prázdný projekt jde uložit a znovu otevřít beze změny', () => {
    const { empty } = newProject();
    const loaded = loadEdc(saveEdc(empty, { savedAt }));
    expect(loaded.project).toEqual(empty);
    expect(loaded.migratedFrom).toBeNull();
    expect(loaded.manifest).toMatchObject({
      format: 'edc',
      schemaVersion: SCHEMA_VERSION,
      savedAt,
    });
  });

  it('projekt s podlažím a podklady projde round-tripem', () => {
    const { withFloor } = newProject();
    const pdf = new Uint8Array([37, 80, 68, 70]);
    const loaded = loadEdc(saveEdc(withFloor, { savedAt, assets: { 'pudorys.pdf': pdf } }));
    expect(loaded.project).toEqual(withFloor);
    expect(loaded.assets['pudorys.pdf']).toEqual(pdf);
  });

  it('poptávka s přílohou nabídky projde souborem, odebraná příloha se do zálohy nedostane', () => {
    const ids = createSeededIdGenerator(8);
    const run = (p: Project, command: Command) => execute(p, command, { ids, actor: 'user' }).state;
    const assetId = 'offers/00000000-0000-4000-8000-000000000001.pdf';
    const head = { name: 'Okna', scope: '', stageId: null, due: '', note: '' };
    const asked = run(newProject().empty, saveTender(head));
    const project = run(
      asked,
      saveBid({
        tenderId: asked.tenders![0]!.id,
        at: savedAt,
        bid: {
          supplier: 'A',
          contact: '',
          state: 'received',
          number: '',
          askedOn: '',
          receivedOn: '',
          validUntil: '',
          cents: 100,
          vat: 'incl',
          vatPct: null,
          delivery: '',
          warranty: '',
          excluded: '',
          note: '',
          attachment: { assetId, name: 'okna.pdf' },
        },
      }),
    );
    const assets = { [assetId]: new Uint8Array([1]), 'offers/stara.pdf': new Uint8Array([2]) };
    const used = usedAssets(project, assets);
    expect(Object.keys(used)).toEqual([assetId]);
    const loaded = loadEdc(saveEdc(project, { savedAt, assets: used }));
    expect(loaded.project).toEqual(project);
    expect(loaded.assets).toEqual(used);
  });

  it('smlouva s přílohou projde souborem', () => {
    const assetId = 'contracts/00000000-0000-4000-8000-000000000001.pdf';
    const project = execute(
      newProject().empty,
      saveContract({
        name: 'Okna',
        supplier: 'A',
        contact: '',
        number: '',
        signedOn: '2026-12-01',
        dueOn: '',
        doneOn: '',
        stageId: null,
        tenderId: null,
        cents: 100,
        vat: 'incl',
        vatPct: null,
        warranty: '',
        warrantyMonths: null,
        handover: '',
        note: '',
        attachment: { assetId, name: 'smlouva.pdf' },
      }),
      { ids: createSeededIdGenerator(8), actor: 'user' },
    ).state;
    const used = usedAssets(project, { [assetId]: new Uint8Array([1]) });
    expect(Object.keys(used)).toEqual([assetId]);
    const loaded = loadEdc(saveEdc(project, { savedAt, assets: used }));
    expect(loaded.project).toEqual(project);
    expect(loaded.assets).toEqual(used);
  });

  it('starší smlouvě a vadě doplní prázdnou záruku a reklamaci, zadané hodnoty nechá', () => {
    const next = migrateProject({
      schemaVersion: 59,
      contracts: [{ name: 'Okna', doneOn: '2026-01-01' }],
      defects: [{ name: 'Rýha' }],
    });
    expect(next).toMatchObject({
      contracts: [{ name: 'Okna', doneOn: '2026-01-01', warrantyMonths: null, handover: '' }],
      defects: [{ name: 'Rýha', claimedOn: '' }],
    });
    expect(migrateProject({ schemaVersion: 59 })).not.toHaveProperty('contracts');
  });

  it('stejný projekt dá stejné bajty (determinismus)', () => {
    const { withFloor } = newProject();
    expect(saveEdc(withFloor, { savedAt })).toEqual(saveEdc(withFloor, { savedAt }));
  });

  it('výchozí čas uložení je aktuální ISO čas', () => {
    const loaded = loadEdc(saveEdc(newProject().empty));
    expect(Date.parse(loaded.manifest.savedAt)).not.toBeNaN();
  });

  it('odmítne podklad s cestou mimo assets/', () => {
    expectCode(
      () => saveEdc(newProject().empty, { assets: { '../x': new Uint8Array() } }),
      'invalid-project',
    );
  });

  it('migruje projekt verze 0 na aktuální verzi', () => {
    const v0 = JSON.parse(readFileSync(fixturePath('v0-minimal.project.json'), 'utf8'));
    const loaded = loadEdc(
      zip({ 'manifest.json': { ...manifest, schemaVersion: 0 }, 'project.json': v0 }),
    );
    expect(loaded.migratedFrom).toBe(0);
    expect(loaded.project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(loaded.project.name).toBe('Prototyp v0');
    expect(loaded.project.floorOrder).toEqual(v0.floors.map((f: { id: string }) => f.id));
    const [first, second] = loaded.project.floorOrder.map((id) => loaded.project.floors[id]);
    expect(first).toMatchObject({
      name: '1.NP',
      clearHeightMm: 2750,
      origin: 'manual',
      locked: false,
    });
    expect(second).toMatchObject({ name: 'Podkroví', elevationMm: 0, clearHeightMm: 2600 });
    // migrovaný projekt jde uložit v nové verzi a znovu otevřít bez migrace
    expect(loadEdc(saveEdc(loaded.project, { savedAt })).migratedFrom).toBeNull();
  });

  it('migrace v0 snese chybějící pole', () => {
    const out = migrateProject({ version: 0, id: 'x' });
    expect(out).toMatchObject({ name: '', floors: {}, floorOrder: [] });
  });

  it('novější verze schématu → unsupported-version', () => {
    const { empty } = newProject();
    expectCode(
      () =>
        loadEdc(
          zip({
            'manifest.json': manifest,
            'project.json': { ...empty, schemaVersion: SCHEMA_VERSION + 1 },
          }),
        ),
      'unsupported-version',
    );
    expectCode(
      () => migrateProject({ schemaVersion: 0 }, SCHEMA_VERSION + 1),
      'unsupported-version',
    );
  });

  it.each([
    ['not-zip', () => new Uint8Array([1, 2, 3])],
    ['missing-manifest', () => zip({ 'project.json': {} })],
    ['invalid-json', () => zip({ 'manifest.json': '{nope' })],
    ['invalid-manifest', () => zip({ 'manifest.json': { format: 'jiny' } })],
    ['missing-project', () => zip({ 'manifest.json': manifest })],
    ['invalid-project', () => zip({ 'manifest.json': manifest, 'project.json': [1] })],
    [
      'invalid-project',
      () => zip({ 'manifest.json': manifest, 'project.json': { schemaVersion: 'x' } }),
    ],
    [
      'invalid-project',
      () =>
        zip({
          'manifest.json': manifest,
          'project.json': { schemaVersion: SCHEMA_VERSION, name: 1 },
        }),
    ],
  ])('poškozený soubor → %s', (code, make) => {
    expectCode(() => loadEdc(make()), code);
  });

  it('nesoulad klíčů a pořadí podlaží je chyba schématu', () => {
    const { withFloor } = newProject();
    const id = withFloor.floorOrder[0]!;
    const bad = { ...withFloor, floors: { WRONG: withFloor.floors[id] }, floorOrder: [] };
    expectCode(
      () => loadEdc(zip({ 'manifest.json': manifest, 'project.json': bad })),
      'invalid-project',
    );
  });

  it('schemaVersionOf čte i starý klíč version', () => {
    expect(schemaVersionOf({ version: 0 })).toBe(0);
    expect(schemaVersionOf({ schemaVersion: 3 })).toBe(3);
  });

  it('stableStringify řadí klíče rekurzivně', () => {
    expect(stableStringify({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      '{\n  "a": [\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "b": 1\n}\n',
    );
  });
});

it('uloží ochrannou zónu a načte starší projekt bez zón', () => {
  const { withFloor } = newProject();
  const id = createSeededIdGenerator(845).next();
  const zone = {
    id,
    origin: 'manual' as const,
    locked: false,
    name: 'Sprcha',
    floorId: withFloor.floorOrder[0]!,
    x: -200,
    y: 40,
    widthMm: 400,
    heightMm: 700,
  };
  const polygon = {
    ...zone,
    shape: 'polygon' as const,
    vertices: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ],
    fromMm: 200,
    toMm: 1200,
    targets: ['socket' as const, 'bus' as const],
  };
  expect(
    loadEdc(saveEdc({ ...withFloor, protectionZones: { [id]: polygon } })).project.protectionZones[
      id
    ],
  ).toEqual(polygon);
  expect(
    migrateProject({ ...withFloor, schemaVersion: 17, protectionZones: { [id]: zone } }),
  ).toMatchObject({ schemaVersion: SCHEMA_VERSION, protectionZones: { [id]: zone } });
  const { protectionZones, ...old } = withFloor;
  expect(migrateProject({ ...old, schemaVersion: 16 })).toMatchObject({ protectionZones });
  expect(
    loadEdc(saveEdc({ ...withFloor, protectionZones: { [id]: zone } })).project.protectionZones[id],
  ).toEqual(zone);
});

it('zachová vybavení i jeho rozměry při uložení a načtení', () => {
  const { withFloor } = newProject();
  const id = createSeededIdGenerator(845).next();
  const item = {
    id,
    origin: 'manual' as const,
    locked: false,
    kind: 'bath' as const,
    x: 100,
    y: 100,
    widthMm: 1700,
    heightMm: 750,
    floorId: withFloor.floorOrder[0]!,
  };
  const zoneId = createSeededIdGenerator(846).next();
  const zone = {
    id: zoneId,
    origin: 'manual' as const,
    locked: false,
    floorId: item.floorId,
    name: 'Vana',
    shape: 'rect' as const,
    x: 0,
    y: 0,
    widthMm: 1900,
    heightMm: 950,
    link: { equipmentId: id, gapMm: 100 },
  };
  const model = { ...withFloor, equipment: { [id]: item }, protectionZones: { [zoneId]: zone } };
  const loaded = loadEdc(saveEdc(model)).project;
  expect(loaded.equipment[id]).toEqual(item);
  expect(loaded.protectionZones[zoneId]).toEqual(zone);
  expect(() => loadEdc(saveEdc({ ...model, equipment: {} }))).toThrow();
});

it('migrace v20 → v21: kabely dostanou port 0, trasy pro obojí, prázdné racky (v2 S2)', () => {
  const out = migrateProject({
    schemaVersion: 20,
    cables: { c1: { id: 'c1', deviceId: 'd1', kind: 'power' } },
    routes: { r1: { id: 'r1', label: 'T1' } },
  });
  expect(out['schemaVersion']).toBe(SCHEMA_VERSION);
  expect(out['cables']).toEqual({ c1: { id: 'c1', deviceId: 'd1', kind: 'power', port: 0 } });
  expect(out['routes']).toEqual({
    r1: { id: 'r1', label: 'T1', discipline: 'all', lvSeparation: null },
  });
  expect(out).toMatchObject({
    racks: {},
    rackDevices: {},
    portLinks: {},
    lowVoltage: { rackAssignment: 'perFloor', dataCableType: null, coaxCableType: null },
  });
});

it('migrace v30 → v31: schéma adres dostane barvy na volné hlavní skupině', () => {
  const scheme = {
    central: { main: 0, name: 'Centrální' },
    areas: { light: { main: 5, name: 'Světla' } },
    roles: {},
  };
  const out = migrateProject({
    schemaVersion: 30,
    knxScheme: scheme,
    groupAddresses: { g1: { address: '1/0/1' } },
  });
  expect(out['knxScheme']).toMatchObject({
    areas: { light: { main: 5 }, colour: { main: 2 } },
    roles: { 'colour.rgbw': { middle: 2, dpt: '251.600' } },
  });
  expect(migrateProject({ schemaVersion: 30 })).not.toHaveProperty('knxScheme');
});

it('přenese částečné rozdělení faktury i po odstranění položky z výkresu', () => {
  const { empty } = newProject();
  const invoices = [
    {
      id: empty.id,
      supplier: 'Test',
      number: '1',
      date: '2026-01-01',
      amount: 10000,
      paid: 0,
      allocations: [{ key: 'device:test', name: 'Zásuvka', cents: 5000 }],
    },
  ];
  expect(loadEdc(saveEdc({ ...empty, invoices }, { savedAt })).project.invoices).toEqual(invoices);
});

it('migrace v21 → v22: vazby bez svorek zůstanou, svorky spínačů se uloží a načtou', () => {
  const old = { schemaVersion: 21, controlLinks: { l1: { id: 'l1' } } };
  expect(migrateProject(old)).toEqual({
    ...old,
    schemaVersion: SCHEMA_VERSION,
    offers: {},
    rackLinks: {},
    vlans: {},
    netAddresses: {},
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
    knxFunctions: {},
    photometries: {},
    passages: {},
    units: {},
  });
});

it('migrace v22 → v23: dosavadní druhy kanálů aktoru zůstanou', () => {
  const old = { schemaVersion: 22, panelDevices: { a: { id: 'a', channelType: 'blind' } } };
  expect(migrateProject(old)).toEqual({
    ...old,
    schemaVersion: SCHEMA_VERSION,
    offers: {},
    rackLinks: {},
    vlans: {},
    netAddresses: {},
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
    knxFunctions: {},
    photometries: {},
    passages: {},
    units: {},
  });
});

it('migrace v23 → v24: dosavadní přístroje rozvaděče zůstanou', () => {
  const old = { schemaVersion: 23, panelDevices: { a: { id: 'a', kind: 'knxIp' } } };
  expect(migrateProject(old)).toEqual({
    ...old,
    schemaVersion: SCHEMA_VERSION,
    offers: {},
    rackLinks: {},
    vlans: {},
    netAddresses: {},
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
    knxFunctions: {},
    photometries: {},
    passages: {},
    units: {},
  });
});

it('migrace v24 → v25: skupiny kanálů žaluziového aktoru se rozepíšou na kanály', () => {
  const ak = { id: 'a', channelType: 'blind', channels: 8, supplyId: 'f1', mainsPowered: true };
  const old = {
    schemaVersion: 24,
    panelDevices: {
      a: {
        ...ak,
        channelSupplies: [
          { fromChannel: 3, supplyId: 'f2' },
          { fromChannel: 7, supplyId: null },
        ],
      },
      b: { ...ak, id: 'b', channelSupplies: [{ fromChannel: 5, supplyId: null }] },
      c: { id: 'c', channelType: 'switch' },
    },
  };
  const plain: Record<string, unknown> = { ...ak };
  delete plain['mainsPowered'];
  expect(migrateProject(old)).toEqual({
    schemaVersion: SCHEMA_VERSION,
    offers: {},
    rackLinks: {},
    vlans: {},
    netAddresses: {},
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
    knxFunctions: {},
    photometries: {},
    passages: {},
    units: {},
    panelDevices: {
      a: { ...plain, channelSupplies: [null, null, 'f2', 'f2', 'f2', 'f2'] },
      b: { ...plain, id: 'b' },
      c: { id: 'c', channelType: 'switch' },
    },
  });
});

it('nastavení návrhu tras uložené i s rovinou vedení se načte bez ní', () => {
  const { withFloor } = newProject();
  const old = { ...withFloor, autoRoute: { ...DEFAULT_AUTO_ROUTE, laying: 'ceilingConduit' } };
  expect(loadEdc(saveEdc(old, { savedAt })).project.autoRoute).toEqual(DEFAULT_AUTO_ROUTE);
});

it('nastavení návrhu tras, rezerva v % a obvody úseku přežijí uložení; starý projekt je nemá', () => {
  const { withFloor } = newProject();
  expect(loadEdc(saveEdc(withFloor, { savedAt })).project.autoRoute).toBeUndefined();
  const ids = createSeededIdGenerator(8);
  const [routeId, a, b, edge] = [ids.next(), ids.next(), ids.next(), ids.next()];
  const base = { origin: 'auto' as const, locked: false };
  const node = { ...base, floorId: withFloor.floorOrder[0]!, y: 0, zMm: 0 };
  const p = {
    ...withFloor,
    autoRoute: DEFAULT_AUTO_ROUTE,
    cableReserves: { ...withFloor.cableReserves, pct: 10 },
    routes: {
      [routeId]: {
        id: routeId,
        ...base,
        label: 'T1',
        discipline: 'electrical' as const,
        lvSeparation: null,
      },
    },
    routeNodes: { [a]: { id: a, ...node, x: 0 }, [b]: { id: b, ...node, x: 1000 } },
    routeEdges: {
      [edge]: {
        id: edge,
        ...base,
        routeId,
        a,
        b,
        laying: 'floorConduit' as const,
        wallId: null,
        maxCables: null,
        circuits: ['x#1'],
      },
    },
  };
  expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
});

it('podklady dimenzování přežijí uložení, starý projekt je nemá a neplatné neprojdou', () => {
  const { withFloor } = newProject();
  expect(loadEdc(saveEdc(withFloor, { savedAt })).project.cableSizing).toBeUndefined();
  const cableSizing: CableSizingSettings = {
    ...DEFAULT_CABLE_SIZING,
    powerFactor: 0.9,
    methods: { wallChase: 'X' },
    ampacity: [
      {
        method: 'X',
        material: 'Cu',
        insulation: 'PVC',
        loadedCores: 2,
        sectionMm2: 2.5,
        izA: 20,
      },
    ],
    grouping: [{ circuits: 2, factor: 0.5 }],
    source: 'test',
  };
  const p = { ...withFloor, cableSizing };
  expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  // jen změněné klíče
  const part = { ...withFloor, cableSizing: { powerFactor: 0.9 } };
  expect(loadEdc(saveEdc(part, { savedAt })).project).toEqual(part);
  expect(() => parseProject({ ...p, cableSizing: { ...cableSizing, powerFactor: 2 } })).toThrow();
});

it('údaje o síti pro kontrolu ochran přežijí uložení a neplatné neprojdou', () => {
  const { withFloor } = newProject();
  const protection = {
    loopOhm: { value: 0.4, basis: 'measured' as const, source: 'Revize' },
    shortCircuitKa: null,
  };
  const p = { ...withFloor, protection };
  expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  expect(() =>
    parseProject({ ...p, protection: { ...protection, loopOhm: { value: 0 } } }),
  ).toThrow();
});

it('soudobost a příkony obvodů přežijí uložení a neplatné neprojdou', () => {
  const { withFloor } = newProject();
  const loads = { demand: { socket: 0.5 }, reservePct: 10, source: 'test' };
  const p = { ...withFloor, loads };
  expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  expect(() => parseProject({ ...p, loads: { ...loads, demand: { socket: 1.2 } } })).toThrow();
  expect(deviceSchema.shape.socketLoad.parse('media')).toBe('media');
  expect(() => deviceSchema.shape.socketLoad.parse('nesmysl')).toThrow();
});

it('zachová strategii tras, její váhy i samostatnou nákupní rezervu a načte starší rezervy', () => {
  const { withFloor } = newProject();
  const project = {
    ...withFloor,
    autoRoute: { ...DEFAULT_AUTO_ROUTE, mode: 'maintenance' as const },
    routingWeights: { 'auto.maintenance.bend': 1700 },
    cableReserves: { boxMm: 300, panelMm: 1500, ethernetMm: 500, ceilingMm: 500, purchasePct: 12 },
  };
  const saved = loadEdc(saveEdc(project)).project;
  expect(saved.autoRoute).toEqual(project.autoRoute);
  expect(saved.routingWeights).toEqual(project.routingWeights);
  expect(saved.cableReserves).toEqual(project.cableReserves);
  expect(loadEdc(saveEdc(withFloor)).project.cableReserves).toEqual(withFloor.cableReserves);
});

it('adresář kontaktů přežije uložení a neplatný neprojde', () => {
  const { withFloor } = newProject();
  const contact = { ...emptyContact(), id: withFloor.floorOrder[0]!, name: 'Tesař Novák' };
  const p = { ...withFloor, contacts: [contact] };
  expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  expect(() => parseProject({ ...p, contacts: [{ ...contact, name: '' }] })).toThrow();
  expect(() => parseProject({ ...p, contacts: [contact, contact] })).toThrow();
});
