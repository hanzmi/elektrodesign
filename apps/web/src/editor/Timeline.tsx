import {
  type SiteStage,
  addDays,
  daysBetween,
  planShift,
  rescheduleStages,
  scheduleConflicts,
  taskConflicts,
  timeline,
} from '@ed/core';
import { type CSSProperties, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Action, Notice, Switcher } from '../ui/controls';
import { today } from './DiaryForm';
import { shortDay } from './siteText';
import './timeline.css';

/** Pixely na den. */
const SCALES = { months: 4, weeks: 14 } as const;
const ROW = 44;
const HEAD = 36;

/** Etapy na časové ose s návazností, milníky a dneškem. */
export function Timeline({
  stages,
  onEdit,
  onTask,
  onShift,
}: {
  stages: readonly SiteStage[];
  onEdit: (s: SiteStage) => void;
  onTask: (stageId: string, taskId: string) => void;
  onShift: (command: ReturnType<typeof rescheduleStages>) => void;
}) {
  const { t } = useTranslation();
  const now = today();
  const data = timeline(stages, now);
  const [picked, pick] = useState<keyof typeof SCALES | null>(null);
  /** Rozbalené etapy a sbalené nadřazené úkoly. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setToggled((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  if (!data) return stages.length ? <p>{t('timeline.empty')}</p> : null;
  const zoom = picked ?? (daysBetween(data.start, data.end) > 90 ? 'months' : 'weeks');
  const px = SCALES[zoom];
  const start = data.start.slice(0, 8) + '01';
  const days = daysBetween(start, data.end) + 1 + Math.ceil(160 / px);
  const x = (day: string) => daysBetween(start, day) * px;
  const months: string[] = [];
  for (let m = start; x(m) < days * px; m = addDays(m, 32).slice(0, 8) + '01') months.push(m);
  const mondays =
    zoom === 'weeks'
      ? Array.from({ length: days }, (_, i) => addDays(start, i)).filter(
          (d) => new Date(d + 'T00:00:00Z').getUTCDay() === 1,
        )
      : [];
  const name = (id: string) => stages.find((s) => s.id === id)?.name ?? '';
  const conflicts = scheduleConflicts(stages);
  const taskIssues = taskConflicts(stages);
  const plan = planShift(stages);
  const taskName = (id: string) =>
    stages.flatMap((s) => s.tasks).find((x) => x.id === id)?.text ?? '';
  const changes = [
    ...plan.moves.map((m) => t('timeline.move', { name: name(m.stageId), count: m.days })),
    ...plan.tasks.map((m) => t('timeline.move', { name: taskName(m.taskId), count: m.days })),
    ...plan.extended.map((m) => t('timeline.extend', { name: name(m.stageId), count: m.days })),
  ];
  const span = (s: { from?: string | undefined; to: string }) => {
    const from = s.from || s.to,
      to = s.to || from;
    return from ? { left: x(from), width: (daysBetween(from, to) + 1) * px } : null;
  };
  const lines = data.rows.flatMap((r) => [
    { ...r, task: null },
    ...(toggled.has(r.stage.id) ? r.tasks : [])
      .filter((x) => !x.path.some((id) => toggled.has(id)))
      .map((x) => ({ ...r, task: x })),
  ]);
  const height = HEAD + lines.length * ROW;
  const lineOf = (id: string) => lines.findIndex((l) => !l.task && l.stage.id === id);
  const taskLine = (id: string) => lines.findIndex((l) => l.task?.task.id === id);
  /** Návaznosti mezi viditelnými řádky; etapa na etapu, úkol na úkol. */
  const links = lines.flatMap(({ stage, task }, row) =>
    task
      ? (task.task.after ?? []).map((a) => {
          const from = taskLine(a.id);
          const x = lines[from]?.task?.task;
          return {
            key: `${task.task.id} ${a.id}`,
            row,
            from,
            before: x?.due ? span({ from: x.from, to: x.due }) : null,
            own: span({ from: task.task.from, to: task.task.due }),
            bad: taskIssues.some((c) => c.taskId === task.task.id && c.afterId === a.id),
          };
        })
      : (stage.after ?? []).map((a) => {
          const from = lineOf(a.id);
          const x = lines[from]?.stage;
          return {
            key: `${stage.id} ${a.id}`,
            row,
            from,
            before: x?.to ? span(x) : null,
            own: stage.from ? span(stage) : null,
            bad: conflicts.some((c) => c.stageId === stage.id && c.afterId === a.id),
          };
        }),
  );
  const arrows = links.flatMap(({ key, row, from, before, own, bad }) => {
    if (!before || !own) return [];
    const x1 = before.left + before.width,
      y1 = HEAD + from * ROW + ROW / 2,
      x2 = own.left,
      y2 = HEAD + row * ROW + ROW / 2;
    const down = y2 > y1 ? 1 : -1;
    // dost místa: svisle hned za koncem; jinak obejít mezi řádky
    const path =
      x2 - x1 >= 12
        ? `M${x1} ${y1}H${x1 + 6}V${y2}H${x2 - 1}`
        : `M${x1} ${y1}h6V${y1 + (down * ROW) / 2}H${x2 - 10}V${y2}H${x2 - 1}`;
    return [{ key, path, tip: `M${x2 - 6} ${y2 - 4}l6 4l-6 4z`, bad }];
  });
  return (
    <section className="timeline" aria-label={t('timeline.title')}>
      <div className="diary-bar">
        <Switcher
          label={t('timeline.scale')}
          value={zoom}
          options={(['months', 'weeks'] as const).map((k) => [k, t(`timeline.${k}`)] as const)}
          onChange={pick}
        />
      </div>
      {conflicts.length + taskIssues.length > 0 && (
        <Notice kind="warning">
          <ul className="timeline-conflicts">
            {conflicts.map((c) => (
              <li key={c.stageId + c.afterId}>
                {t('timeline.conflict', {
                  name: name(c.stageId),
                  before: name(c.afterId),
                  date: shortDay(c.earliest),
                })}
              </li>
            ))}
            {taskIssues.map((c) => (
              <li key={c.taskId + c.afterId}>
                {t('timeline.taskConflict', {
                  name: taskName(c.taskId),
                  before: taskName(c.afterId),
                  date: shortDay(c.earliest),
                })}
              </li>
            ))}
          </ul>
          {changes.length > 0 ? (
            <>
              <p>
                {t('timeline.moves')} {changes.join(', ')}.
              </p>
              <Action small onClick={() => onShift(rescheduleStages({}))}>
                {t('timeline.shift')}
              </Action>
            </>
          ) : (
            <p>{t('timeline.fixed')}</p>
          )}
        </Notice>
      )}
      <div className="timeline-scroll" tabIndex={0} role="group" aria-label={t('timeline.title')}>
        <div className="timeline-names">
          <div style={{ height: HEAD }} />
          {lines.map(({ stage, tasks, task }) => {
            const id = task ? task.task.id : stage.id;
            const label = task ? task.task.text : stage.name;
            const open = toggled.has(id) !== !!task;
            return (
              <div
                key={id}
                data-task={task ? '' : undefined}
                style={{ height: ROW, '--depth': task ? task.depth + 1 : 0 } as CSSProperties}
              >
                {(task ? task.parent : tasks.length > 0) ? (
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-expanded={open}
                    aria-label={t('task.toggle', { name: label })}
                    onClick={() => toggle(id)}
                  >
                    {open ? '▾' : '▸'}
                  </button>
                ) : (
                  <i className="tree-toggle" />
                )}
                <span title={label}>{label}</span>
              </div>
            );
          })}
        </div>
        <div className="timeline-plot" style={{ width: days * px, height }}>
          {months.map((m) => (
            <div key={m} className="timeline-month" style={{ left: x(m) }}>
              {new Date(m + 'T12:00').toLocaleDateString('cs-CZ', {
                month: zoom === 'weeks' ? 'long' : 'numeric',
                year: 'numeric',
              })}
            </div>
          ))}
          {mondays.map((d) => (
            <div key={d} className="timeline-week" style={{ left: x(d) }}>
              {Number(d.slice(8))}.
            </div>
          ))}
          {now >= start && x(now) < days * px && (
            <div className="timeline-today" style={{ left: x(now) + px / 2 }}>
              <span>{t('timeline.today')}</span>
            </div>
          )}
          <svg width={days * px} height={height} aria-hidden>
            {arrows.map((a) => (
              <g key={a.key} className={a.bad ? 'bad' : undefined}>
                <path d={a.path} fill="none" />
                <path d={a.tip} className="tip" />
              </g>
            ))}
          </svg>
          {lines.map(({ stage: s, late, milestones, task: line }, row) => {
            const top = { top: HEAD + row * ROW, height: ROW };
            if (line) {
              const { task: job, progress, parent } = line;
              const point = !!job.milestone && !parent;
              const text = [
                `${line.number} ${job.text}`,
                `${job.from ? `${shortDay(job.from)} – ` : ''}${job.due ? shortDay(job.due) : '…'}`,
                `${progress} %`,
                job.who,
                line.late && t('overview.late'),
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <div key={job.id} className="timeline-row" style={top}>
                  <button
                    type="button"
                    className="timeline-bar"
                    data-kind={point ? 'milestone' : parent ? 'summary' : 'task'}
                    data-state={line.late ? 'late' : job.done ? 'done' : 'todo'}
                    aria-label={text}
                    title={text}
                    style={
                      point
                        ? { left: x(job.due || job.from!) + px / 2 - 7 }
                        : span({ from: job.from, to: job.due })!
                    }
                    onClick={() => onTask(s.id, job.id)}
                  >
                    {!point && <i style={{ width: `${progress}%` }} />}
                  </button>
                </div>
              );
            }
            const bar = span(s);
            const text = [
              s.name,
              t(`stage.state.${s.state}`),
              s.from || s.to
                ? `${s.from ? shortDay(s.from) : '…'} – ${s.to ? shortDay(s.to) : '…'}`
                : '',
              late && t('overview.late'),
              ...(s.after ?? []).map((a) => t('timeline.after', { name: name(a.id) })),
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <div key={s.id} className="timeline-row" style={top}>
                {bar && (
                  <button
                    type="button"
                    className="timeline-bar"
                    data-state={late ? 'late' : s.state}
                    aria-label={text}
                    title={text}
                    style={{ left: bar.left, width: bar.width }}
                    onClick={() => onEdit(s)}
                  />
                )}
                {(toggled.has(s.id) ? [] : milestones).map((m) => {
                  const label = `${t('timeline.milestone')}: ${m.text} · ${shortDay(m.due)}`;
                  return (
                    <span
                      key={m.id}
                      role="img"
                      aria-label={label}
                      title={label}
                      className="timeline-milestone"
                      data-done={m.done || undefined}
                      style={{ left: x(m.due) + px / 2 }}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <small>{t('timeline.legend')}</small>
    </section>
  );
}
