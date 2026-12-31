import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { SiteStage } from './site-stages';
import { type SiteTask, type TaskRow, normalizeTasks, taskBranch, taskRows } from './site-tasks';

/** Harmonogram: návaznosti etap, rozpory a posun. Dny jsou včetně prvního i posledního. */

const DAY = 864e5;
const at = (day: string) => Date.parse(day + 'T00:00:00Z');
export const addDays = (day: string, days: number) =>
  new Date(at(day) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY);

/** Etapy v pořadí, kdy je předchozí vždy dřív; null = návaznosti vedou do kruhu. */
export function stageOrder(stages: readonly SiteStage[]): SiteStage[] | null {
  const byId = new Map(stages.map((s) => [s.id, s]));
  const state = new Map<string, 'open' | 'done'>();
  const out: SiteStage[] = [];
  const visit = (s: SiteStage): boolean => {
    const seen = state.get(s.id);
    if (seen) return seen === 'done';
    state.set(s.id, 'open');
    for (const a of s.after ?? []) {
      const before = byId.get(a.id);
      if (before && !visit(before)) return false;
    }
    state.set(s.id, 'done');
    out.push(s);
    return true;
  };
  return stages.every(visit) ? out : null;
}

/** Začátek nebo konec etapy či úkolu. */
interface Step {
  edge: 'start' | 'end';
  stageId: string;
  taskId: string | null;
}
/**
 * Pořadí, ve kterém na sebe začátky a konce navazují. Úkol začíná po své etapě a nadřazeném
 * úkolu a ti končí až po něm, proto na vlastní nadřazený úkol navázat nejde. null = kruh.
 */
function scheduleOrder(stages: readonly SiteStage[]): Step[] | null {
  const steps = new Map<string, Step>();
  const needs = new Map<string, string[]>();
  const key = (edge: Step['edge'], stageId: string, taskId: string | null) =>
    JSON.stringify([edge, stageId, taskId]);
  const home = new Map(stages.flatMap((s) => s.tasks.map((x) => [x.id, s.id] as const)));
  const add = (stageId: string, taskId: string | null, starts: string[]) => {
    for (const edge of ['start', 'end'] as const)
      steps.set(key(edge, stageId, taskId), { edge, stageId, taskId });
    needs.set(key('start', stageId, taskId), starts);
    needs.set(key('end', stageId, taskId), [key('start', stageId, taskId)]);
  };
  for (const s of stages) {
    add(
      s.id,
      null,
      (s.after ?? []).map((a) => key('end', a.id, null)),
    );
    for (const x of s.tasks)
      add(s.id, x.id, [
        key('start', s.id, x.parentId ?? null),
        ...(x.after ?? []).flatMap((a) =>
          home.has(a.id) ? [key('end', home.get(a.id)!, a.id)] : [],
        ),
      ]);
    for (const x of s.tasks)
      needs.get(key('end', s.id, x.parentId ?? null))?.push(key('end', s.id, x.id));
  }
  const waits = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const [k, list] of needs) {
    const known = list.filter((n) => steps.has(n));
    waits.set(k, known.length);
    for (const n of known) next.set(n, [...(next.get(n) ?? []), k]);
  }
  const ready = [...steps.keys()].filter((k) => !waits.get(k));
  // seznam během průchodu roste
  for (const k of ready)
    for (const n of next.get(k) ?? []) {
      waits.set(n, waits.get(n)! - 1);
      if (!waits.get(n)) ready.push(n);
    }
  return ready.length === steps.size ? ready.map((k) => steps.get(k)!) : null;
}
/** Zda jde etapy a úkoly seřadit tak, aby žádná návaznost nevedla do kruhu. */
export const linksInOrder = (stages: readonly SiteStage[]) => !!scheduleOrder(stages);

export interface ScheduleConflict {
  stageId: string;
  afterId: string;
  /** Nejdřívější možný začátek po předchozí etapě a odstupu. */
  earliest: string;
  /** O kolik dní etapa začíná příliš brzy. */
  days: number;
}
function conflictsOf(s: SiteStage, byId: ReadonlyMap<string, SiteStage>): ScheduleConflict[] {
  if (!s.from) return [];
  return (s.after ?? []).flatMap((a) => {
    const end = byId.get(a.id)?.to;
    if (!end) return [];
    const earliest = addDays(end, 1 + a.lagDays);
    const days = daysBetween(s.from, earliest);
    return days > 0 ? [{ stageId: s.id, afterId: a.id, earliest, days }] : [];
  });
}
/** Etapy, které začínají dřív, než předchozí skončí. */
export function scheduleConflicts(stages: readonly SiteStage[]): ScheduleConflict[] {
  const byId = new Map(stages.map((s) => [s.id, s]));
  return stages.flatMap((s) => conflictsOf(s, byId));
}

export interface TaskConflict {
  stageId: string;
  taskId: string;
  afterId: string;
  earliest: string;
  days: number;
}
function taskConflictsOf(
  stageId: string,
  x: SiteTask,
  byId: ReadonlyMap<string, SiteTask>,
): TaskConflict[] {
  const start = x.from || x.due;
  if (x.done || !start) return [];
  return (x.after ?? []).flatMap((a) => {
    const end = byId.get(a.id)?.due;
    if (!end) return [];
    const earliest = addDays(end, 1 + a.lagDays);
    const days = daysBetween(start, earliest);
    return days > 0 ? [{ stageId, taskId: x.id, afterId: a.id, earliest, days }] : [];
  });
}
const taskMap = (stages: readonly SiteStage[]) =>
  new Map(stages.flatMap((s) => s.tasks.map((x) => [x.id, x] as const)));
/** Nesplněné úkoly, které začínají dřív, než předchozí úkol skončí. */
export function taskConflicts(stages: readonly SiteStage[]): TaskConflict[] {
  const byId = taskMap(stages);
  return stages.flatMap((s) => s.tasks.flatMap((x) => taskConflictsOf(s.id, x, byId)));
}
/** Nesplněné úkoly, na které úkol čeká, i kvůli návaznosti nadřazeného úkolu. */
export function waitingFor(stages: readonly SiteStage[]): Map<string, SiteTask[]> {
  const byId = taskMap(stages);
  const out = new Map<string, SiteTask[]>();
  for (const s of stages)
    for (const { task, path } of taskRows(s.tasks)) {
      if (task.done) continue;
      const before = [...path, task.id]
        .flatMap((id) => byId.get(id)?.after ?? [])
        .map((a) => byId.get(a.id))
        .filter((x): x is SiteTask => !!x && !x.done);
      if (before.length) out.set(task.id, [...new Set(before)]);
    }
  return out;
}

const shiftTask = (x: SiteTask, days: number): SiteTask =>
  x.done
    ? x
    : {
        ...x,
        ...(x.from && { from: addDays(x.from, days) }),
        due: x.due && addDays(x.due, days),
      };
const shifted = (s: SiteStage, days: number): SiteStage => ({
  ...s,
  from: addDays(s.from, days),
  to: s.to && addDays(s.to, days),
  tasks: normalizeTasks(s.tasks.map((x) => shiftTask(x, days))) ?? s.tasks,
});

export interface ShiftPlan {
  stages: SiteStage[];
  /** Etapy, které se posunou celé i s úkoly. */
  moves: { stageId: string; days: number }[];
  /** Úkoly, které se posunou samy kvůli vlastní návaznosti. */
  tasks: { stageId: string; taskId: string; days: number }[];
  /** Etapy, kterým se kvůli posunutým úkolům posune konec. */
  extended: { stageId: string; days: number }[];
}
/**
 * Posune čekající etapy a nezahájené úkoly tak, aby začínaly až po předchozích. Délku zachová,
 * dřív nic neposune. Začátek probíhající a hotové etapy nebo úkolu je skutečnost, proto zůstane.
 */
export function planShift(stages: readonly SiteStage[]): ShiftPlan {
  const byId = new Map(stages.map((s) => [s.id, s]));
  const tasks = taskMap(stages);
  const out: Omit<ShiftPlan, 'stages'> = { moves: [], tasks: [], extended: [] };
  const put = (s: SiteStage) => {
    byId.set(s.id, s);
    for (const x of s.tasks) tasks.set(x.id, x);
  };
  /** Nejpozdější termín samostatně posunutých úkolů etapy. */
  const latest = new Map<string, string>();
  for (const step of scheduleOrder(stages) ?? []) {
    const s = byId.get(step.stageId)!;
    if (s.state === 'done') continue;
    if (step.taskId) {
      if (step.edge === 'end') continue;
      const x = s.tasks.find((y) => y.id === step.taskId)!;
      const by = Math.max(0, ...taskConflictsOf(s.id, x, tasks).map((c) => c.days));
      if (!by) continue;
      const branch = taskBranch(s.tasks, x.id);
      const free = new Set(
        s.tasks.filter((y) => branch.has(y.id) && !y.done && !y.progress).map((y) => y.id),
      );
      const moved = s.tasks.map((y) => (free.has(y.id) ? shiftTask(y, by) : y));
      const next = normalizeTasks(moved);
      if (!next || !free.size) continue;
      put({ ...s, tasks: next });
      out.tasks.push({ stageId: s.id, taskId: x.id, days: by });
      const ends = moved.filter((y) => free.has(y.id)).map((y) => y.due);
      latest.set(s.id, [latest.get(s.id) ?? '', ...ends].sort().at(-1)!);
      continue;
    }
    if (step.edge === 'end') {
      const end = latest.get(s.id);
      if (!end || !s.to || end <= s.to) continue;
      out.extended.push({ stageId: s.id, days: daysBetween(s.to, end) });
      byId.set(s.id, { ...s, to: end });
      continue;
    }
    if (s.state !== 'todo') continue;
    const by = Math.max(0, ...conflictsOf(s, byId).map((c) => c.days));
    if (!by) continue;
    out.moves.push({ stageId: s.id, days: by });
    put(shifted(s, by));
  }
  // výpis v pořadí etap, ne v pořadí výpočtu
  const at = new Map(stages.map((s, i) => [s.id, i]));
  const byStage = (a: { stageId: string }, b: { stageId: string }) =>
    at.get(a.stageId)! - at.get(b.stageId)!;
  return {
    stages: stages.map((s) => byId.get(s.id)!),
    moves: out.moves.sort(byStage),
    tasks: out.tasks.sort(byStage),
    extended: out.extended.sort(byStage),
  };
}

export const rescheduleStages = defineCommand<Record<string, never>>(
  'site.reschedule',
  (draft) => {
    if (!draft.siteStages?.length) throw new CommandError('Harmonogram nemá žádnou etapu');
    const { stages, moves, tasks } = planShift(draft.siteStages as SiteStage[]);
    if (moves.length || tasks.length) draft.siteStages = stages;
  },
  z.strictObject({}),
);

export interface TimelineRow {
  stage: SiteStage;
  /** Konec prošel a etapa není hotová. */
  late: boolean;
  milestones: SiteTask[];
  /** Úkoly s datem ve struktuře etapy. */
  tasks: (TaskRow & { late: boolean })[];
}
/** Rozsah časové osy a její řádky; null = žádná etapa ani milník nemá datum. */
export function timeline(
  stages: readonly SiteStage[],
  today: string,
): { start: string; end: string; rows: TimelineRow[] } | null {
  const rows = stages.map((stage) => ({
    stage,
    late: stage.state !== 'done' && !!stage.to && stage.to < today,
    milestones: stage.tasks.filter((x) => x.milestone && x.due),
    tasks: taskRows(stage.tasks)
      .filter((r) => r.task.from || r.task.due)
      .map((r) => ({ ...r, late: !r.task.done && !!r.task.due && r.task.due < today })),
  }));
  const days = rows
    .flatMap((r) => [
      r.stage.from,
      r.stage.to,
      ...r.tasks.flatMap(({ task }) => [task.from, task.due]),
    ])
    .filter((d): d is string => !!d)
    .sort();
  return days.length ? { start: days[0]!, end: days.at(-1)!, rows } : null;
}
