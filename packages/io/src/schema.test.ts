import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type Id,
  type Project,
  KNX_BUS_KINDS,
  SCHEMA_VERSION,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadEdc, saveEdc } from './edc';
import { migrateProject } from './migrations';
import { importProfileSchema, projectSchema } from './schema';

const savedAt = '2026-12-08T10:00:00.000Z';

function planProject(): Project {
  const ids = createSeededIdGenerator(3);
  let p = createProject({ name: 'Půdorys' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
  const floorId = p.floorOrder[0]!;
  const n = (x: number, y: number) => ({
    id: ids.next(),
    origin: 'manual' as const,
    locked: false,
    floorId,
    x,
    y,
  });
  const a = n(0, 0);
  const b = n(5000, 0);
  const wallId = ids.next();
  const openingId = ids.next();
  const roomId = ids.next();
  return {
    ...p,
    wallNodes: { [a.id]: a, [b.id]: b },
    walls: {
      [wallId]: {
        id: wallId,
        origin: 'manual',
        locked: false,
        floorId,
        startNode: a.id,
        endNode: b.id,
        thicknessMm: 440,
        heightMm: 2750,
        type: 'exterior',
        confidence: 0.9,
        reason: 'test',
        review: 'pending',
        layers: [
          { material: 'zdivo', thicknessMm: 300 },
          { material: 'zateplení', thicknessMm: 140 },
        ],
      },
    },
    openings: {
      [openingId]: {
        id: openingId,
        origin: 'auto',
        locked: false,
        wallId,
        kind: 'door',
        offsetMm: 1000,
        widthMm: 900,
        heightMm: 2020,
        sillMm: 0,
        swing: { hinge: 'start', side: 'left' },
        panels: null,
        code: 'd.02',
        blindCode: null,
        confidence: null,
        reason: null,
        review: null,
      },
    },
    rooms: {
      [roomId]: {
        id: roomId,
        origin: 'auto',
        locked: false,
        floorId,
        boundary: { kind: 'auto', seed: { x: 100, y: 100 } },
        number: '101',
        name: 'Zádveří',
        type: 'hall',
        clearHeightMm: 2750,
        areaTableM2: 12.6,
        confidence: 0.9,
        reason: 'číslo 101 v půdorysu',
        review: 'accepted',
      },
    },
    floors: {
      ...p.floors,
      [floorId]: {
        ...p.floors[floorId]!,
        underlay: {
          assetId: 'plan.png',
          kind: 'image',
          page: 1,
          crop: null,
          mmPerUnit: 12.5,
          rotationDeg: 0,
          offsetMm: { x: 0, y: 0 },
          opacity: 0.5,
          locked: true,
          visible: true,
        },
      },
    },
  };
}

describe('schéma v2 (půdorys)', () => {
  it('projekt se stěnou, otvorem, místností a podkladem projde round-tripem', () => {
    const p = planProject();
    expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  });

  it.each([
    [
      'stěna na neexistující uzel',
      (p: Project) => {
        const w = Object.values(p.walls)[0]!;
        return { ...p, walls: { [w.id]: { ...w, endNode: 'X' as Id } } };
      },
    ],
    [
      'stěna se stejnými uzly',
      (p: Project) => {
        const w = Object.values(p.walls)[0]!;
        return { ...p, walls: { [w.id]: { ...w, endNode: w.startNode } } };
      },
    ],
    ['otvor bez stěny', (p: Project) => ({ ...p, walls: {} })],
    [
      'místnost na neexistujícím podlaží',
      (p: Project) => {
        const r = Object.values(p.rooms)[0]!;
        return { ...p, rooms: { [r.id]: { ...r, floorId: '01KBM8Z0090000000000000000' as Id } } };
      },
    ],
    [
      'klíč neodpovídá ID',
      (p: Project) => {
        const r = Object.values(p.rooms)[0]!;
        return { ...p, rooms: { '01KBM8Z0090000000000000000': r } };
      },
    ],
    ['uzel na neexistujícím podlaží', (p: Project) => ({ ...p, floors: {}, floorOrder: [] })],
  ])('odmítne: %s', (_name, broken) => {
    expect(projectSchema.safeParse(broken(planProject())).success).toBe(false);
  });

  it('skladby pro prostup tepla projdou uložením a verze 54 se převede', () => {
    const floorId = planProject().floorOrder[0]!;
    const heat = {
      materials: { izolace: { lambda: 0.04, source: 'technický list' } },
      assemblies: {
        'wall:exterior:300': {
          layers: [
            { material: 'mezera', thicknessMm: 40, r: 0.18 },
            { material: 'izolace', thicknessMm: 160, bridge: { material: 'dřevo', pct: null } },
          ],
        },
        [`floor:${floorId}`]: { layers: [], outer: 'ground' as const, otherC: 5 },
      },
    };
    const p = { ...planProject(), heat };
    expect(loadEdc(saveEdc(p, { savedAt })).project.heat).toEqual(heat);
    expect(migrateProject({ ...planProject(), schemaVersion: 54 })['schemaVersion']).toBe(
      SCHEMA_VERSION,
    );
    expect(
      projectSchema.safeParse({
        ...p,
        heat: { materials: { izolace: { lambda: 0, source: '' } } },
      }).success,
    ).toBe(false);
  });

  it('migruje projekt verze 1 na verzi 2', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v1-one-floor.project.json', import.meta.url),
    );
    const v1 = JSON.parse(readFileSync(path, 'utf8'));
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 1,
      appVersion: 't',
      savedAt,
    };
    const bytes = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'project.json': strToU8(JSON.stringify(v1)),
    });
    const loaded = loadEdc(bytes);
    expect(loaded.migratedFrom).toBe(1);
    expect(loaded.project.schemaVersion).toBe(SCHEMA_VERSION);
    const floor = Object.values(loaded.project.floors)[0]!;
    expect(floor.underlay).toBeNull();
    expect(floor.placement).toEqual({ offsetMm: { x: 0, y: 0 }, rotationDeg: 0 });
    expect(loaded.project.walls).toEqual({});
  });

  it('migruje projekt verze 2 na verzi 3: HST dostane výchozí dělení, dveře žádné', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v2-hst-door.project.json', import.meta.url),
    );
    const v2 = JSON.parse(readFileSync(path, 'utf8'));
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 2,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v2)),
      }),
    );
    expect(loaded.migratedFrom).toBe(2);
    const [hst, door] = Object.values(loaded.project.openings);
    expect(hst).toMatchObject({
      kind: 'liftSlide',
      swing: { hinge: 'start', side: 'left' },
      panels: [
        { share: 0.5, slide: 'end' },
        { share: 0.5, slide: null },
      ],
    });
    expect(door).toMatchObject({ kind: 'door', panels: null });
  });

  it('migruje projekt verze 3 na verzi 4: prázdný seznam importních profilů', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v3-hst-door.project.json', import.meta.url),
    );
    const v3 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v3.schemaVersion).toBe(3);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 3,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v3)),
      }),
    );
    expect(loaded.migratedFrom).toBe(3);
    expect(loaded.project.importProfiles).toEqual([]);
    expect(Object.keys(loaded.project.openings)).toHaveLength(2);
  });

  it('migruje projekt verze 4 na verzi 5: stav kontroly a původ místností', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v4-room.project.json', import.meta.url),
    );
    const v4 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v4.schemaVersion).toBe(4);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 4,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v4)),
      }),
    );
    expect(loaded.migratedFrom).toBe(4);
    for (const e of [
      ...Object.values(loaded.project.walls),
      ...Object.values(loaded.project.openings),
    ]) {
      expect(e.review).toBeNull();
    }
    const [room] = Object.values(loaded.project.rooms);
    expect(room).toMatchObject({
      number: '101',
      name: 'Zádveří',
      confidence: null,
      reason: null,
      review: null,
    });
  });

  it('importní profil v projektu projde round-tripem; neznámá třída stylu neprojde', () => {
    const profile = {
      id: 'default-allplan-projekce-a',
      name: 'Allplan – projekce A',
      generator: 'ALLPLAN',
      styleRules: [{ key: '1.42|#000000|-|-|', class: 'wall' as const }],
      wallThicknessesMm: [125, 440],
    };
    expect(importProfileSchema.parse(profile)).toEqual(profile);
    const withHeaders = {
      ...profile,
      roomTableHeaders: { number: ['ROOM'], name: ['NAME'], height: [], area: ['AREA'] },
    };
    expect(importProfileSchema.parse(withHeaders)).toEqual(withHeaders);
    expect(
      importProfileSchema.safeParse({ ...profile, styleRules: [{ key: 'x', class: 'door' }] })
        .success,
    ).toBe(false);
  });
});

describe('prvky a rámečky (schéma 6, M2)', () => {
  function withDevices(): Project {
    const p = planProject();
    const floorId = p.floorOrder[0]!;
    const wallId = Object.keys(p.walls)[0] as Id;
    const openingId = Object.keys(p.openings)[0] as Id;
    const [d1, d2, d3, d4, a1] = [
      '01KBM8Z00A0000000000000001',
      '01KBM8Z00A0000000000000002',
      '01KBM8Z00A0000000000000003',
      '01KBM8Z00A0000000000000004',
      '01KBM8Z00B0000000000000001',
    ] as Id[];
    const dev = (id: Id, placement: Project['devices'][Id]['placement']) => ({
      id,
      origin: 'manual' as const,
      locked: false,
      confidence: null,
      reason: null,
      review: null,
      floorId,
      catalogCode: 'GEN-ZAS-1',
      placement,
      mounting: 'wall' as const,
      heightMm: 300,
      label: '',
      installMode: null,
    });
    return {
      ...p,
      devices: {
        [d1!]: dev(d1!, { kind: 'wall', wallId, offsetMm: 1200, side: 'left' }),
        [d2!]: dev(d2!, { kind: 'opening', openingId, alongMm: 300, side: 'right' }),
        [d3!]: dev(d3!, { kind: 'assembly', assemblyId: a1! }),
        [d4!]: dev(d4!, { kind: 'assembly', assemblyId: a1! }),
      },
      assemblies: {
        [a1!]: {
          id: a1!,
          origin: 'manual',
          locked: false,
          floorId,
          placement: { kind: 'free', x: 100, y: 200, rotationDeg: 90 },
          orientation: 'horizontal',
          members: [d3!, d4!],
          heightMm: 1200,
          pitchMm: 71,
          boxType: 'KU 68-190',
        },
      },
      catalogItems: [{ code: 'X-1', category: 'socket', name: 'Vlastní' }],
    };
  }

  it('projekt s prvky, rámečkem a vlastní položkou projde round-tripem', () => {
    const p = withDevices();
    expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  });

  it.each([
    ['prvek bez stěny', (p: Project) => ({ ...p, openings: {}, walls: {} })],
    [
      'člen rámečku, který rámeček neobsahuje',
      (p: Project) => {
        const a = Object.values(p.assemblies)[0]!;
        return { ...p, assemblies: { [a.id]: { ...a, members: [a.members[0]!] } } };
      },
    ],
    [
      'rámeček s prvkem, který na něj neodkazuje',
      (p: Project) => {
        const d = Object.values(p.devices)[0]!;
        const a = Object.values(p.assemblies)[0]!;
        return { ...p, assemblies: { [a.id]: { ...a, members: [...a.members, d.id] } } };
      },
    ],
    [
      'kód položky prázdný',
      (p: Project) => {
        const d = Object.values(p.devices)[0]!;
        return { ...p, devices: { ...p.devices, [d.id]: { ...d, catalogCode: '' } } };
      },
    ],
  ])('odmítne: %s', (_name, broken) => {
    expect(projectSchema.safeParse(broken(withDevices())).success).toBe(false);
  });

  /** Projekt s rozvaděčem na prvku d1, jističem pod chráničem, aktorem a připojením d2 (M3). */
  function withLinks(): Project {
    const p = withDevices();
    const [d1, d2, d3] = Object.keys(p.devices) as Id[];
    const [pn, fi, fa, ak, c1, l1] = [
      '01KBM8Z00C0000000000000001',
      '01KBM8Z00D0000000000000001',
      '01KBM8Z00D0000000000000002',
      '01KBM8Z00D0000000000000003',
      '01KBM8Z00E0000000000000001',
      '01KBM8Z00F0000000000000001',
    ] as Id[];
    const base = { origin: 'manual' as const, locked: false };
    const pd = {
      ...base,
      panelId: pn!,
      characteristic: null,
      ratedCurrentA: null,
      poles: null,
      residualMa: null,
      rcdType: null,
      rcdId: null,
      channelType: null,
      channels: null,
      supplyId: null,
      busCurrentMa: null,
      phases: null,
      modules: null,
      slot: null,
      description: null,
      breakingKa: null,
      feederCable: null,
      note: null,
      confidence: null,
      reason: null,
      review: null,
    };
    return {
      ...p,
      panels: {
        [pn!]: {
          ...base,
          id: pn!,
          deviceId: d1!,
          label: 'RP',
          fedFrom: null,
          feedDeviceId: null,
          floorIds: null,
          enclosure: {
            rows: null,
            modulesPerRow: null,
            mounting: null,
            reservePct: null,
            manufacturer: null,
            type: null,
            dimensionsMm: null,
            ip: null,
            maxCurrentA: null,
            modulesExtra: null,
            reserveNotes: [],
          },
        },
      },
      panelDevices: {
        [fi!]: { ...pd, id: fi!, label: 'FI01', kind: 'rcd', residualMa: 30, rcdType: 'A' },
        [fa!]: {
          ...pd,
          id: fa!,
          label: 'FA01',
          kind: 'breaker',
          characteristic: 'B',
          ratedCurrentA: 16,
          rcdId: fi!,
        },
        [ak!]: {
          ...pd,
          id: ak!,
          label: 'AK1',
          kind: 'knxActuator',
          channelType: 'switch',
          channels: 4,
          supplyId: fa!,
        },
      },
      connections: {
        [c1!]: {
          ...base,
          id: c1!,
          deviceId: d2!,
          to: { kind: 'panelDevice', panelDeviceId: fa!, channel: 1 },
        },
      },
      controlLinks: {
        [l1!]: {
          ...base,
          id: l1!,
          controllerId: d3!,
          target: { kind: 'channel', panelDeviceId: ak!, channel: 4 },
          function: 'switch',
        },
      },
    };
  }

  it('projekt s rozvaděčem, přístroji, připojením a vazbou projde round-tripem', () => {
    const p = withLinks();
    expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  });

  it('kontakt na dalším vstupu binárního vstupu se uloží a načte, nad počet vstupů ne', () => {
    const p = withLinks();
    const fa = Object.values(p.panelDevices).find((d) => d.kind === 'breaker')!;
    const c = Object.values(p.connections)[0]!;
    const onInput = (channel: number): Project => ({
      ...p,
      controlLinks: {},
      panelDevices: {
        ...p.panelDevices,
        [fa.id]: { ...fa, kind: 'knxBinaryInput', channels: 4 },
      },
      connections: {
        [c.id]: { ...c, to: { kind: 'panelDevice', panelDeviceId: fa.id, channel } },
      },
    });
    expect(loadEdc(saveEdc(onInput(4), { savedAt })).project).toEqual(onInput(4));
    expect(() => loadEdc(saveEdc(onInput(5), { savedAt }))).toThrow();
  });

  it.each([
    [
      'rozvaděč bez prvku',
      (p: Project) => {
        const x = Object.values(p.panels)[0]!;
        return { ...p, panels: { [x.id]: { ...x, deviceId: '01KBM8Z00Z0000000000000009' as Id } } };
      },
    ],
    ['přístroj bez rozvaděče', (p: Project) => ({ ...p, panels: {} })],
    [
      'připojení na chránič',
      (p: Project) => {
        const c = Object.values(p.connections)[0]!;
        const fi = Object.values(p.panelDevices).find((d) => d.kind === 'rcd')!;
        return {
          ...p,
          connections: {
            [c.id]: {
              ...c,
              to: { kind: 'panelDevice' as const, panelDeviceId: fi.id, channel: 1 },
            },
          },
        };
      },
    ],
    [
      'vazba na neexistující kanál',
      (p: Project) => {
        const l = Object.values(p.controlLinks)[0]!;
        return { ...p, controlLinks: { [l.id]: { ...l, target: { ...l.target, channel: 5 } } } };
      },
    ],
    [
      'dvě připojení jednoho prvku',
      (p: Project) => {
        const c = Object.values(p.connections)[0]!;
        const id = '01KBM8Z00E0000000000000002' as Id;
        return { ...p, connections: { ...p.connections, [id]: { ...c, id } } };
      },
    ],
  ])('odmítne: %s', (_name, broken) => {
    expect(projectSchema.safeParse(withLinks()).success).toBe(true);
    expect(projectSchema.safeParse(broken(withLinks())).success).toBe(false);
  });

  it('migruje projekt verze 5 na verzi 6: prázdné prvky a výchozí montážní hodnoty', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v5-room.project.json', import.meta.url),
    );
    const v5 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v5.schemaVersion).toBe(5);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 5,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v5)),
      }),
    );
    expect(loaded.migratedFrom).toBe(5);
    expect(loaded.project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(loaded.project.devices).toEqual({});
    expect(loaded.project.assemblies).toEqual({});
    expect(loaded.project.catalogItems).toEqual([]);
    expect(loaded.project.placementDefaults).toEqual({
      heightsMm: { socket: 300, switch: 1200 },
      boxType: 'KU 68-190',
      drywallBoxType: 'KUL 68-45/LD',
    });
  });

  it('migruje projekt verze 6 na verzi 7: prázdné rozvaděče, přístroje a připojení', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v6-device.project.json', import.meta.url),
    );
    const v6 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v6.schemaVersion).toBe(6);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 6,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v6)),
      }),
    );
    expect(loaded.migratedFrom).toBe(6);
    expect(loaded.project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.keys(loaded.project.devices)).toHaveLength(1);
    expect(loaded.project.panels).toEqual({});
    expect(loaded.project.panelDevices).toEqual({});
    expect(loaded.project.connections).toEqual({});
    expect(loaded.project.controlLinks).toEqual({});
  });

  /** Projekt M3b: obvod s fází, KNX linie s aktorem a tlačítkem, skupinová adresa. */
  function withBus(): Project {
    const p = withLinks();
    const ak = Object.values(p.panelDevices).find((d) => d.kind === 'knxActuator')!;
    const fa = Object.values(p.panelDevices).find((d) => d.kind === 'breaker')!;
    const pn = Object.keys(p.panels)[0] as Id;
    const d3 = Object.keys(p.devices)[2] as Id;
    const [ci, bl, m1, m2, ga] = [
      '01KBM8Z00G0000000000000001',
      '01KBM8Z00H0000000000000001',
      '01KBM8Z00J0000000000000001',
      '01KBM8Z00J0000000000000002',
      '01KBM8Z00K0000000000000001',
    ] as Id[];
    const base = { origin: 'auto' as const, locked: false };
    return {
      ...p,
      installMode: 'hybrid',
      rulesOverrides: { 'CIRCUIT.MAX_OUTLETS_SOCKET': { maxOutlets: 10 } },
      groupAddressScheme: 'floorFunction',
      circuits: { [ci!]: { ...base, id: ci!, panelDeviceId: fa.id, channel: 1, phase: 'L2' } },
      busLines: {
        [bl!]: { ...base, id: bl!, area: 1, line: 1, supplyMa: 640, panelId: pn, order: null },
      },
      busMembers: {
        [m1!]: {
          ...base,
          id: m1!,
          lineId: bl!,
          member: { kind: 'panelDevice', panelDeviceId: ak.id },
          index: 1,
        },
        [m2!]: {
          ...base,
          id: m2!,
          lineId: bl!,
          member: { kind: 'device', deviceId: d3 },
          index: 2,
        },
      },
      groupAddresses: {
        [ga!]: {
          ...base,
          id: ga!,
          target: { kind: 'channel', panelDeviceId: ak.id, channel: 4 },
          function: 'switch',
          address: '1/0/1',
          name: 'Obývák – spínání',
        },
      },
    };
  }

  it.each(KNX_BUS_KINDS)('zachová účastníka KNX %s i s fyzickou adresou', (kind) => {
    const p = withBus();
    const id = '01KBM8Z00G0000000000000008' as Id;
    const template = Object.values(p.panelDevices).find((d) => d.kind === 'knxActuator')!;
    const member = Object.values(p.busMembers).find((m) => m.member.kind === 'panelDevice')!;
    const project: Project = {
      ...p,
      panelDevices: {
        ...p.panelDevices,
        [id]: { ...template, id, label: 'KNX2', kind, channelType: null, channels: null },
      },
      busMembers: {
        ...p.busMembers,
        [member.id]: { ...member, member: { kind: 'panelDevice', panelDeviceId: id } },
      },
    };
    expect(loadEdc(saveEdc(project, { savedAt })).project).toEqual(project);
  });

  it('projekt s obvodem, KNX linií a skupinovou adresou projde round-tripem (schéma 8)', () => {
    const p = withBus();
    expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  });

  it.each([
    [
      'obvod na neexistujícím vývodu',
      (p: Project) => {
        const c = Object.values(p.circuits)[0]!;
        return { ...p, circuits: { [c.id]: { ...c, channel: 2 } } };
      },
    ],
    ...(['breaker', 'missing'] as const).map((kind): [string, (p: Project) => Project] => [
      'neplatný účastník KNX – ' + kind,
      (p) => {
        const m = Object.values(p.busMembers).find((v) => v.member.kind === 'panelDevice')!;
        const panelDeviceId =
          kind === 'breaker'
            ? Object.values(p.panelDevices).find((d) => d.kind === 'breaker')!.id
            : ('01KBM8Z00G0000000000000009' as Id);
        return {
          ...p,
          busMembers: {
            ...p.busMembers,
            [m.id]: { ...m, member: { kind: 'panelDevice', panelDeviceId } },
          },
        };
      },
    ]),
    ['účastník v neexistující linii', (p: Project) => ({ ...p, busLines: {} })],
    [
      'dva účastníci se stejnou fyzickou adresou',
      (p: Project) => {
        const [a, b] = Object.values(p.busMembers);
        return { ...p, busMembers: { [a!.id]: a!, [b!.id]: { ...b!, index: a!.index } } };
      },
    ],
    [
      'účastník je přístroj, který není aktor',
      (p: Project) => {
        const fa = Object.values(p.panelDevices).find((d) => d.kind === 'breaker')!;
        const [a, b] = Object.values(p.busMembers);
        return {
          ...p,
          busMembers: {
            [a!.id]: { ...a!, member: { kind: 'panelDevice' as const, panelDeviceId: fa.id } },
            [b!.id]: b!,
          },
        };
      },
    ],
    [
      'skupinová adresa ve špatném tvaru',
      (p: Project) => {
        const g = Object.values(p.groupAddresses)[0]!;
        return { ...p, groupAddresses: { [g.id]: { ...g, address: '1.0.1' } } };
      },
    ],
    [
      'rozvaděč napájí neexistující podlaží',
      (p: Project) => {
        const x = Object.values(p.panels)[0]!;
        return {
          ...p,
          panels: { [x.id]: { ...x, floorIds: ['01KBM8Z00Z0000000000000009' as Id] } },
        };
      },
    ],
  ])('odmítne: %s', (_name, broken) => {
    expect(projectSchema.safeParse(withBus()).success).toBe(true);
    expect(projectSchema.safeParse(broken(withBus())).success).toBe(false);
  });

  it('migruje projekt verze 7 na verzi 8: režim classic, adresa z vazby pryč, prázdné linie', () => {
    const p = withLinks();
    const strip = <T extends object>(rec: Record<string, T>, key: string, extra = {}) =>
      Object.fromEntries(
        Object.entries(rec).map(([k, v]) => {
          const copy = { ...v, ...extra } as Record<string, unknown>;
          delete copy[key];
          return [k, copy];
        }),
      );
    const v7: Record<string, unknown> = {
      ...p,
      schemaVersion: 7,
      devices: strip(p.devices, 'installMode'),
      panels: strip(p.panels, 'floorIds'),
      panelDevices: strip(p.panelDevices, 'busCurrentMa'),
      controlLinks: strip(p.controlLinks, '', { groupAddress: null }),
    };
    for (const k of [
      'installMode',
      'rulesOverrides',
      'groupAddressScheme',
      'circuits',
      'busLines',
      'busMembers',
      'groupAddresses',
    ])
      delete v7[k];
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 7,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v7)),
      }),
    );
    expect(loaded.migratedFrom).toBe(7);
    expect(loaded.project).toEqual({ ...p, schemaVersion: SCHEMA_VERSION });
  });

  it('migruje fixture verze 7 na verzi 8: klasika, prázdné obvody, linie a adresy', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v7-device.project.json', import.meta.url),
    );
    const v7 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v7.schemaVersion).toBe(7);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 7,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v7)),
      }),
    );
    expect(loaded.migratedFrom).toBe(7);
    expect(loaded.project.installMode).toBe('classic');
    expect(loaded.project.circuits).toEqual({});
    expect(loaded.project.busLines).toEqual({});
    expect(loaded.project.groupAddresses).toEqual({});
    expect(Object.values(loaded.project.devices)[0]!.installMode).toBeNull();
  });

  /** Projekt M4: dvě podlaží, trasa po stěně, stoupačka a zamčený kabel. */
  function withRoutes(): Project {
    const p = withBus();
    const f1 = p.floorOrder[0]!;
    const f2 = '01KBM8Z00Q0000000000000001' as Id;
    const [r1, r2] = ['01KBM8Z00R0000000000000001', '01KBM8Z00R0000000000000002'] as Id[];
    const [n1, n2, n3, e1, e2, cb] = [
      '01KBM8Z00M0000000000000001',
      '01KBM8Z00M0000000000000002',
      '01KBM8Z00M0000000000000003',
      '01KBM8Z00N0000000000000001',
      '01KBM8Z00N0000000000000002',
      '01KBM8Z00P0000000000000001',
    ] as Id[];
    const wall = Object.keys(p.walls)[0] as Id;
    const dev = Object.keys(p.devices)[1] as Id;
    const base = { origin: 'manual' as const, locked: false };
    return {
      ...p,
      floors: { ...p.floors, [f2]: { ...p.floors[f1]!, id: f2, name: '2.NP', elevationMm: 3000 } },
      floorOrder: [f1, f2],
      routes: {
        [r1!]: { ...base, id: r1!, label: 'T1', discipline: 'all', lvSeparation: null },
        [r2!]: { ...base, id: r2!, label: 'S1', discipline: 'all', lvSeparation: null },
      },
      routeNodes: {
        [n1!]: { ...base, id: n1!, floorId: f1, x: 0, y: 0, zMm: 2400 },
        [n2!]: { ...base, id: n2!, floorId: f1, x: 3000, y: 0, zMm: 2400 },
        [n3!]: { ...base, id: n3!, floorId: f2, x: 3000, y: 0, zMm: 300 },
      },
      routeEdges: {
        [e1!]: {
          ...base,
          id: e1!,
          routeId: r1!,
          a: n1!,
          b: n2!,
          laying: 'wallChase',
          wallId: wall,
          maxCables: 6,
        },
        [e2!]: {
          ...base,
          id: e2!,
          routeId: r2!,
          a: n2!,
          b: n3!,
          laying: 'riser',
          wallId: null,
          maxCables: null,
        },
      },
      cables: {
        [cb!]: {
          ...base,
          id: cb!,
          locked: true,
          port: 0,
          deviceId: dev,
          kind: 'power',
          cableType: 'CYKY-J 3×1,5',
          viaRoutes: [r1!],
          free: false,
          bends: [],
          frozen: {
            points: [
              { floorId: f1, x: 0, y: 0, zMm: 300 },
              { floorId: f1, x: 3000, y: 0, zMm: 2400 },
            ],
            edgeIds: [e1!],
            lengthMm: 5100,
          },
        },
      },
      cableReserves: { boxMm: 300, panelMm: 1000 },
      routingWeights: { wallCrossingMm: 1500 },
    };
  }

  it('projekt s trasami, stoupačkou a zamčeným kabelem projde round-tripem (schéma 10)', () => {
    const p = withRoutes();
    expect(loadEdc(saveEdc(p, { savedAt })).project).toEqual(p);
  });

  it.each([
    [
      'hrana na neexistující uzel',
      (p: Project) => {
        const e = Object.values(p.routeEdges)[0]!;
        return { ...p, routeEdges: { [e.id]: { ...e, b: '01KBM8Z00Z0000000000000009' as Id } } };
      },
    ],
    [
      'stoupačka v jednom podlaží',
      (p: Project) => {
        const e = Object.values(p.routeEdges)[0]!;
        return { ...p, routeEdges: { [e.id]: { ...e, laying: 'riser' as const } } };
      },
    ],
    [
      'zamčený kabel bez uložené cesty',
      (p: Project) => {
        const c = Object.values(p.cables)[0]!;
        return { ...p, cables: { [c.id]: { ...c, frozen: null } } };
      },
    ],
    [
      'zvolená trasa kabelu neexistuje',
      (p: Project) => {
        const c = Object.values(p.cables)[0]!;
        return {
          ...p,
          cables: { [c.id]: { ...c, viaRoutes: ['01KBM8Z00Z0000000000000009' as Id] } },
        };
      },
    ],
    [
      'hrana patří neexistující trase',
      (p: Project) => {
        const e = Object.values(p.routeEdges)[0]!;
        return {
          ...p,
          routeEdges: {
            ...p.routeEdges,
            [e.id]: { ...e, routeId: '01KBM8Z00Z0000000000000009' as Id },
          },
        };
      },
    ],
    [
      'prázdné označení trasy',
      (p: Project) => {
        const r = Object.values(p.routes)[0]!;
        return { ...p, routes: { ...p.routes, [r.id]: { ...r, label: '  ' } } };
      },
    ],
  ])('odmítne: %s', (_name, broken) => {
    expect(projectSchema.safeParse(withRoutes()).success).toBe(true);
    expect(projectSchema.safeParse(broken(withRoutes())).success).toBe(false);
  });

  it('migruje fixture verze 8 na verzi 9: prázdné trasy a kabely, rezervy nezadané', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v8-device.project.json', import.meta.url),
    );
    const v8 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v8.schemaVersion).toBe(8);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 8,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v8)),
      }),
    );
    expect(loaded.migratedFrom).toBe(8);
    expect(loaded.project.routeNodes).toEqual({});
    expect(loaded.project.cables).toEqual({});
    expect(loaded.project.cableReserves).toEqual({ boxMm: null, panelMm: null });
  });

  it('migruje fixture verze 9 na verzi 10: trasy podle uložení a souvislosti, stoupačka zvlášť', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v9-routes.project.json', import.meta.url),
    );
    const v9 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v9.schemaVersion).toBe(9);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 9,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v9)),
      }),
    );
    expect(loaded.migratedFrom).toBe(9);
    const p = loaded.project;
    const label = (edgeId: string) => p.routes[p.routeEdges[edgeId as Id]!.routeId]!.label;
    // dvě navazující drážky = T1, oddělený žlab = T2, stoupačka S1
    expect(
      Object.values(p.routes)
        .map((r) => r.label)
        .sort(),
    ).toEqual(['S1', 'T1', 'T2']);
    const edges = Object.values(p.routeEdges).sort((a, b) => a.id.localeCompare(b.id));
    expect(edges.map((e) => label(e.id))).toEqual(['T1', 'T1', 'S1', 'T2']);
    // průchozí uzel kabelu → trasa T1
    const cable = Object.values(p.cables)[0]!;
    expect(cable.viaRoutes.map((r) => p.routes[r]!.label)).toEqual(['T1']);
  });

  it('migruje fixture verze 10 na verzi 11: linie KNX dostane automatické pořadí řetězu', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v10-bus-line.project.json', import.meta.url),
    );
    const v10 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v10.schemaVersion).toBe(10);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 10,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v10)),
      }),
    );
    expect(loaded.migratedFrom).toBe(10);
    expect(loaded.project.busLines['01JZ0000000000000000B5S001' as Id]).toMatchObject({
      supplyMa: 640,
      order: null,
    });
  });

  it('pořadí řetězu linie musí odkazovat na existující prvky bez opakování', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v10-bus-line.project.json', import.meta.url),
    );
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const dev = Object.keys(raw.devices)[0];
    const at = (order: unknown) =>
      loadEdc(
        zipSync({
          'manifest.json': strToU8(
            JSON.stringify({
              format: 'edc',
              formatVersion: 1,
              schemaVersion: 11,
              appVersion: 't',
              savedAt,
            }),
          ),
          'project.json': strToU8(
            JSON.stringify({
              ...raw,
              schemaVersion: 11,
              busLines: {
                '01JZ0000000000000000B5S001': {
                  ...raw.busLines['01JZ0000000000000000B5S001'],
                  order,
                },
              },
            }),
          ),
        }),
      );
    expect(at([dev]).project.busLines['01JZ0000000000000000B5S001' as Id]!.order).toEqual([dev]);
    expect(() => at(['nope'])).toThrow();
    expect(() => at([dev, dev])).toThrow();
  });

  it('migruje fixture verze 11 na verzi 12: vodiče dostanou prázdné body zalomení', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v11-cable.project.json', import.meta.url),
    );
    const v11 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v11.schemaVersion).toBe(11);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 11,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v11)),
      }),
    );
    expect(loaded.migratedFrom).toBe(11);
    const cables = Object.values(loaded.project.cables);
    expect(cables).toHaveLength(1);
    expect(cables[0]).toMatchObject({ free: false, bends: [] });
  });

  it('migruje fixture verze 12 na verzi 13: rozvaděč dostane prázdnou skříň, přístroje šířku a polohu', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v12-panel.project.json', import.meta.url),
    );
    const v12 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v12.schemaVersion).toBe(12);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 12,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v12)),
      }),
    );
    expect(loaded.migratedFrom).toBe(12);
    const [panel] = Object.values(loaded.project.panels);
    expect(panel).toMatchObject({
      label: 'RP',
      feedDeviceId: null,
      enclosure: {
        rows: null,
        modulesPerRow: null,
        mounting: null,
        reservePct: null,
        manufacturer: null,
        type: null,
      },
    });
    const devices = Object.values(loaded.project.panelDevices);
    expect(devices).toHaveLength(2);
    for (const d of devices) expect(d).toMatchObject({ modules: null, slot: null });
    // údaje přístrojů zůstanou
    expect(devices.find((d) => d.kind === 'breaker')).toMatchObject({
      label: 'FA01',
      ratedCurrentA: 16,
    });
  });
  it('migruje fixture verze 14 na verzi 15: přístroje dostanou údaje z výkresu, skříň rozměry a krytí', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v14-panel.project.json', import.meta.url),
    );
    const v14 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v14.schemaVersion).toBe(14);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 14,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v14)),
      }),
    );
    expect(loaded.migratedFrom).toBe(14);
    const [panel] = Object.values(loaded.project.panels);
    expect(panel!.enclosure).toEqual({
      rows: null,
      modulesPerRow: null,
      mounting: null,
      reservePct: 20,
      manufacturer: null,
      type: null,
      dimensionsMm: null,
      ip: null,
      maxCurrentA: null,
      modulesExtra: null,
      reserveNotes: [],
    });
    const devices = Object.values(loaded.project.panelDevices);
    expect(devices).toHaveLength(2);
    for (const d of devices)
      expect(d).toMatchObject({
        description: null,
        breakingKa: null,
        feederCable: null,
        note: null,
        confidence: null,
        reason: null,
        review: null,
      });
    expect(devices.find((d) => d.kind === 'breaker')).toMatchObject({
      label: 'FA01',
      ratedCurrentA: 16,
    });
  });

  it('migruje fixture verze 15 na verzi 16: prázdné popisky obvodů, ostatní zůstane', () => {
    const path = fileURLToPath(
      new URL('../../../fixtures/edc/v15-panel.project.json', import.meta.url),
    );
    const v15 = JSON.parse(readFileSync(path, 'utf8'));
    expect(v15.schemaVersion).toBe(15);
    const manifest = {
      format: 'edc',
      formatVersion: 1,
      schemaVersion: 15,
      appVersion: 't',
      savedAt,
    };
    const loaded = loadEdc(
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'project.json': strToU8(JSON.stringify(v15)),
      }),
    );
    expect(loaded.migratedFrom).toBe(15);
    expect(loaded.project.circuitLabels).toEqual({});
    expect(Object.values(loaded.project.panelDevices)).toHaveLength(2);
  });
});
