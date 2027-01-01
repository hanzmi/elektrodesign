import { readFileSync } from 'node:fs';
import { type Command, type Id, type Project, createSeededIdGenerator, execute } from '@ed/core';
import { addRoutePath, roomFinder, removeDevice } from '@ed/geometry';
import { emptyPorts, saveUnit } from '@ed/services';
import { loadEdc } from '@ed/io';
import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  openFound,
  openModel3,
  openRelated,
  planCamera,
  returnToArea,
  relatedOf,
  returnToPlan,
  useNavStore,
} from './navigate';
import { useProjectStore } from './store';

const p: Project = loadEdc(
  new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
).project;
const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const store = () => useProjectStore.getState();

beforeEach(() => {
  store().replace(p);
  useNavStore.setState({ origin: null, target: null, lighting: null, camera: null, model3: null });
});

it('každý odkaz vede na existující objekt a světlo do své místnosti', () => {
  const find = roomFinder(p);
  const seen = new Set<string>();
  for (const id of Object.keys(p.devices) as Id[])
    for (const r of relatedOf(p, { kind: 'device', id }, itemOf)) {
      seen.add(r.kind);
      if (r.kind === 'lighting') expect(r).toMatchObject({ roomId: find(id), deviceId: id });
      if (r.kind === 'circuit') expect(p.panelDevices[r.panelDeviceId]!.panelId).toBe(r.panelId);
      if (r.kind === 'panel') expect(p.panels[r.panelId]!.deviceId).toBe(id);
      if (r.kind === 'port') expect(p.rackDevices[r.rackDeviceId]).toBeTruthy();
    }
  expect([...seen]).toEqual(expect.arrayContaining(['lighting', 'circuit', 'panel', 'cables']));
  expect(relatedOf(p, null, itemOf)).toEqual([]);
  expect(relatedOf(p, { kind: 'device', id: 'x' as Id }, itemOf)).toEqual([]);
});

it('návrat vrátí podlaží, výběr, filtr i výřez a projekt ani historii nezmění', () => {
  const id = Object.keys(p.devices).find((d) =>
    relatedOf(p, { kind: 'device', id: d as Id }, itemOf).some((r) => r.kind === 'circuit'),
  ) as Id;
  const cables = relatedOf(p, { kind: 'device', id }, itemOf).find((r) => r.kind === 'cables')!;
  const circuit = relatedOf(p, { kind: 'device', id }, itemOf).find((r) => r.kind === 'circuit')!;
  store().setFloor(p.devices[id]!.floorId);
  store().select({ kind: 'device', id });
  store().updateSettings({ discipline: 'lowVoltage' });
  planCamera.current = { scale: 0.2, x: 11, y: 22 };
  const before = store();

  openRelated(cables);
  expect(store()).toMatchObject({ mainView: 'circuits', settings: { discipline: 'all' } });
  // dál do rozvaděče: návrat pořád vede na začátek cesty
  openRelated(circuit);
  expect(store()).toMatchObject({ mainView: 'panel', panelSub: 'circuits' });
  store().setFloor(p.floorOrder.at(-1)!);
  returnToPlan();
  expect(useNavStore.getState().gone).toBe(false);
  expect(store()).toMatchObject({
    mainView: 'plan',
    floorId: before.floorId,
    selection: { kind: 'device', id },
    settings: { discipline: 'lowVoltage' },
  });
  expect(useNavStore.getState()).toMatchObject({
    origin: null,
    target: null,
    camera: { view: { scale: 0.2, x: 11, y: 22 } },
  });
  expect(store().project).toBe(before.project);
});

it('smazaný objekt se po návratu nevybere, nový projekt cestu zahodí', () => {
  const id = Object.keys(p.devices)[0] as Id;
  store().select({ kind: 'device', id });
  openRelated({ kind: 'cables', deviceId: id, cable: null });
  const devices = Object.fromEntries(Object.entries(p.devices).filter(([k]) => k !== id));
  useProjectStore.setState({ project: { ...p, devices } });
  returnToPlan();
  expect(useNavStore.getState().gone).toBe(true);
  expect(store().selection).toBeNull();

  openRelated({ kind: 'cables', deviceId: id, cable: null });
  store().replace({ ...p, id: 'jiny' as Id });
  expect(useNavStore.getState().origin).toBeNull();
});

it('hledání ukáže i skrytý a zamčený prvek a návrat obnoví výchozí stav', () => {
  const id = Object.keys(p.devices)[0] as Id;
  store().replace({
    ...p,
    devices: { ...p.devices, [id]: { ...p.devices[id]!, locked: true } },
  });
  const group = 'sockets';
  store().updateSettings({ hiddenGroups: [group, 'lights', 'panels', 'led', 'switches'] });
  store().setMainView('cables');
  store().setHome('export');
  const before = store();

  expect(openFound({ kind: 'device', id }, itemOf)).toBe(true);
  expect(store()).toMatchObject({
    mainView: 'plan',
    home: null,
    floorId: p.devices[id]!.floorId,
    selection: { kind: 'device', id },
  });
  expect(store().settings.hiddenGroups).toHaveLength(4);
  expect(store().project).toBe(before.project);

  returnToArea();
  expect(store()).toMatchObject({ mainView: 'cables', home: 'export', selection: null });
  expect(store().settings.hiddenGroups).toHaveLength(5);
  expect(useNavStore.getState().backTo).toBeNull();
  store().updateSettings({ hiddenGroups: [] });
});

it('hledání otevře obvod v jeho rozvaděči; odchod jinam cestu zpět zruší', () => {
  const pd = Object.values(p.panelDevices)[0]!;
  expect(openFound({ kind: 'circuit', id: pd.id }, itemOf)).toBe(true);
  expect(store()).toMatchObject({
    mainView: 'panel',
    panelViewId: pd.panelId,
    panelSelection: pd.id,
  });
  expect(useNavStore.getState().backTo?.kind).toBe('search');
  store().setMainView('cables');
  expect(useNavStore.getState().backTo).toBeNull();
  expect(openFound({ kind: 'circuit', id: 'x' as Id }, itemOf)).toBe(false);
  expect(store().mainView).toBe('cables');
});

it('od zařízení s odpadem i od potrubí vede odkaz na sledování trasy v základech', () => {
  const ids = createSeededIdGenerator(3);
  const floorId = p.floorOrder[0]!;
  const step = (q: Project, c: Command) => execute(q, c, { ids, actor: 'user' }).state;
  const known = new Set(Object.keys(p.routeEdges));
  let q = step(
    p,
    addRoutePath({
      floorId,
      points: [
        { x: -9000, y: -9000, zMm: 0 },
        { x: -9000, y: -9000, zMm: -600 },
      ],
      laying: 'floorConduit',
      zMm: 0,
      pipe: { discipline: 'waste' },
    }),
  );
  const edgeId = Object.keys(q.routeEdges).find((x) => !known.has(x)) as Id;
  q = step(
    q,
    saveUnit({ floorId, x: -9000, y: -9000, kind: 'wc', name: 'WC', ports: emptyPorts('wc') }),
  );
  const unit = Object.values(q.units).find((u) => u.name === 'WC')!;
  const link = { kind: 'trace', edgeId } as const;
  expect(relatedOf(q, { kind: 'unit', id: unit.id }, itemOf)).toEqual([link]);
  expect(relatedOf(q, { kind: 'routeEdge', id: edgeId }, itemOf)).toEqual([link]);
  store().replace(q);
  openRelated(link);
  expect(store().mainView).toBe('foundation');
  expect(useNavStore.getState().foundationTrace).toBe(edgeId);
  expect(store().project).toBe(q);
  useNavStore.setState({ foundationTrace: null });
});

it('3D po smazání prvku zruší zaměření i po obnovení prvku přes Zpět', () => {
  const { floorId, id } = Object.values(p.devices).find((d) => !d.locked)!;
  store().setFloor(floorId);
  store().select({ kind: 'device', id });
  openModel3();
  expect(useNavStore.getState().model3).toEqual({ floorId, focus: id });
  store().dispatch(removeDevice({ id }));
  expect(store().project.devices[id]).toBeUndefined();
  expect(store().selection).toBeNull();
  expect(useNavStore.getState().model3).toEqual({ floorId, focus: null });
  store().undo();
  expect(store().project.devices[id]).toBeDefined();
  expect(useNavStore.getState().model3?.focus).toBeNull();
});
