import { type BuildPart, type BuildPlan, type Project, buildPlanOf, saveBuildPlan } from '@ed/core';
import {
  type BuildAmount,
  type BuildMoment,
  type BuildTimeline,
  type BuildView,
  patchPart,
} from '@ed/electrical';
import type { VisualPatch } from '@ed/geometry';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openArea } from '../navigate';
import { useProjectStore } from '../store';
import { useEnabled } from '../professions';
import { SelectField } from './fields';
import { useVisualState } from './visual-state';

const BuildPlanDialog = lazy(() =>
  import('./BuildPlanDialog').then((m) => ({ default: m.BuildPlanDialog })),
);
/** Jak dlouho při přehrávání stojí jeden krok. */
const STEP_MS = 1500;
/** Co jde dočasně odkrýt, aby bylo vidět pod to. */
const COVERS: readonly BuildPart[] = [
  ...(['terrain', 'gravel', 'slab', 'walls', 'floors', 'roof', 'finishing'] as const),
];
const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });
const amounts = (a: BuildAmount) => ({
  ...{ pieces: num(a.pieces), length: num(a.lengthM), volume: num(a.volumeM3) },
});
const date = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('cs-CZ');
/** Dny, kdy se něco změní. */
const daysOf = (t: BuildTimeline) =>
  [...new Set(t.rows.flatMap((r) => [r.from, r.to]).filter((x) => x !== null))].sort();

/** Přeřadí jeden prvek; null = zase podle jeho části. */
function withMove(plan: BuildPlan, part: BuildPart, id: string, stepId: string | null): BuildPlan {
  const moves = plan.moves.filter((m) => m.part !== part || m.id !== id);
  return { ...plan, moves: stepId ? [...moves, { id, part, stepId }] : moves };
}
function withPart(plan: BuildPlan, part: BuildPart, stepId: string): BuildPlan {
  return {
    ...plan,
    steps: plan.steps.map((s) => (s.id === stepId ? { ...s, parts: [...s.parts, part] } : s)),
  };
}

/** Domů ve 3D po krocích. Posun v čase je jen stav pohledu, do projektu píše až úprava postupu. */
export function BuildPanel({
  project: p,
  timeline: t7,
  view: now,
  patch,
}: {
  project: Project;
  /** null = pohled je vypnutý a nic se nepočítá. */
  timeline: BuildTimeline | null;
  view: BuildView | null;
  patch: VisualPatch | null;
}) {
  const { t } = useTranslation();
  const { build, set } = useVisualState();
  const dispatch = useProjectStore((s) => s.dispatch);
  const site = useEnabled('site');
  const [playing, play] = useState(false);
  const [editing, edit] = useState(false);
  const days = t7 ? daysOf(t7) : [];
  const last = (t7?.rows.length ?? 0) - 1;
  const go = (at: BuildMoment) => set({ build: { at, lifted: build?.lifted ?? [] } });
  const at = build?.at;
  /** Poloha posuvníku: pořadí kroku, nebo pořadí dne. */
  const position =
    !at || at.kind === 'actual' ? 0 : at.kind === 'step' ? at.index : days.indexOf(at.day);
  const end = at?.kind === 'day' ? days.length - 1 : last;
  const move = (n: number) =>
    go(
      at?.kind === 'day' ? { kind: 'day', day: days[Math.max(0, n)]! } : { kind: 'step', index: n },
    );
  const forward = useRef(() => {});
  useEffect(() => {
    forward.current = () => (position < end ? move(position + 1) : play(false));
  });
  // krok běží od posunu, překreslení scény ho neprodlouží
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => forward.current(), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, position]);

  const plan = buildPlanOf(p);
  const name = (id: string) => plan.steps.find((s) => s.id === id)?.name ?? '';
  const choices = plan.steps.map((s): [string, string] => [s.id, s.name]);
  const save = (next: BuildPlan) => dispatch(saveBuildPlan({ plan: next }));
  const part = patch && patchPart(patch);
  const moved = part && plan.moves.find((m) => m.part === part && m.id === patch.sourceId);
  const home = part && plan.steps.find((s) => s.parts.includes(part));
  const lost = new Map<BuildPart, number>();
  for (const x of t7?.unassigned ?? []) lost.set(x.part, (lost.get(x.part) ?? 0) + 1);
  const check = t7?.rows.filter((r) => now?.check.includes(r.step.id)) ?? [];
  const diary = check.reduce((n, r) => n + r.diaryIds.length, 0);
  const covers = COVERS.filter((x) =>
    t7?.rows.some((r) => now?.built.has(r.step.id) && r.parts[x]),
  );
  return (
    <details className="visual-card" data-testid="build-panel">
      <summary>{t('visual.build.title')}</summary>
      <label>
        <input
          type="checkbox"
          data-testid="build-on"
          checked={!!build}
          onChange={(e) => {
            play(false);
            set({
              build: e.target.checked ? { at: { kind: 'step', index: -1 }, lifted: [] } : null,
            });
          }}
        />{' '}
        {t('visual.build.on')}
      </label>
      {t7 && now && at && (
        <>
          <SelectField
            label={t('visual.build.mode')}
            testId="build-mode"
            value={at.kind}
            options={[
              ['step', t('visual.build.byStep')],
              ['day', t('visual.build.byDay')],
              ['actual', t('visual.build.byActual')],
            ]}
            onChange={(kind) => {
              play(false);
              if (kind === 'day') go({ kind, day: days[0] ?? '' });
              else go(kind === 'step' ? { kind, index: -1 } : { kind: 'actual' });
            }}
          />
          {at.kind === 'day' && !days.length && <p className="hint">{t('visual.build.noDays')}</p>}
          {at.kind !== 'actual' && end >= 0 && (
            <>
              <input
                type="range"
                aria-label={t('visual.build.slider')}
                data-testid="build-slider"
                min={at.kind === 'step' ? -1 : 0}
                max={end}
                value={position}
                aria-valuetext={at.kind === 'day' ? date(at.day) : name(now.current ?? '')}
                onChange={(e) => {
                  play(false);
                  move(Number(e.target.value));
                }}
              />
              <div className="row">
                <button
                  data-testid="build-prev"
                  disabled={position <= (at.kind === 'step' ? -1 : 0)}
                  onClick={() => move(position - 1)}
                >
                  {t('visual.build.prev')}
                </button>
                <button
                  data-testid="build-play"
                  aria-pressed={playing}
                  onClick={() => {
                    if (!playing && position >= end) move(at.kind === 'step' ? -1 : 0);
                    play(!playing);
                  }}
                >
                  {t(playing ? 'visual.build.stop' : 'visual.build.play')}
                </button>
                <button
                  data-testid="build-next"
                  disabled={position >= end}
                  onClick={() => move(position + 1)}
                >
                  {t('visual.build.next')}
                </button>
              </div>
            </>
          )}
          <p data-testid="build-now" data-step={now.current ?? ''} aria-live="polite">
            {at.kind === 'day' && at.day && <strong>{date(at.day)} </strong>}
            {now.current
              ? t('visual.build.step', {
                  n: t7.rows.findIndex((r) => r.step.id === now.current) + 1,
                  total: t7.rows.length,
                  name: name(now.current),
                })
              : t('visual.build.before')}
          </p>
          {check.length > 0 && (
            <div className="build-check" data-testid="build-check">
              <strong>{t('visual.build.check')}</strong>
              <p>
                {t('visual.build.checkHint', { steps: check.map((r) => r.step.name).join(', ') })}
              </p>
              <div className="row">
                {site && (
                  <button
                    data-mcp-private=""
                    onClick={() => openArea({ kind: 'site', tab: 'inspections' })}
                  >
                    {t('visual.build.inspections')}
                  </button>
                )}
                {site && diary > 0 && (
                  <button
                    data-mcp-private=""
                    onClick={() =>
                      openArea({
                        ...{ kind: 'site', tab: 'entries' },
                        entryId: check.find((r) => r.diaryIds.length)!.diaryIds[0],
                      })
                    }
                  >
                    {t('visual.build.diary', { count: diary })}
                  </button>
                )}
                <button
                  onClick={() => {
                    const s = useProjectStore.getState();
                    s.setMainView('foundation');
                    s.setHome(null);
                  }}
                >
                  {t('visual.build.foundation')}
                </button>
              </div>
            </div>
          )}
          {covers.length > 0 && (
            <fieldset>
              <legend>{t('visual.build.lift')}</legend>
              {covers.map((x) => (
                <label key={x}>
                  <input
                    type="checkbox"
                    data-testid={`build-lift-${x}`}
                    checked={build.lifted.includes(x)}
                    onChange={(e) =>
                      set({
                        build: {
                          at,
                          lifted: e.target.checked
                            ? [...build.lifted, x]
                            : build.lifted.filter((y) => y !== x),
                        },
                      })
                    }
                  />{' '}
                  {t(`visual.build.part.${x}`)}
                </label>
              ))}
            </fieldset>
          )}
          {build.lifted.length > 0 && (
            <button data-testid="build-restore" onClick={() => set({ build: { at, lifted: [] } })}>
              {t('visual.build.restore')}
            </button>
          )}
          {part && home && (
            <SelectField
              label={t('visual.build.picked')}
              testId="build-move"
              value={moved?.stepId ?? ''}
              options={[['', t('visual.build.byPart', { name: home.name })], ...choices]}
              onChange={(v) => save(withMove(plan, part, patch.sourceId, v || null))}
            />
          )}
          {lost.size > 0 && (
            <div data-testid="build-unassigned">
              <strong>{t('visual.build.unassigned')}</strong>
              {[...lost].map(([x, count]) => (
                <SelectField
                  key={x}
                  label={t('visual.build.unassignedRow', {
                    ...{ part: t(`visual.build.part.${x}`), count },
                  })}
                  ariaLabel={t('visual.build.assign')}
                  value=""
                  options={[['', t('visual.build.choose')], ...choices]}
                  onChange={(v) => v && save(withPart(plan, x, v))}
                />
              ))}
            </div>
          )}
          {t7.conflicts.map((c) => (
            <p key={c.stepId + c.beforeId} className="hint warn">
              {t('visual.build.conflict', { step: name(c.stepId), before: name(c.beforeId) })}
            </p>
          ))}
          <ol className="build-steps" aria-label={t('visual.build.steps')}>
            {t7.rows.map((r, i) => (
              <li
                key={r.step.id}
                data-testid={`build-step-${r.step.id}`}
                data-state={r.state}
                data-built={now.built.has(r.step.id)}
              >
                <button
                  aria-pressed={now.current === r.step.id}
                  onClick={() => {
                    play(false);
                    go({ kind: 'step', index: i });
                  }}
                >
                  {r.step.name}
                </button>
                <small>
                  {t(`visual.build.state.${r.state}`)}
                  {(r.from || r.to) &&
                    ` · ${[...new Set([r.from, r.to].filter((x) => x !== null))].map(date).join(' až ')}`}
                  {' · '}
                  {Object.keys(r.parts).length
                    ? t('visual.build.amount', amounts(r.amount))
                    : t('visual.build.nothing')}
                </small>
              </li>
            ))}
          </ol>
          <p className="hint" data-testid="build-total">
            {t('visual.build.total', amounts(t7.total))} {t('visual.build.note')}
          </p>
          <button data-testid="build-edit" onClick={() => edit(true)}>
            {t('visual.build.edit')}
          </button>
        </>
      )}
      {editing && (
        <Suspense fallback={null}>
          <BuildPlanDialog project={p} onClose={() => edit(false)} />
        </Suspense>
      )}
    </details>
  );
}
