import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import { warrantyEnd } from './contracts';
import type { SitePlace } from './inspections';
import type { Project } from './model';
import { PHOTO_TRADES } from './site';

/**
 * Vady a nedodělky, které nepatří ke kontrole před zakrytím: co, kde, kdo a do kdy opraví.
 * Opravu hlásí ten, kdo ji udělal; převzetí je samostatný krok.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const line = z.string().trim().max(300);
const day = z.iso.date();
const optionalDay = day.or(z.literal(''));

const data = z.strictObject({
  name: line.min(1),
  note: z.string().trim().max(4000),
  trade: z.enum(PHOTO_TRADES),
  floorId: id.nullable(),
  roomId: id.nullable(),
  wallId: id.nullable(),
  /** Bod v půdorysu podlaží, mm. */
  point: z.strictObject({ x: z.number(), y: z.number() }).nullable(),
  /** Kdo vadu opraví. */
  responsible: line,
  /** Smlouva, ke které vada patří. */
  contractId: id.nullable(),
  foundOn: day,
  due: optionalDay,
  fixedOn: optionalDay,
  /** Den, kdy byla vada u zhotovitele reklamovaná. */
  claimedOn: optionalDay,
  /** Den, kdy stavebník opravu zkontroloval a převzal. */
  acceptedOn: optionalDay,
  photos: z.array(z.string().regex(/^defects\/[a-f0-9-]{36}\.jpg$/)).max(50),
});
export const defectSchema = data.extend({ id });
export type Defect = z.infer<typeof defectSchema>;
const defectInput = data.extend({ id: id.optional() });
export type DefectInput = z.infer<typeof defectInput>;

export const saveDefect = defineCommand<DefectInput>(
  'defect.save',
  (draft, input, ctx) => {
    const parsed = defectInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatná vada');
    const v = parsed.data;
    const list = (draft.defects ??= []);
    const index = v.id ? list.findIndex((x) => x.id === v.id) : -1;
    if (v.id && index < 0) throw new CommandError('Vada nenalezena');
    const old = list[index];
    // místo smazané z výkresu u vady zůstane, nový odkaz na ně nevznikne
    const gone = (map: Record<Id, unknown>, next: Id | null, before: Id | null | undefined) =>
      !!next && !map[next] && next !== before;
    if (
      gone(draft.floors, v.floorId, old?.floorId) ||
      gone(draft.rooms, v.roomId, old?.roomId) ||
      gone(draft.walls, v.wallId, old?.wallId)
    )
      throw new CommandError('Místo vady ve výkresu není');
    if (v.contractId && !draft.contracts?.some((c) => c.id === v.contractId))
      throw new CommandError('Smlouva nenalezena');
    if (v.acceptedOn && !v.fixedOn) throw new CommandError('Převzít jde jen opravenou vadu');
    if (v.claimedOn && v.claimedOn < v.foundOn)
      throw new CommandError('Reklamace je dřív, než se vada zjistila');
    if ((v.fixedOn && v.fixedOn < v.foundOn) || (v.acceptedOn && v.acceptedOn < v.fixedOn))
      throw new CommandError('Datum opravy nebo převzetí je dřív, než mohlo být');
    const next: Defect = { ...v, photos: [...new Set(v.photos)], id: v.id ?? ctx.ids.next() };
    if (old) list[index] = next;
    else list.push(next);
  },
  defectInput,
);
export const removeDefect = defineCommand<{ id: Id }>(
  'defect.remove',
  (draft, { id: defectId }) => {
    if (!draft.defects?.some((x) => x.id === defectId)) throw new CommandError('Vada nenalezena');
    draft.defects = draft.defects.filter((x) => x.id !== defectId);
  },
  z.strictObject({ id }),
);

export type DefectState = 'open' | 'fixed' | 'accepted';
export interface DefectRow {
  key: string;
  name: string;
  responsible: string;
  due: string;
  foundOn: string;
  place: Pick<Defect, 'floorId' | 'roomId' | 'wallId'>;
  state: DefectState;
  late: boolean;
  /** Vlastní vada; bez ní je z kontroly před zakrytím a mění se tam. */
  defect?: Defect;
  inspectionId?: Id;
}
export const defectState = (x: Pick<Defect, 'fixedOn' | 'acceptedOn'>): DefectState =>
  x.acceptedOn ? 'accepted' : x.fixedOn ? 'fixed' : 'open';

/** Vlastní vady i vady z kontrol: nejdřív neopravené podle termínu, pak ostatní od nejnovějších. */
export function defectRows(p: Project, today: string): DefectRow[] {
  const rows: DefectRow[] = [
    ...(p.defects ?? []).map((defect): DefectRow => {
      const state = defectState(defect);
      const { id: key, name, responsible, due, foundOn, floorId, roomId, wallId } = defect;
      const late = state === 'open' && !!due && due < today;
      const place = { floorId, roomId, wallId };
      return { key, name, responsible, due, foundOn, place, state, late, defect };
    }),
    ...(p.inspections ?? []).flatMap((i) =>
      i.defects.map((d): DefectRow => ({
        key: `${i.id}/${d.id}`,
        name: d.text,
        responsible: d.responsible,
        due: '',
        foundOn: i.date,
        place: { floorId: i.floorId, roomId: i.roomId, wallId: i.wallId },
        // kontrola převzetí opravy neeviduje, tím je až souhlas se zakrytím
        state: d.fixedOn ? 'accepted' : 'open',
        late: false,
        inspectionId: i.id,
      })),
    ),
  ];
  const rank = { open: 0, fixed: 1, accepted: 2 };
  return rows.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      (a.state === 'open' ? (a.due || '9999').localeCompare(b.due || '9999') : 0) ||
      b.foundOn.localeCompare(a.foundOn),
  );
}
export function defectOverview(p: Project, today: string) {
  const rows = defectRows(p, today);
  const count = (test: (r: DefectRow) => boolean) => rows.filter(test).length;
  return {
    total: rows.length,
    open: count((r) => r.state === 'open'),
    late: count((r) => r.late),
    toAccept: count((r) => r.state === 'fixed'),
  };
}
/** Nepřevzaté vady smlouvy, které patří do předávacího protokolu. */
export const contractDefects = (p: Pick<Project, 'defects'>, contractId: Id) =>
  (p.defects ?? []).filter((x) => x.contractId === contractId && !x.acceptedOn);

/**
 * Záruka u vady: konec záruky její smlouvy a zda se do ní vejde reklamace (podaná, nebo dnešní).
 * null = vada nemá předanou smlouvu nebo u ní chybí délka záruky.
 */
export function defectWarranty(p: Pick<Project, 'contracts'>, x: Defect, today: string) {
  const contract = p.contracts?.find((c) => c.id === x.contractId);
  const until = contract ? warrantyEnd(contract) : '';
  return until ? { until, inTime: (x.claimedOn || today) <= until } : null;
}
/** Vady u stěny nebo v místnosti. */
export const defectsAt = (p: Project, place: SitePlace) =>
  (p.defects ?? []).filter((x) =>
    (['floorId', 'roomId', 'wallId'] as const).every((k) => !place[k] || x[k] === place[k]),
  );
