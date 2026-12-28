import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { Project } from './model';
import type { DiaryEntry } from './site';

/** Kontroly před zakrytím. Souhlas je samostatný krok, fotka ani výsledek ho nenahradí. */
export const INSPECTION_KINDS = [
  'foundation',
  'rebar',
  'earthing',
  'drainage',
  'insulation',
  'electrical',
  'water',
  'floorHeating',
  'ventilation',
  'vapour',
  'other',
] as const;
export type InspectionKind = (typeof INSPECTION_KINDS)[number];

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const line = z.string().trim().max(300);
const day = z.iso.date();

const data = z.strictObject({
  kind: z.enum(INSPECTION_KINDS),
  name: line,
  date: day,
  floorId: id.nullable(),
  roomId: id.nullable(),
  wallId: id.nullable(),
  /** `pending` = ještě neproběhla. */
  result: z.enum(['pending', 'ok', 'defects']),
  responsible: line,
  note: z.string().trim().max(4000),
  defects: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(64),
        text: line.min(1),
        responsible: line,
        fixedOn: day.or(z.literal('')),
      }),
    )
    .max(200),
  photos: z.array(z.string().regex(/^diary\/[a-f0-9-]{36}\.jpg$/)),
  entryId: id.nullable(),
});
export const inspectionSchema = data.extend({
  id,
  consent: z.strictObject({ by: line.min(1), at: z.iso.datetime() }).optional(),
});
export type Inspection = z.infer<typeof inspectionSchema>;
export type InspectionInput = z.infer<typeof data> & { id?: Id | undefined };

export const openDefects = (i: Pick<Inspection, 'defects'>) => i.defects.filter((d) => !d.fixedOn);

/** Proč ještě nejde dát souhlas se zakrytím; prázdné = jde. */
export function consentBlocks(i: Inspection): ('pending' | 'defects' | 'responsible')[] {
  return [
    ...(i.result === 'pending' ? (['pending'] as const) : []),
    ...(openDefects(i).length || (i.result === 'defects' && !i.defects.length)
      ? (['defects'] as const)
      : []),
    ...(i.responsible ? [] : (['responsible'] as const)),
  ];
}

const inputSchema = data.extend({ id: id.optional() });
/** Uloží kontrolu. Každá změna obsahu dřívější souhlas zruší, protože platil pro jiný stav. */
export const saveInspection = defineCommand<InspectionInput>(
  'site.saveInspection',
  (draft, input, ctx) => {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatná kontrola');
    const v = parsed.data;
    const list = draft.inspections ?? [];
    const old = v.id ? list.find((i) => i.id === v.id) : undefined;
    if (v.id && !old) throw new CommandError('Kontrola nenalezena');
    const photos = new Set((draft.diary ?? []).flatMap((e) => e.photos));
    const ref = (map: Record<Id, unknown>, next: Id | null, before: Id | null | undefined) =>
      !next || map[next] || next === before;
    if (
      !ref(draft.floors, v.floorId, old?.floorId) ||
      !ref(draft.rooms, v.roomId, old?.roomId) ||
      !ref(draft.walls, v.wallId, old?.wallId) ||
      v.photos.some((k) => !photos.has(k)) ||
      (v.entryId && !draft.diary?.some((e) => e.id === v.entryId)) ||
      (v.result === 'ok' && openDefects(v).length > 0) ||
      new Set(v.defects.map((d) => d.id)).size !== v.defects.length
    )
      throw new CommandError('Neplatná kontrola');
    const next: Inspection = { ...v, id: v.id ?? ctx.ids.next(), photos: [...new Set(v.photos)] };
    if (!old) draft.inspections = [...list, next];
    else {
      const { consent, ...before } = old;
      const same = Object.entries(next).every(
        ([k, value]) => JSON.stringify(before[k as keyof typeof before]) === JSON.stringify(value),
      );
      if (same) return;
      draft.inspections = list.map((i) => (i.id === next.id ? next : i));
      void consent;
    }
  },
  inputSchema,
);

/** Výslovný souhlas se zakrytím; `by: null` ho odvolá. */
export const setCoverConsent = defineCommand<{ id: Id; by: string | null; at: string }>(
  'site.setCoverConsent',
  (draft, { id, by, at }) => {
    const item = draft.inspections?.find((i) => i.id === id);
    if (!item) throw new CommandError('Kontrola nenalezena');
    if (by === null) {
      delete item.consent;
      return;
    }
    if (!by.trim() || Number.isNaN(Date.parse(at))) throw new CommandError('Chybí, kdo souhlasí');
    if (consentBlocks(item as Inspection).length)
      throw new CommandError('Souhlas nejde dát: kontrola není hotová nebo má neodstraněné vady');
    item.consent = { by: by.trim(), at };
  },
  z.strictObject({ id, by: line.nullable(), at: z.iso.datetime() }),
);
export const removeInspection = defineCommand<{ id: Id }>(
  'site.removeInspection',
  (draft, { id }) => {
    if (draft.inspections) draft.inspections = draft.inspections.filter((i) => i.id !== id);
  },
  z.strictObject({ id }),
);

export interface SitePlace {
  floorId?: Id | undefined;
  roomId?: Id | undefined;
  wallId?: Id | undefined;
}
const PLACE = ['floorId', 'roomId', 'wallId'] as const;
export const atPlace = (
  item: { [K in keyof SitePlace]?: Id | null | undefined },
  place: SitePlace,
) => PLACE.every((key) => !place[key] || item[key] === place[key]);

export interface SitePhoto extends Partial<NonNullable<DiaryEntry['photoInfo']>[number]> {
  key: string;
  entry: DiaryEntry;
  /** Den fotky, jinak den zápisu. */
  date: string;
}
/** Fotky ze všech zápisů, od nejstarší. */
export const sitePhotos = (p: Project): SitePhoto[] =>
  (p.diary ?? [])
    .flatMap((entry) =>
      entry.photos.map((key) => {
        const info = entry.photoInfo?.find((i) => i.key === key);
        return { ...info, key, entry, date: info?.takenOn || entry.date };
      }),
    )
    .sort((a, b) => a.date.localeCompare(b.date));

/** Vše, co deník ví o místě: fotky, kontroly a zápisy, ke kterým patří. */
export function siteRecords(p: Project, place: SitePlace) {
  const photos = sitePhotos(p).filter((x) => atPlace(x, place));
  const inspections = (p.inspections ?? []).filter((x) => atPlace(x, place));
  const ids = new Set<Id>([
    ...photos.map((x) => x.entry.id),
    ...inspections.flatMap((x) => (x.entryId ? [x.entryId] : [])),
  ]);
  const entries = (p.diary ?? []).filter(
    (e) => ids.has(e.id) || (!place.wallId && e.jobs?.some((j) => j.roomId === place.roomId)),
  );
  return { photos, inspections, entries };
}

/** Dvojice před zakrytím a po něm ze stejné stěny, jinak ze stejné místnosti. */
export function coverPairs(photos: readonly SitePhoto[]) {
  return photos
    .filter((b) => b.phase === 'before')
    .flatMap((before) => {
      const after = photos.filter(
        (a) =>
          a.phase === 'after' &&
          a.date >= before.date &&
          (before.wallId
            ? a.wallId === before.wallId
            : !!before.roomId && !a.wallId && a.roomId === before.roomId),
      );
      return after.length ? [{ before, after: after[0]! }] : [];
    });
}
