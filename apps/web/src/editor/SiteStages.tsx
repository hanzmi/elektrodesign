import {
  STAGE_PRESET,
  type SiteStage,
  type StageSummary,
  currentStage,
  saveStages,
  stageSummaries,
} from '@ed/core';
import { invoiceNet } from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCanSee } from '../access';
import { ids, useProjectStore } from '../store';
import { attempt } from './attempt';
import { type ActiveTask, TaskTree } from './TaskTree';
import { Timeline } from './Timeline';
import { SiteDocs } from './SiteDocs';
import { Choice, Num, Rows, Text } from './diaryRows';
import { money } from './InvoiceBudget';
import { Action, Switcher } from '../ui/controls';
import { TaskBoard } from './TaskBoard';

const blank = (name: string): SiteStage => ({
  id: ids.next(),
  name,
  state: 'todo',
  from: '',
  to: '',
  budgetCents: null,
  note: '',
  tasks: [],
  docs: [],
});
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('cs-CZ');

type After = NonNullable<SiteStage['after']>[number];

/** Průvodce stavbou: etapy, jejich úkoly, dokumenty a postup. S `newTask` rovnou nabídne nový úkol v aktuální etapě. */
export function SiteStages({
  newTask,
  onDirty,
}: {
  newTask: boolean;
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [editing, setEditing] = useState<SiteStage | null>(null);
  /** Úkol s otevřenými podrobnostmi, nebo místo, kam se píše nový. */
  const [active, setActive] = useState<ActiveTask | null>(() => {
    const now = newTask ? currentStage(p) : null;
    return now && { stageId: now.id, taskId: null, add: true };
  });
  const [draft, setDraft] = useState(false);
  const [view, setView] = useState<'list' | 'board'>('list');
  const mark = (on: boolean) => {
    setDraft(on);
    onDirty(on);
  };
  /** Rozepsaný úkol se bez dotazu nezahodí. */
  const leave = () => {
    if (draft && !window.confirm(t('task.leave'))) return false;
    mark(false);
    return true;
  };
  const activate = (next: ActiveTask | null, saved = false) => {
    if (saved) mark(false);
    if (saved || leave()) setActive(next);
  };
  const edit = (s: SiteStage | null) => {
    if (!leave()) return;
    setActive(null);
    setEditing(s);
  };
  const [error, setError] = useState('');
  const list = p.siteStages ?? [];
  const { stages, sharedBillIds } = stageSummaries(p);
  const save = (next: SiteStage[]) => {
    const problem = attempt(saveStages({ stages: next }));
    setError(problem ?? '');
    return !problem;
  };
  const change = (s: SiteStage) =>
    save(list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s]);
  const move = (at: number, by: number) => {
    const next = [...list];
    next.splice(at + by, 0, ...next.splice(at, 1));
    save(next);
  };
  const spent = (s: StageSummary) =>
    (p.invoices ?? [])
      .filter((i) => s.billIds.includes(i.id))
      .reduce((n, i) => n + invoiceNet(p, i).net, 0);
  if (editing)
    return (
      <StageForm
        value={editing}
        others={list.filter((s) => s.id !== editing.id)}
        error={error}
        onSave={(s) => {
          if (!change(s)) return;
          onDirty(false);
          setEditing(null);
        }}
        onDirty={onDirty}
        onBack={() => {
          setError('');
          onDirty(false);
          setEditing(null);
        }}
      />
    );
  return (
    <>
      <div className="diary-quick">
        <button className="primary" onClick={() => edit(blank(''))}>
          {t('stage.add')}
        </button>
        {!list.length && (
          <button onClick={() => save(STAGE_PRESET.map((k) => blank(t(`stage.preset.${k}`))))}>
            {t('stage.fill')}
          </button>
        )}
      </div>
      {list.length > 0 && (
        <div className="diary-bar">
          <Switcher
            label={t('board.view')}
            value={view}
            options={(['list', 'board'] as const).map((k) => [k, t(`board.views.${k}`)] as const)}
            onChange={(next) => {
              if (!leave()) return;
              setActive(null);
              setView(next);
            }}
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {view === 'board' && list.length > 0 && (
        <TaskBoard
          stages={list}
          onSave={save}
          onOpen={(stageId, taskId) => {
            setView('list');
            activate({ stageId, taskId, add: false });
          }}
        />
      )}
      {!list.length && <p>{t('stage.none')}</p>}
      {view === 'list' && (
        <Timeline
          stages={list}
          onEdit={edit}
          onTask={(stageId, taskId) => activate({ stageId, taskId, add: false })}
          onShift={(command) => setError(attempt(command) ?? '')}
        />
      )}
      {view === 'list' &&
        stages.map((s, at) => (
          <article key={s.stage.id}>
            <div className="diary-bar">
              <strong>
                {s.stage.name} · {t(`stage.state.${s.stage.state}`)}
              </strong>
              <div>
                <button
                  disabled={!at}
                  aria-label={t('stage.up', { name: s.stage.name })}
                  onClick={() => move(at, -1)}
                >
                  ↑
                </button>{' '}
                <button
                  disabled={at === list.length - 1}
                  aria-label={t('stage.down', { name: s.stage.name })}
                  onClick={() => move(at, 1)}
                >
                  ↓
                </button>{' '}
                <button onClick={() => edit(s.stage)}>{t('inspection.edit')}</button>{' '}
                <Action
                  kind="danger"
                  onClick={() => {
                    if (window.confirm(t('stage.removeAsk', { name: s.stage.name })))
                      save(list.filter((x) => x.id !== s.stage.id));
                  }}
                >
                  {t('action.delete')}
                </Action>
              </div>
            </div>
            <small>
              {[
                (s.stage.from || s.stage.to) &&
                  `${s.stage.from ? shortDay(s.stage.from) : '…'} – ${s.stage.to ? shortDay(s.stage.to) : '…'}`,
                t('stage.tasks', { done: s.done, total: s.total }),
                t('stage.records', { entries: s.entries, photos: s.photos }),
                s.ownHours > 0 && `${s.ownHours.toLocaleString('cs-CZ')} h`,
                `${t('stage.spent')} ${money(spent(s))}` +
                  (s.stage.budgetCents === null ? '' : ` / ${money(s.stage.budgetCents)}`),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {s.stage.note && <p style={{ whiteSpace: 'pre-wrap' }}>{s.stage.note}</p>}
            <TaskTree
              stage={s.stage}
              stages={list}
              active={active?.stageId === s.stage.id ? active : null}
              onActivate={activate}
              onDirty={mark}
              onChange={(tasks) => change({ ...s.stage, tasks })}
            />
            {s.stage.docs.map((d) => (
              <div key={d.id}>
                {d.name}
                {/^https:\/\//.test(d.where) ? (
                  <>
                    {' '}
                    <a href={d.where} target="_blank" rel="noopener noreferrer">
                      {t('site.openDoc')}
                    </a>
                  </>
                ) : (
                  d.where && `: ${d.where}`
                )}
              </div>
            ))}
          </article>
        ))}
      {sharedBillIds.length > 0 && (
        <p className="diary-missing">{t('stage.shared', { n: sharedBillIds.length })}</p>
      )}
    </>
  );
}

function StageForm({
  value,
  others,
  error,
  onSave,
  onDirty,
  onBack,
}: {
  value: SiteStage;
  /** Etapy, na které může navázat. */
  others: readonly SiteStage[];
  error: string;
  onSave: (s: SiteStage) => void;
  onDirty: (dirty: boolean) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const seesMoney = useCanSee('money');
  const [v, setV] = useState(value);
  const set = (c: Partial<SiteStage>) => {
    setV((old) => ({ ...old, ...c }));
    onDirty(true);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // nevybraný řádek návaznosti se neukládá
        const after = v.after?.filter((a) => others.some((s) => s.id === a.id));
        onSave({ ...v, after });
      }}
    >
      <div className="diary-line">
        <Text label={t('stage.name')} required value={v.name} onChange={(name) => set({ name })} />
        <Choice
          label={t('stage.stateLabel')}
          value={v.state}
          options={(['todo', 'active', 'done'] as const).map((k) => [k, t(`stage.state.${k}`)])}
          onChange={(state) => set({ state })}
        />
        <Text
          label={t('stage.from')}
          type="date"
          value={v.from}
          onChange={(from) => set({ from })}
        />
        <Text label={t('stage.to')} type="date" value={v.to} onChange={(to) => set({ to })} />
        {seesMoney && (
          <Num
            label={t('stage.budget')}
            value={v.budgetCents === null ? null : v.budgetCents / 100}
            onChange={(n) => set({ budgetCents: n === null ? null : Math.round(n * 100) })}
          />
        )}
      </div>
      {others.length > 0 && (
        <Rows<After>
          label={t('stage.after')}
          add={t('stage.addAfter')}
          items={v.after ?? []}
          blank={() => ({ lagDays: 0 })}
          onChange={(after) => set({ after })}
        >
          {(a, change) => (
            <>
              <Choice
                label={t('stage.afterStage')}
                value={others.some((s) => s.id === a.id) ? a.id : ''}
                options={[['', t('stage.pick')], ...others.map((s) => [s.id, s.name] as const)]}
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
      <SiteDocs docs={v.docs} onChange={(docs) => set({ docs })} />
      <label>
        {t('stage.note')}
        <textarea
          rows={3}
          maxLength={4000}
          value={v.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary">
          {t('stage.save')}
        </button>
        <button type="button" onClick={onBack}>
          {t('inspection.back')}
        </button>
      </div>
    </form>
  );
}
