import { expect, it } from 'vitest';
import { execute } from './command';
import { addFloor } from './commands';
import { type Id, createSeededIdGenerator } from './ids';
import {
  type InspectionInput,
  consentBlocks,
  coverPairs,
  removeInspection,
  saveInspection,
  setCoverConsent,
  siteRecords,
} from './inspections';
import { type DiaryInput, deleteDiaryEntry, saveDiaryEntry } from './site';
import { fixture } from './testing';

const at = '2026-12-28T08:00:00.000Z';
const key = (n: number) => `diary/00000000-0000-0000-0000-00000000000${n}.jpg`;
const info = (n: number, c = {}) => ({
  key: key(n),
  takenOn: '',
  floorId: null,
  roomId: null,
  wallId: null,
  point: null,
  trade: 'electrical' as const,
  phase: 'before' as const,
  note: '',
  dims: '',
  drawing: '',
  ...c,
});
function site() {
  const { project: empty, user } = fixture();
  const project = execute(empty, addFloor({ name: '1. NP' }), user).state;
  const floorId = project.floorOrder[0]!;
  // příkazy ověřují jen existenci stěny, na její geometrii tady nezáleží
  const wallId = createSeededIdGenerator(9).next();
  const base = { ...project, walls: { [wallId]: { id: wallId, floorId } as never } };
  const entry: DiaryInput = {
    date: '2026-12-01',
    work: 'Kabely',
    crew: '',
    weather: '',
    invoiceIds: [],
    photos: [key(1), key(2)],
    photoInfo: [
      info(1, { floorId, wallId }),
      info(2, { floorId, wallId, phase: 'after', takenOn: '2026-12-05' }),
    ],
  };
  const p = execute(base, saveDiaryEntry(entry), user).state;
  const input: InspectionInput = {
    kind: 'electrical',
    name: '',
    date: '2026-12-02',
    floorId,
    roomId: null,
    wallId,
    result: 'ok',
    responsible: 'Eva',
    note: '',
    defects: [],
    photos: [key(1)],
    entryId: p.diary![0]!.id,
  };
  return { p, user, input, wallId, floorId };
}

it('ze stěny vede cesta na fotku, kontrolu i zápis a na dvojici před a po', () => {
  const { p, user, input, wallId, floorId } = site();
  const q = execute(p, saveInspection(input), user).state;
  const found = siteRecords(q, { wallId });
  expect([found.photos.length, found.inspections.length, found.entries.length]).toEqual([2, 1, 1]);
  expect(siteRecords(q, { wallId: floorId }).entries).toEqual([]);
  expect(coverPairs(found.photos).map((x) => [x.before.key, x.after.key])).toEqual([
    [key(1), key(2)],
  ]);
});

it('fotka ani výsledek „v pořádku“ nejsou souhlas; každá změna ho zruší', () => {
  const { p, user, input } = site();
  let q = execute(p, saveInspection(input), user).state;
  const id = q.inspections![0]!.id;
  expect(q.inspections![0]!.consent).toBeUndefined();
  q = execute(q, setCoverConsent({ id, by: 'Eva', at }), user).state;
  expect(q.inspections![0]!.consent).toEqual({ by: 'Eva', at });
  expect(execute(q, saveInspection({ ...input, id }), user).patches).toEqual([]);
  const changed = execute(q, saveInspection({ ...input, id, note: 'jinak' }), user).state;
  expect(changed.inspections![0]!.consent).toBeUndefined();
  q = execute(q, setCoverConsent({ id, by: null, at }), user).state;
  expect(q.inspections![0]!.consent).toBeUndefined();
});

it('souhlas nejde s otevřenou vadou, bez výsledku ani bez odpovědné osoby', () => {
  const { p, user, input } = site();
  const defect = { id: 'd', text: 'Chybí trubka', responsible: '', fixedOn: '' };
  const blocks = (c: Partial<InspectionInput>) => {
    const q = execute(p, saveInspection({ ...input, ...c }), user).state;
    const i = q.inspections![0]!;
    if (consentBlocks(i).length)
      expect(() => execute(q, setCoverConsent({ id: i.id, by: 'Eva', at }), user)).toThrow(
        'Souhlas nejde',
      );
    return consentBlocks(i);
  };
  expect(blocks({ result: 'pending', responsible: '' })).toEqual(['pending', 'responsible']);
  expect(blocks({ result: 'defects', defects: [defect] })).toEqual(['defects']);
  expect(blocks({ result: 'defects' })).toEqual(['defects']);
  expect(blocks({ result: 'defects', defects: [{ ...defect, fixedOn: '2026-12-03' }] })).toEqual(
    [],
  );
  expect(() => execute(p, saveInspection({ ...input, defects: [defect] }), user)).toThrow(
    'Neplatná kontrola',
  );
});

it('zápis ani fotka kontroly nezmizí, dokud na ně kontrola odkazuje', () => {
  const { p, user, input } = site();
  const q = execute(p, saveInspection(input), user).state;
  const e = q.diary![0]!;
  expect(() => execute(q, deleteDiaryEntry({ id: e.id }), user)).toThrow('kontrol');
  expect(() => execute(q, saveDiaryEntry({ ...e, photos: [key(2)], photoInfo: [] }), user)).toThrow(
    'kontrol',
  );
  const free = execute(q, removeInspection({ id: q.inspections![0]!.id }), user).state;
  expect(execute(free, deleteDiaryEntry({ id: e.id }), user).state.diary).toEqual([]);
});

it('odmítne cizí fotku, zápis a neznámé místo', () => {
  const { p, user, input } = site();
  const bad = '01ARZ3NDEKTSV4RRFFQ69G5FAV' as Id;
  for (const c of [{ photos: [key(9)] }, { entryId: bad }, { wallId: bad }, { roomId: bad }])
    expect(() => execute(p, saveInspection({ ...input, ...c }), user)).toThrow('Neplatná kontrola');
});
