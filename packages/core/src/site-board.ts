import type { SiteStage } from './site-stages';
import { waitingFor } from './site-schedule';
import { type SiteTask, TASK_PRIORITIES, type TaskRow, taskRows } from './site-tasks';

/** Nástěnka: koncové úkoly všech etap ve sloupcích podle postupu, etapy, osoby nebo priority. */
export const BOARD_GROUPS = ['state', 'stage', 'who', 'priority'] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];
export const TASK_STATES = ['todo', 'active', 'done'] as const;
export type TaskState = (typeof TASK_STATES)[number];
/** Postup úkolu, který se na nástěnce přesune mezi probíhající a žádný zatím nemá. */
export const STARTED_PROGRESS = 50;

export const taskState = (x: Pick<SiteTask, 'done' | 'progress'>): TaskState =>
  x.done ? 'done' : x.progress ? 'active' : 'todo';

export interface BoardCard {
  stage: SiteStage;
  row: TaskRow;
  /** Názvy nadřazených úkolů od nejvyššího. */
  parents: string[];
  late: boolean;
  /** Nesplněné úkoly, po kterých teprve může začít. */
  waits: SiteTask[];
}
export interface BoardColumn {
  /** Stav, číslo etapy, jméno nebo priorita; prázdné = bez osoby nebo bez priority. */
  key: string;
  cards: BoardCard[];
}
const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('cs');

export function taskBoard(
  stages: readonly SiteStage[],
  by: BoardGroup,
  today: string,
): BoardColumn[] {
  const waits = waitingFor(stages);
  const cards = stages.flatMap((stage) => {
    const names = new Map(stage.tasks.map((x) => [x.id, x.text]));
    return taskRows(stage.tasks)
      .filter((r) => !r.parent)
      .map((row): BoardCard => ({
        stage,
        row,
        parents: row.path.map((id) => names.get(id)!),
        late: !row.task.done && !!row.task.due && row.task.due < today,
        waits: waits.get(row.task.id) ?? [],
      }));
  });
  // různě napsané jméno je jeden sloupec, platí první podoba
  const people = new Map<string, string>();
  for (const { row } of cards) {
    const name = row.task.who?.trim();
    if (name && !people.has(nameKey(name))) people.set(nameKey(name), name);
  }
  const keys: Record<BoardGroup, readonly string[]> = {
    state: TASK_STATES,
    stage: stages.map((s) => s.id),
    who: ['', ...[...people.values()].sort((a, b) => a.localeCompare(b, 'cs'))],
    priority: [...TASK_PRIORITIES, ''],
  };
  const keyOf = ({ stage, row: { task } }: BoardCard) =>
    by === 'state'
      ? taskState(task)
      : by === 'stage'
        ? stage.id
        : by === 'who'
          ? (people.get(nameKey(task.who ?? '')) ?? '')
          : (task.priority ?? '');
  // splněné dolů, jinak podle termínu; bez termínu za ostatní
  const rank = ({ row: { task } }: BoardCard) => `${+task.done}${task.due || '9999'}`;
  const sorted = cards.sort((a, b) => rank(a).localeCompare(rank(b)));
  return keys[by].map((key) => ({ key, cards: sorted.filter((c) => keyOf(c) === key) }));
}

function withState(x: SiteTask, state: TaskState): SiteTask {
  const { progress, ...rest } = x;
  if (state !== 'active') return { ...rest, done: state === 'done' };
  return { ...rest, done: false, progress: progress || STARTED_PROGRESS };
}
/** Etapy po přesunu karty do jiného sloupce; null = úkol nebo sloupec neexistuje. */
export function moveCard(
  stages: readonly SiteStage[],
  by: BoardGroup,
  taskId: string,
  key: string,
): SiteStage[] | null {
  const from = stages.find((s) => s.tasks.some((x) => x.id === taskId));
  const task = from?.tasks.find((x) => x.id === taskId);
  if (!from || !task || from.tasks.some((x) => x.parentId === taskId)) return null;
  const change = (next: SiteTask) =>
    stages.map((s) =>
      s === from ? { ...s, tasks: s.tasks.map((x) => (x === task ? next : x)) } : s,
    );
  if (by === 'state') {
    const state = TASK_STATES.find((k) => k === key);
    return state ? change(withState(task, state)) : null;
  }
  if (by === 'who') {
    const { who, ...rest } = task;
    void who;
    return change(key ? { ...rest, who: key } : rest);
  }
  if (by === 'priority') {
    const { priority, ...rest } = task;
    void priority;
    const next = TASK_PRIORITIES.find((k) => k === key);
    return next || !key ? change(next ? { ...rest, priority: next } : rest) : null;
  }
  if (!stages.some((s) => s.id === key)) return null;
  if (from.id === key) return [...stages];
  // v jiné etapě nadřazený úkol není, karta je tam přímo v etapě
  const { parentId, ...alone } = task;
  void parentId;
  return stages.map((s) =>
    s === from
      ? { ...s, tasks: s.tasks.filter((x) => x !== task) }
      : s.id === key
        ? { ...s, tasks: [...s.tasks, alone] }
        : s,
  );
}
