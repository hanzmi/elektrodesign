import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { SiteStage } from './site-stages';
import { type SiteTask, type TaskRow, normalizeTasks, taskRows } from './site-tasks';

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

/**
 * Posune čekající etapy tak, aby začínaly až po předchozích. Délku zachová, dřív nic neposune.
 * Začátek probíhající a hotové etapy je skutečnost, proto zůstane.
 */
export function planShift(stages: readonly SiteStage[]): {
  stages: SiteStage[];
  moves: { stageId: string; days: number }[];
} {
  const byId = new Map(stages.map((s) => [s.id, s]));
  const days = new Map<string, number>();
  for (const s of stageOrder(stages) ?? []) {
    if (s.state !== 'todo') continue;
    const by = Math.max(0, ...conflictsOf(s, byId).map((c) => c.days));
    if (!by) continue;
    days.set(s.id, by);
    byId.set(s.id, shifted(s, by));
  }
  return {
    stages: stages.map((s) => byId.get(s.id)!),
    moves: stages.flatMap((s) => {
      const by = days.get(s.id);
      return by ? [{ stageId: s.id, days: by }] : [];
    }),
  };
}

export const rescheduleStages = defineCommand<Record<string, never>>(
  'site.reschedule',
  (draft) => {
    if (!draft.siteStages?.length) throw new CommandError('Harmonogram nemá žádnou etapu');
    const { stages, moves } = planShift(draft.siteStages as SiteStage[]);
    if (moves.length) draft.siteStages = stages;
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
