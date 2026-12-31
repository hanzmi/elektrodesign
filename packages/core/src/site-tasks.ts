import { z } from 'zod';

/**
 * Úkoly etapy s libovolně vnořenými podúkoly. V projektu je to plochý seznam, kde podúkoly stojí
 * hned za nadřazeným úkolem. Termíny a splnění nadřazeného úkolu se počítají z podúkolů.
 */

const day = z.iso.date().or(z.literal(''));
export const TASK_PRIORITIES = ['urgent', 'important', 'medium', 'low'] as const;
export const taskSchema = z.strictObject({
  id: z.string().min(1).max(64),
  text: z.string().trim().min(1).max(300),
  /** Nadřazený úkol ve stejné etapě; bez něj je úkol přímo v etapě. */
  parentId: z.string().min(1).max(64).optional(),
  from: day.optional(),
  due: day,
  done: z.boolean(),
  /** Postup nesplněného úkolu v procentech. */
  progress: z.int().min(0).max(99).optional(),
  /** Kdo úkol udělá. */
  who: z.string().trim().max(200).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  /** Důležitý termín, ukáže se na časové ose. */
  milestone: z.boolean().optional(),
  /** Úkoly z kterékoli etapy, po kterých může začít, a odstup ve dnech. */
  after: z
    .array(z.strictObject({ id: z.string().min(1).max(64), lagDays: z.int().min(0).max(3650) }))
    .max(50)
    .optional(),
});
export type SiteTask = z.infer<typeof taskSchema>;

const childrenOf = (tasks: readonly SiteTask[]) => {
  const map = new Map<string | undefined, SiteTask[]>();
  for (const x of tasks) map.set(x.parentId, [...(map.get(x.parentId) ?? []), x]);
  return map;
};

/**
 * Seřadí podúkoly za nadřazené a dopočítá nadřazeným termíny a splnění.
 * null = dvojí číslo, neznámý nadřazený úkol, kruh nebo začátek po termínu.
 */
export function normalizeTasks(tasks: readonly SiteTask[]): SiteTask[] | null {
  if (new Set(tasks.map((x) => x.id)).size !== tasks.length) return null;
  if (tasks.some((x) => x.from && x.due && x.from > x.due)) return null;
  const children = childrenOf(tasks);
  const visit = (x: SiteTask): SiteTask[] => {
    const own = children.get(x.id);
    if (!own) return [x];
    const below = own.map(visit);
    const direct = below.map((b) => b[0]!);
    const days = direct.flatMap((c) => [c.from, c.due].filter((d): d is string => !!d)).sort();
    const parent: SiteTask = {
      ...x,
      done: direct.every((c) => c.done),
      ...(days.length && { from: days[0]!, due: days.at(-1)! }),
    };
    delete parent.progress;
    return [parent, ...below.flat()];
  };
  const out = (children.get(undefined) ?? []).flatMap(visit);
  // co se z kořene nenašlo, visí na neznámém úkolu nebo v kruhu
  return out.length === tasks.length ? out : null;
}

export interface TaskRow {
  task: SiteTask;
  /** 0 = přímo v etapě. */
  depth: number;
  /** Číslo ve struktuře, např. 2.1.3. */
  number: string;
  parent: boolean;
  /** Nadřazené úkoly od nejvyššího. */
  path: string[];
  /** Postup v procentech; u nadřazeného průměr koncových podúkolů. */
  progress: number;
}
export function taskRows(tasks: readonly SiteTask[]): TaskRow[] {
  const children = childrenOf(tasks);
  const walk = (
    x: SiteTask,
    number: string,
    path: string[],
  ): { rows: TaskRow[]; leaves: number[] } => {
    const below = (children.get(x.id) ?? []).map((c, i) =>
      walk(c, `${number}.${i + 1}`, [...path, x.id]),
    );
    const leaves = below.length
      ? below.flatMap((b) => b.leaves)
      : [x.done ? 100 : (x.progress ?? 0)];
    const progress = Math.floor(leaves.reduce((a, b) => a + b, 0) / leaves.length);
    const row = { task: x, depth: path.length, number, parent: below.length > 0, path, progress };
    return { rows: [row, ...below.flatMap((b) => b.rows)], leaves };
  };
  return (children.get(undefined) ?? []).flatMap((x, i) => walk(x, `${i + 1}`, []).rows);
}

/** Úkoly bez podúkolů; jen ty se počítají do postupu. */
export function leafTasks(tasks: readonly SiteTask[]): SiteTask[] {
  const parents = new Set(tasks.map((x) => x.parentId));
  return tasks.filter((x) => !parents.has(x.id));
}
/** Úkol a všechno pod ním. */
export function taskBranch(tasks: readonly SiteTask[], id: string): Set<string> {
  return new Set(
    taskRows(tasks)
      .filter((r) => r.task.id === id || r.path.includes(id))
      .map((r) => r.task.id),
  );
}
export const removeTask = (tasks: readonly SiteTask[], id: string): SiteTask[] => {
  const gone = taskBranch(tasks, id);
  return tasks.filter((x) => !gone.has(x.id));
};
/** Splnění nadřazeného úkolu platí pro všechny jeho podúkoly. */
export const setTaskDone = (tasks: readonly SiteTask[], id: string, done: boolean): SiteTask[] => {
  const branch = taskBranch(tasks, id);
  return tasks.map((x) => {
    if (!branch.has(x.id) || x.done === done) return x;
    const next = { ...x, done };
    delete next.progress;
    return next;
  });
};

export type TaskMove = 'in' | 'out' | 'up' | 'down';
/** Přesune úkol i s podúkoly o úroveň nebo mezi sousedy; null = tím směrem to nejde. */
export function moveTask(
  tasks: readonly SiteTask[],
  id: string,
  move: TaskMove,
): SiteTask[] | null {
  const x = tasks.find((y) => y.id === id);
  if (!x) return null;
  const near = tasks.filter((y) => y.parentId === x.parentId);
  const at = near.indexOf(x);
  const rest = tasks.filter((y) => y !== x);
  const put = (task: SiteTask, beside: SiteTask, after: boolean) => {
    const at = rest.indexOf(beside) + (after ? 1 : 0);
    return normalizeTasks([...rest.slice(0, at), task, ...rest.slice(at)]);
  };
  if (move === 'in') {
    const parent = near[at - 1];
    // na konec seznamu, tedy za jeho dosavadní podúkoly
    return parent ? normalizeTasks([...rest, { ...x, parentId: parent.id }]) : null;
  }
  if (move === 'out') {
    const parent = tasks.find((y) => y.id === x.parentId);
    if (!parent) return null;
    const next = { ...x };
    if (parent.parentId) next.parentId = parent.parentId;
    else delete next.parentId;
    return put(next, parent, true);
  }
  const beside = near[at + (move === 'up' ? -1 : 1)];
  return beside ? put(x, beside, move === 'down') : null;
}
