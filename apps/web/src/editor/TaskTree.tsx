import {
  type SiteStage,
  type SiteTask,
  TASK_PRIORITIES,
  type TaskMove,
  type TaskRow,
  moveTask,
  removeTask,
  setTaskDone,
  taskBranch,
  taskRows,
  waitingFor,
} from '@ed/core';
import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ids } from '../store';
import { Action } from '../ui/controls';
import { NameField } from './Contacts';
import { today } from './DiaryForm';
import { Check, Choice, Num, Rows, Text } from './diaryRows';
import { shortDay } from './siteText';

/** Otevřený úkol. S `add` se píše nový podúkol, bez `taskId` nový úkol přímo v etapě. */
export interface ActiveTask {
  stageId: string;
  taskId: string | null;
  add: boolean;
}

const MOVES: readonly TaskMove[] = ['out', 'in', 'up', 'down'];
const KEYS: Record<string, TaskMove> = {
  ArrowRight: 'in',
  ArrowLeft: 'out',
  ArrowUp: 'up',
  ArrowDown: 'down',
};
type After = NonNullable<SiteTask['after']>[number];
const depth = (n: number) => ({ '--depth': n }) as CSSProperties;

/** Úkoly etapy jako rozbalovací struktura s podúkoly v libovolné hloubce. */
export function TaskTree({
  stage,
  stages,
  active,
  onActivate,
  onDirty,
  onChange,
}: {
  stage: SiteStage;
  /** Všechny etapy; úkol může navazovat i na úkol z jiné. */
  stages: readonly SiteStage[];
  active: ActiveTask | null;
  /** S `saved` je změna uložená, na zahození se neptat. */
  onActivate: (next: ActiveTask | null, saved?: boolean) => void;
  onDirty: (dirty: boolean) => void;
  /** Uloží úkoly etapy; false = změna se odmítla. */
  onChange: (tasks: SiteTask[]) => boolean;
}) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLUListElement>(null);
  const rows = taskRows(stage.tasks);
  const waits = waitingFor(stages);
  const opened = rows.find((r) => r.task.id === active?.taskId);
  // otevřený úkol je vidět, i když je nadřazený sbalený
  const shown = rows.filter(
    (r) => !r.path.some((id) => closed.has(id) && !opened?.path.includes(id)),
  );
  const open = (taskId: string | null, add = false) =>
    onActivate({ stageId: stage.id, taskId, add });
  const toggle = (id: string) =>
    setClosed((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const move = (id: string, way: TaskMove) => {
    const tasks = moveTask(stage.tasks, id, way);
    if (!tasks || !onChange(tasks)) return false;
    // nový nadřazený úkol nesmí přesunutý řádek schovat
    const parent = tasks.find((x) => x.id === id)?.parentId;
    if (parent && closed.has(parent)) toggle(parent);
    return true;
  };
  const focusRow = (id: string) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-task-id="${id}"]`)?.focus(),
    );
  const onKey = (e: KeyboardEvent, id: string) => {
    const way = KEYS[e.key];
    if (!way || !e.altKey || !e.shiftKey) return;
    e.preventDefault();
    // přesunutý řádek by jinak ztratil fokus
    if (move(id, way)) focusRow(id);
  };
  const adding = active?.add && (!active.taskId || opened) ? active : null;
  // nový podúkol se píše za poslední řádek větve
  const branch = adding?.taskId ? taskBranch(stage.tasks, adding.taskId) : null;
  const lastId = branch && shown.filter((r) => branch.has(r.task.id)).at(-1)?.task.id;
  const newTask = adding && (
    <NewTask
      key={adding.taskId ?? ''}
      label={opened ? t('task.newSub', { name: opened.task.text }) : t('task.newName')}
      level={opened ? opened.depth + 1 : 0}
      onDirty={onDirty}
      onClose={() => onActivate(null)}
      onAdd={(text) =>
        onChange([
          ...stage.tasks,
          {
            id: ids.next(),
            text,
            due: '',
            done: false,
            ...(adding.taskId && { parentId: adding.taskId }),
          },
        ])
      }
    />
  );
  return (
    <>
      <ul className="task-tree" aria-label={t('task.list', { name: stage.name })} ref={list}>
        {shown.map((r) => {
          const { task: x } = r;
          const on = active?.taskId === x.id && !active.add;
          const info = [
            r.parent || x.progress ? `${r.progress} %` : '',
            x.who,
            (x.from || x.due) &&
              `${x.from && x.from !== x.due ? `${shortDay(x.from)} – ` : ''}${x.due ? shortDay(x.due) : '…'}`,
            x.priority && t(`task.priorities.${x.priority}`),
            !x.done && x.due && x.due < today() && t('overview.late'),
            waits.has(x.id) &&
              t('task.waits', {
                names: waits
                  .get(x.id)!
                  .map((w) => w.text)
                  .join(', '),
              }),
          ].filter(Boolean);
          return (
            <li key={x.id} data-done={x.done || undefined} data-parent={r.parent || undefined}>
              <div className="task-row" style={depth(r.depth)}>
                {r.parent ? (
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-expanded={!closed.has(x.id)}
                    aria-label={t('task.toggle', { name: x.text })}
                    onClick={() => toggle(x.id)}
                  >
                    {closed.has(x.id) ? '▸' : '▾'}
                  </button>
                ) : (
                  <i className="tree-toggle" />
                )}
                <input
                  type="checkbox"
                  aria-label={t('task.doneOf', { name: x.text })}
                  checked={x.done}
                  onChange={(e) => onChange(setTaskDone(stage.tasks, x.id, e.target.checked))}
                />
                <button
                  type="button"
                  className="task-name"
                  data-task-id={x.id}
                  aria-expanded={on}
                  aria-keyshortcuts="Alt+Shift+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
                  onKeyDown={(e) => onKey(e, x.id)}
                  onClick={() => (on ? onActivate(null) : open(x.id))}
                >
                  <span>
                    {r.number} {x.milestone && '◆ '}
                    <b>{x.text}</b>
                  </span>
                  {info.length > 0 && <small>{info.join(' · ')}</small>}
                </button>
                <Action
                  small
                  kind="quiet"
                  aria-label={t('task.addSubTo', { name: x.text })}
                  onClick={() => open(x.id, true)}
                >
                  {t('task.addSub')}
                </Action>
              </div>
              {on && (
                <TaskForm
                  key={x.id}
                  row={r}
                  before={linkable(stages, stage, r)}
                  computed={stage.tasks.some((y) => y.parentId === x.id && (y.from || y.due))}
                  onDirty={onDirty}
                  onSave={(next) => {
                    if (!onChange(stage.tasks.map((y) => (y.id === x.id ? next : y)))) return;
                    onActivate(null, true);
                    focusRow(x.id);
                  }}
                  onClose={() => onActivate(null)}
                  canMove={(way) => !!moveTask(stage.tasks, x.id, way)}
                  onMove={(way) => move(x.id, way)}
                  onRemove={() => {
                    const n = taskBranch(stage.tasks, x.id).size - 1;
                    const ask = n
                      ? t('task.removeBranchAsk', { name: x.text, n })
                      : t('task.removeAsk', { name: x.text });
                    if (window.confirm(ask) && onChange(removeTask(stage.tasks, x.id)))
                      onActivate(null, true);
                  }}
                />
              )}
              {lastId === x.id && newTask}
            </li>
          );
        })}
        {adding && !adding.taskId && <li>{newTask}</li>}
      </ul>
      {!(adding && !adding.taskId) && (
        <Action small kind="quiet" onClick={() => open(null, true)}>
          {t('task.add')}
        </Action>
      )}
    </>
  );
}

/** Zápis nových úkolů: Enter uloží a nechá pole pro další. */
function NewTask({
  label,
  level,
  onAdd,
  onDirty,
  onClose,
}: {
  label: string;
  level: number;
  onAdd: (text: string) => boolean;
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <form
      className="task-new task-row"
      style={depth(level)}
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || !onAdd(text.trim())) return;
        setText('');
        onDirty(false);
      }}
    >
      <input
        autoFocus
        aria-label={label}
        placeholder={label}
        maxLength={300}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onDirty(!!e.target.value.trim());
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      />
      <Action small type="submit">
        {t('task.create')}
      </Action>
      <Action small kind="quiet" onClick={onClose}>
        {t('task.close')}
      </Action>
    </form>
  );
}

/** Úkoly, na které jde navázat: všechny kromě vlastní větve a nadřazených. */
function linkable(stages: readonly SiteStage[], stage: SiteStage, row: TaskRow) {
  const own = new Set([...taskBranch(stage.tasks, row.task.id), ...row.path]);
  return stages.flatMap((s) =>
    taskRows(s.tasks)
      .filter((r) => !own.has(r.task.id))
      .map((r) => [r.task.id, `${s.name} · ${r.number} ${r.task.text}`] as const),
  );
}

function TaskForm({
  row,
  before,
  computed,
  onSave,
  onDirty,
  onClose,
  canMove,
  onMove,
  onRemove,
}: {
  row: TaskRow;
  /** Úkoly, po kterých může začít: číslo a název s etapou. */
  before: readonly (readonly [string, string])[];
  /** Termíny určují podúkoly. */
  computed: boolean;
  onSave: (task: SiteTask) => void;
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
  canMove: (way: TaskMove) => boolean;
  onMove: (way: TaskMove) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [c, setC] = useState<Partial<SiteTask>>({});
  const v = { ...row.task, ...c };
  const set = (next: Partial<SiteTask>) => {
    setC((old) => ({ ...old, ...next }));
    onDirty(true);
  };
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <form
      ref={form}
      className="task-form"
      style={depth(row.depth)}
      onSubmit={(e) => {
        e.preventDefault();
        // prázdné nepovinné údaje se neukládají
        const { from, who, priority, progress, milestone, after, ...rest } = v;
        const links = after?.filter((a) => before.some(([id]) => id === a.id));
        onSave({
          ...rest,
          ...(from && { from }),
          ...(who?.trim() && { who }),
          ...(priority && { priority }),
          ...(progress && !rest.done && { progress }),
          ...(milestone && { milestone }),
          ...(links?.length && { after: links }),
        });
      }}
    >
      <div className="diary-line">
        <Text
          wide
          required
          label={t('task.name')}
          value={v.text}
          onChange={(text) => set({ text })}
        />
        <NameField
          label={t('task.who')}
          maxLength={200}
          value={v.who ?? ''}
          onChange={(who) => set({ who })}
        />
        <Choice
          label={t('task.priority')}
          value={v.priority ?? ''}
          options={[
            ['', t('task.noPriority')],
            ...TASK_PRIORITIES.map((k) => [k, t(`task.priorities.${k}`)] as const),
          ]}
          onChange={(k) => set({ priority: k || undefined })}
        />
        {!computed && (
          <>
            <Text
              label={t('task.from')}
              type="date"
              value={v.from ?? ''}
              onChange={(from) => set({ from })}
            />
            <Text
              label={t('task.due')}
              type="date"
              value={v.due}
              onChange={(due) => set({ due })}
            />
          </>
        )}
        {!row.parent && (
          <Num
            label={t('task.progress')}
            max={100}
            value={v.done ? 100 : (v.progress ?? 0)}
            onChange={(n) => {
              const at = Math.round(n ?? 0);
              set(at === 100 ? { done: true, progress: undefined } : { done: false, progress: at });
            }}
          />
        )}
        <Check
          label={t('timeline.milestone')}
          checked={!!v.milestone}
          onChange={(milestone) => set({ milestone })}
        />
      </div>
      {row.parent && <small>{t('task.computed')}</small>}
      {(before.length > 0 || !!v.after?.length) && (
        <Rows<After>
          label={t('task.after')}
          add={t('task.addAfter')}
          items={v.after ?? []}
          blank={() => ({ lagDays: 0 })}
          onChange={(after) => set({ after })}
        >
          {(a, change) => (
            <>
              <Choice<string>
                label={t('task.afterTask')}
                value={before.some(([id]) => id === a.id) ? a.id : ''}
                options={[['', t('task.pick')], ...before]}
                onChange={(id) => change({ id })}
              />
              <Num
                label={t('stage.lag')}
                value={a.lagDays}
                max={3650}
                onChange={(n) => change({ lagDays: Math.round(n ?? 0) })}
              />
            </>
          )}
        </Rows>
      )}
      <div className="task-moves" role="group" aria-label={t('task.move')}>
        {MOVES.map((way) => (
          <Action
            key={way}
            small
            hint={t('task.moveHint')}
            reason={canMove(way) ? undefined : t(`task.blocked.${way}`)}
            onClick={() => onMove(way)}
          >
            {t(`task.moves.${way}`)}
          </Action>
        ))}
        <Action small kind="danger" onClick={onRemove}>
          {t('action.delete')}
        </Action>
      </div>
      <div className="diary-quick">
        <button type="submit" className="primary">
          {t('task.save')}
        </button>
        <button type="button" onClick={onClose}>
          {t('task.close')}
        </button>
      </div>
    </form>
  );
}
