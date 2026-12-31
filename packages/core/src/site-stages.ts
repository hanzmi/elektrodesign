import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Id } from './ids';
import type { Project } from './model';
import { stageOrder } from './site-schedule';
import { leafTasks, normalizeTasks, taskSchema } from './site-tasks';
import { contractDates } from './contracts';
import { tenderDates } from './tenders';
import { type DiaryEntry, diaryHours, siteDocSchema } from './site';

/** Etapy stavby s úkoly. Výchozí názvy jsou jen návrh, stavebník si je upraví. */
export const STAGE_PRESET = [
  'preparation',
  'earthworks',
  'foundations',
  'structure',
  'roof',
  'windows',
  'services',
  'plaster',
  'finishing',
  'facade',
  'approval',
] as const;
const key = z.string().min(1).max(64);
const line = z.string().trim().max(300);
const day = z.iso.date().or(z.literal(''));
export const stageSchema = z.strictObject({
  id: key,
  name: line.min(1),
  state: z.enum(['todo', 'active', 'done']),
  from: day,
  to: day,
  /** Rozpočet etapy v haléřích; null = nezadaný. */
  budgetCents: z.int().nonnegative().max(1e12).nullable(),
  note: z.string().trim().max(4000),
  tasks: z.array(taskSchema).max(500),
  docs: z.array(siteDocSchema).max(200),
  /** Etapy, po kterých může začít, a kolik dní odstupu mezi nimi má být. */
  after: z
    .array(z.strictObject({ id: key, lagDays: z.int().min(0).max(3650) }))
    .max(100)
    .optional(),
});
export type SiteStage = z.infer<typeof stageSchema>;
const listSchema = z.array(stageSchema).max(100);

/** Uloží celý seznam etap v pořadí. Etapu, ke které patří zápis, odebrat nejde. */
export const saveStages = defineCommand<{ stages: SiteStage[] }>(
  'site.saveStages',
  (draft, { stages }) => {
    const parsed = listSchema.safeParse(stages);
    if (!parsed.success) throw new CommandError('Neplatná etapa');
    const ids = new Set(parsed.data.map((s) => s.id));
    const old = new Set(draft.siteStages?.map((s) => s.id));
    // s odebranou etapou zanikne i návaznost na ni
    const next = parsed.data.map(({ after, ...s }) => {
      const kept = after?.filter((a) => ids.has(a.id) || !old.has(a.id));
      const tasks = normalizeTasks(s.tasks);
      if (!tasks) throw new CommandError('Neplatná struktura nebo termíny úkolů');
      return { ...s, tasks, ...(kept?.length && { after: kept }) };
    });
    if (ids.size !== next.length || next.some((s) => s.from && s.to && s.from > s.to))
      throw new CommandError('Neplatná etapa');
    for (const s of next) {
      const links = s.after?.map((a) => a.id) ?? [];
      if (links.some((id) => !ids.has(id))) throw new CommandError('Neznámá předchozí etapa');
      if (new Set(links).size !== links.length)
        throw new CommandError('Předchozí etapa je u etapy dvakrát');
    }
    if (!stageOrder(next)) throw new CommandError('Návaznosti etap vedou do kruhu');
    if (
      draft.siteStages?.some((s) => !ids.has(s.id) && draft.diary?.some((e) => e.stageId === s.id))
    )
      throw new CommandError('Etapa má denní zápisy, nejdřív je převeďte jinam');
    if (draft.tenders?.some((x) => x.stageId && !ids.has(x.stageId)))
      throw new CommandError('Etapa má poptávky, nejdřív je převeďte jinam');
    if (
      draft.contracts?.some((c) =>
        [c.stageId, ...c.payments.map((x) => x.afterStageId)].some((s) => s && !ids.has(s)),
      )
    )
      throw new CommandError('Etapa má smlouvy nebo platby, nejdřív je převeďte jinam');
    draft.siteStages = next;
  },
  z.strictObject({ stages: listSchema }),
);

export interface StageSummary {
  stage: SiteStage;
  done: number;
  total: number;
  entries: number;
  photos: number;
  ownHours: number;
  /** Faktury, které mají zápisy jen v této etapě. */
  billIds: Id[];
}
/** Postup etap. Faktura ve více etapách se nepřičte žádné z nich, vrátí se zvlášť. */
export function stageSummaries(p: Project): { stages: StageSummary[]; sharedBillIds: Id[] } {
  const entries = (p.diary ?? []).filter((e) => !e.draft);
  const homes = new Map<Id, Set<string>>();
  for (const e of entries)
    for (const bill of e.invoiceIds)
      homes.set(bill, (homes.get(bill) ?? new Set()).add(e.stageId ?? ''));
  const only = (stage: string) => (bill: Id) =>
    homes.get(bill)!.size === 1 && homes.get(bill)!.has(stage);
  return {
    stages: (p.siteStages ?? []).map((stage) => {
      const own: DiaryEntry[] = entries.filter((e) => e.stageId === stage.id);
      return {
        stage,
        done: leafTasks(stage.tasks).filter((x) => x.done).length,
        total: leafTasks(stage.tasks).length,
        entries: own.length,
        photos: own.reduce((n, e) => n + e.photos.length, 0),
        ownHours: diaryHours(own).own,
        billIds: [...homes.keys()].filter(only(stage.id)),
      };
    }),
    sharedBillIds: [...homes].flatMap(([bill, set]) => (set.size > 1 ? [bill] : [])),
  };
}

export interface Upcoming {
  kind: 'task' | 'inspection' | 'document' | 'tender' | 'bid' | 'payment' | 'contract' | 'defect';
  id: string;
  name: string;
  date: string;
  late: boolean;
}
/** Kolik dní předem se připomene konec platnosti dokumentu nebo záruky. */
export const DOC_NOTICE_DAYS = 60;
/** Nesplněné úkoly, neprovedené kontroly, končící záruky a termíny nabídek; od nejbližších. */
export function upcoming(p: Project, today: string): Upcoming[] {
  const limit = new Date(Date.parse(today) + DOC_NOTICE_DAYS * 864e5).toISOString().slice(0, 10);
  const docs = [...(p.site?.docs ?? []), ...(p.siteStages ?? []).flatMap((s) => s.docs)];
  return [
    ...(p.siteStages ?? []).flatMap((s) =>
      s.tasks
        // termín nadřazeného úkolu je jen součet podúkolů, připomenou se ty
        .filter(
          (x) => x.due && !x.done && !s.tasks.some((y) => y.parentId === x.id && (y.due || y.from)),
        )
        .map((x) => ({ kind: 'task' as const, id: x.id, name: x.text, date: x.due })),
    ),
    ...(p.inspections ?? [])
      .filter((i) => i.result === 'pending')
      .map((i) => ({ kind: 'inspection' as const, id: i.id, name: i.name, date: i.date })),
    ...(p.defects ?? [])
      .filter((x) => x.due && !x.fixedOn)
      .map((x) => ({ kind: 'defect' as const, id: x.id, name: x.name, date: x.due })),
    ...docs
      .filter((d) => d.until && d.until <= limit)
      .map((d) => ({ kind: 'document' as const, id: d.id, name: d.name, date: d.until! })),
    ...tenderDates(p, today),
    ...contractDates(p, today),
  ]
    .map((x) => ({ ...x, late: x.date < today }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
/** Probíhající etapa, jinak první nezačatá. */
export const currentStage = (p: Project): SiteStage | null =>
  p.siteStages?.find((s) => s.state === 'active') ??
  p.siteStages?.find((s) => s.state === 'todo') ??
  null;
