import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Origin } from './entity';
import { removeUnitCascade, removeDeviceLinks, removeRouteNodeCascade } from './links';
import type { Id } from './ids';
import type { DiaryEntry, Invoice, ConduitLayer, NetworkType } from './model';

/** Základní příkazy nad projektem a podlažími. */

export const renameProject = defineCommand<{ name: string }>(
  'project.rename',
  (draft, { name }) => {
    const trimmed = name.trim();
    if (trimmed === '') throw new CommandError('Název projektu nesmí být prázdný.');
    draft.name = trimmed;
  },
  z.strictObject({ name: z.string().trim().min(1).max(200) }),
);

export const updateProjectSettings = defineCommand<{
  rulesProfile?: string;
  network?: NetworkType;
  voltageV?: number;
  mainBreakerA?: number | null;
}>('project.updateSettings', (draft, patch) => {
  if (patch.rulesProfile !== undefined) draft.rulesProfile = patch.rulesProfile;
  if (patch.network !== undefined) draft.network = patch.network;
  if (patch.voltageV !== undefined) draft.voltageV = patch.voltageV;
  if (patch.mainBreakerA !== undefined) draft.mainBreakerA = patch.mainBreakerA;
});

export interface AddFloorPayload {
  name: string;
  elevationMm?: number;
  clearHeightMm?: number;
  /** Výchozí: user → manual, automation → auto. */
  origin?: Origin;
  /** Volitelně předem vygenerované ID (např. při importu). */
  id?: Id;
}

export const addFloor = defineCommand<AddFloorPayload>('floor.add', (draft, payload, ctx) => {
  const id = payload.id ?? ctx.ids.next();
  if (draft.floors[id]) throw new CommandError(`Podlaží ${id} už existuje.`);
  draft.floors[id] = {
    id,
    origin: payload.origin ?? (ctx.actor === 'automation' ? 'auto' : 'manual'),
    locked: false,
    name: payload.name,
    elevationMm: payload.elevationMm ?? 0,
    clearHeightMm: payload.clearHeightMm ?? 2600,
    underlay: null,
    placement: { offsetMm: { x: 0, y: 0 }, rotationDeg: 0 },
  };
  draft.floorOrder.push(id);
});

export const updateFloor = defineCommand<{
  id: Id;
  name?: string;
  elevationMm?: number;
  clearHeightMm?: number;
}>('floor.update', (draft, { id, ...changes }) => {
  const floor = draft.floors[id];
  if (!floor) throw new CommandError(`Podlaží ${id} neexistuje.`);
  if (changes.name !== undefined) floor.name = changes.name;
  if (changes.elevationMm !== undefined) floor.elevationMm = changes.elevationMm;
  if (changes.clearHeightMm !== undefined) floor.clearHeightMm = changes.clearHeightMm;
});

export const removeFloor = defineCommand<{ id: Id }>('floor.remove', (draft, { id }) => {
  if (!draft.floors[id]) throw new CommandError(`Podlaží ${id} neexistuje.`);
  delete draft.floors[id];
  for (const e of Object.values(draft.equipment))
    if (e.floorId === id) delete draft.equipment[e.id];
  for (const z of Object.values(draft.protectionZones))
    if (z.floorId === id) delete draft.protectionZones[z.id];
  for (const x of Object.values(draft.passages)) if (x.floorId === id) delete draft.passages[x.id];
  for (const x of Object.values(draft.units)) if (x.floorId === id) removeUnitCascade(draft, x.id);
  draft.floorOrder = draft.floorOrder.filter((f) => f !== id);
  // kaskáda: entity půdorysu na podlaží
  const wallIds = new Set<string>();
  for (const w of Object.values(draft.walls)) if (w.floorId === id) wallIds.add(w.id);
  for (const o of Object.values(draft.openings))
    if (wallIds.has(o.wallId)) delete draft.openings[o.id];
  for (const w of wallIds) delete draft.walls[w as Id];
  for (const n of Object.values(draft.wallNodes))
    if (n.floorId === id) delete draft.wallNodes[n.id];
  for (const r of Object.values(draft.rooms)) if (r.floorId === id) delete draft.rooms[r.id];
  for (const l of Object.values(draft.circuitLabels))
    if (l.floorId === id) delete draft.circuitLabels[l.id];
  for (const d of Object.values(draft.devices))
    if (d.floorId === id) {
      removeDeviceLinks(draft, d.id);
      delete draft.devices[d.id];
    }
  for (const a of Object.values(draft.assemblies))
    if (a.floorId === id) delete draft.assemblies[a.id];
  for (const n of Object.values(draft.routeNodes))
    if (n.floorId === id) removeRouteNodeCascade(draft, n.id);
  for (const pn of Object.values(draft.panels))
    if (pn.floorIds?.includes(id)) pn.floorIds = pn.floorIds.filter((f) => f !== id);
});

/** Zamknutí / odemknutí a změna původu – jen pro uživatele, ne pro automatiku. */
export const setFloorFlags = defineCommand<{ id: Id; locked?: boolean; origin?: Origin }>(
  'floor.setFlags',
  (draft, { id, locked, origin }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Zámek a původ mění jen uživatel.');
    const floor = draft.floors[id];
    if (!floor) throw new CommandError(`Podlaží ${id} neexistuje.`);
    if (locked !== undefined) floor.locked = locked;
    if (origin !== undefined) floor.origin = origin;
  },
);

/** Klíč řádku společného výkazu. */
export const isBomKey = (key: string) =>
  /^(device|frame|box|accessory|pipe|fitting|unit|cable|panel|work|rack|network|masonry|lintel|ring|insulation|layer|ledPart|masonryAux):/.test(
    key,
  );

export const setMaterialPrice = defineCommand<{ key: string; price: number | null }>(
  'project.materialPrice',
  (draft, { key, price }) => {
    if (!isBomKey(key) || (price !== null && (!Number.isFinite(price) || price < 0)))
      throw new CommandError('Neplatná cena materiálu');
    if (price === null) {
      if (draft.materialPricesCzk) delete draft.materialPricesCzk[key];
    } else (draft.materialPricesCzk ??= {})[key] = price;
  },
);

export const setConduitLayers = defineCommand<{
  id: Id;
  floor: ConduitLayer;
  ceiling: ConduitLayer;
}>('floor.conduitLayers', (draft, { id, floor, ceiling }) => {
  const level = draft.floors[id];
  if (
    !level ||
    [floor, ceiling].some(
      (l) =>
        !Number.isFinite(l.depthMm) ||
        !Number.isFinite(l.thicknessMm) ||
        l.depthMm < 0 ||
        l.depthMm > l.thicknessMm,
    )
  )
    throw new CommandError('Neplatná hloubka vedení ve skladbě.');
  level.conduitLayers = { floor, ceiling };
});

export const saveInvoice = defineCommand<Omit<Invoice, 'id'> & { id?: Id }>(
  'project.saveInvoice',
  (draft, data, ctx) => {
    const items = (draft.invoices ??= []);
    const supplier = data.supplier.trim(),
      number = data.number.trim();
    if (
      !supplier ||
      (data.allocations &&
        (data.allocations.some(
          (a) => !a.key.trim() || !a.name.trim() || !Number.isSafeInteger(a.cents) || a.cents <= 0,
        ) ||
          new Set(data.allocations.map((a) => JSON.stringify([a.key, a.roomId]))).size !==
            data.allocations.length ||
          data.allocations.some(
            (a) =>
              a.roomId !== undefined &&
              a.roomId !== 'none' &&
              !draft.rooms[a.roomId] &&
              // místnost mohla z výkresu zmizet až po zaúčtování
              !items
                .find((i) => i.id === data.id)
                ?.allocations?.some((old) => old.roomId === a.roomId),
          ) ||
          data.allocations.reduce((s, a) => s + a.cents, 0) > data.amount)) ||
      !number ||
      supplier.length > 150 ||
      number.length > 80 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(data.date) ||
      !Number.isFinite(Date.parse(data.date)) ||
      new Date(data.date).toISOString().slice(0, 10) !== data.date ||
      !Number.isSafeInteger(data.amount) ||
      data.amount <= 0 ||
      !Number.isSafeInteger(data.paid) ||
      data.paid < 0 ||
      data.paid > data.amount ||
      (data.net !== undefined &&
        (!Number.isSafeInteger(data.net) || data.net <= 0 || data.net > data.amount))
    )
      throw new CommandError('Neplatná faktura');
    if (
      items.some(
        (i) =>
          i.id !== data.id &&
          i.supplier.toLowerCase() === supplier.toLowerCase() &&
          i.number.toLowerCase() === number.toLowerCase(),
      )
    )
      throw new CommandError('Duplicitní faktura');
    const row = { ...data, supplier, number, id: data.id ?? ctx.ids.next() };
    if (!data.id) items.push(row);
    else {
      const index = items.findIndex((i) => i.id === data.id);
      if (index < 0) throw new CommandError('Faktura nenalezena');
      items[index] = row;
    }
  },
);
export const deleteInvoice = defineCommand<{ id: Id }>('project.deleteInvoice', (draft, { id }) => {
  if (draft.invoices) draft.invoices = draft.invoices.filter((i) => i.id !== id);
  for (const entry of draft.diary ?? [])
    if (entry.invoiceIds.includes(id)) entry.invoiceIds = entry.invoiceIds.filter((v) => v !== id);
});

export const saveDiaryEntry = defineCommand<Omit<DiaryEntry, 'id'> & { id?: Id }>(
  'project.saveDiaryEntry',
  (draft, data, ctx) => {
    const items = (draft.diary ??= []);
    const work = data.work.trim();
    if (
      !work ||
      work.length > 10000 ||
      data.crew.length > 300 ||
      data.weather.length > 120 ||
      !/^\d{4}-\d\d-\d\d$/.test(data.date) ||
      !Number.isFinite(Date.parse(data.date)) ||
      new Date(data.date).toISOString().slice(0, 10) !== data.date ||
      data.photos.some((k) => !/^diary\/[a-f0-9-]{36}\.jpg$/.test(k)) ||
      data.invoiceIds.some((id) => !draft.invoices?.some((i) => i.id === id))
    )
      throw new CommandError('Neplatný zápis');
    const entry = {
      ...data,
      id: data.id ?? ctx.ids.next(),
      work,
      crew: data.crew.trim(),
      weather: data.weather.trim(),
      invoiceIds: [...new Set(data.invoiceIds)],
      photos: [...new Set(data.photos)],
    };
    if (!data.id) items.push(entry);
    else {
      const index = items.findIndex((i) => i.id === data.id);
      if (index < 0) throw new CommandError('Zápis nenalezen');
      items[index] = entry;
    }
  },
);
export const deleteDiaryEntry = defineCommand<{ id: Id }>(
  'project.deleteDiaryEntry',
  (draft, { id }) => {
    if (draft.diary) draft.diary = draft.diary.filter((i) => i.id !== id);
  },
);
