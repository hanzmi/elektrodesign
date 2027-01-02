import {
  BUILD_PARTS,
  type BuildPlan,
  type BuildStep,
  type Command,
  DEFAULT_BUILD_PLAN,
  type Id,
  type Project,
  buildPlanOf,
  execute,
  saveBuildPlan,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Window } from '../ui/window';
import { SelectField } from './fields';

/** Proč postup nejde uložit, třeba kruh v návaznostech. */
function problem(p: Project, command: Command): string | undefined {
  try {
    execute(p, command, {
      ids: { next: () => '00000000000000000000000000' as Id },
      actor: 'user',
    });
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
/** Úprava kroků stavby. Termíny tu nejsou, drží je etapy harmonogramu. */
export function BuildPlanDialog({
  project: p,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const saved = buildPlanOf(p);
  const [plan, setPlan] = useState<BuildPlan>(saved);
  const next = saveBuildPlan({ plan: plan === DEFAULT_BUILD_PLAN ? null : plan });
  const reason = problem(p, next);
  const { steps } = plan;
  const stages = p.siteStages ?? [];
  const change = (id: string, v: Partial<BuildStep>) =>
    setPlan({ ...plan, steps: steps.map((s) => (s.id === id ? { ...s, ...v } : s)) });
  const swap = (i: number, j: number) => {
    const next = [...steps];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setPlan({ ...plan, steps: next });
  };
  /** Část patří jen do jednoho kroku, takže ji zaškrtnutí přesune. */
  const give = (id: string, part: (typeof BUILD_PARTS)[number], on: boolean) =>
    setPlan({
      ...plan,
      steps: steps.map((s) => {
        const parts = s.parts.filter((x) => x !== part);
        return { ...s, parts: on && s.id === id ? [...parts, part] : parts };
      }),
    });
  const remove = (id: string) =>
    setPlan({
      steps: steps
        .filter((s) => s.id !== id)
        .map((s) => ({ ...s, after: s.after.filter((a) => a !== id) })),
      moves: plan.moves.filter((m) => m.stepId !== id),
    });
  return (
    <Window
      className="services"
      label={t('visual.build.editTitle')}
      kind="draft"
      dirty={plan !== saved}
      onClose={onClose}
      save={{
        ...{ label: t('visual.build.save'), testId: 'build-plan-save', reason },
        run: () => dispatch(next),
      }}
    >
      <p className="hint">{t('visual.build.editHint')}</p>
      {reason && (
        <p className="hint warn" role="alert">
          {reason}
        </p>
      )}
      {steps.map((s, i) => (
        <fieldset key={s.id} className="build-plan-step" data-testid={`build-plan-${s.id}`}>
          <legend>{i + 1}.</legend>
          <label>
            {t('visual.build.name')}{' '}
            <input
              value={s.name}
              maxLength={200}
              onChange={(e) => change(s.id, { name: e.target.value })}
            />
          </label>
          <SelectField
            label={t('visual.build.stage')}
            value={s.stageId ?? ''}
            options={[
              ['', t('visual.build.noStage')],
              ...stages.map((x): [string, string] => [x.id, x.name]),
              ...(s.stageId && !stages.some((x) => x.id === s.stageId)
                ? [[s.stageId, t('visual.build.lostStage')] as [string, string]]
                : []),
            ]}
            onChange={(v) => change(s.id, { stageId: v || null })}
          />
          <details>
            <summary>
              {t('visual.build.parts')}:{' '}
              {s.parts.map((x) => t(`visual.build.part.${x}`)).join(', ')}
            </summary>
            <div className="build-plan-choices">
              {BUILD_PARTS.map((x) => (
                <label key={x}>
                  <input
                    type="checkbox"
                    checked={s.parts.includes(x)}
                    onChange={(e) => give(s.id, x, e.target.checked)}
                  />{' '}
                  {t(`visual.build.part.${x}`)}
                </label>
              ))}
            </div>
          </details>
          <details>
            <summary>
              {t('visual.build.after')}:{' '}
              {s.after.map((a) => steps.find((x) => x.id === a)?.name).join(', ')}
            </summary>
            <div className="build-plan-choices">
              {steps
                .filter((x) => x.id !== s.id)
                .map((x) => (
                  <label key={x.id}>
                    <input
                      type="checkbox"
                      checked={s.after.includes(x.id)}
                      onChange={(e) =>
                        change(s.id, {
                          after: e.target.checked
                            ? [...s.after, x.id]
                            : s.after.filter((a) => a !== x.id),
                        })
                      }
                    />{' '}
                    {x.name}
                  </label>
                ))}
            </div>
          </details>
          <label>
            <input
              type="checkbox"
              checked={s.hold}
              onChange={(e) => change(s.id, { hold: e.target.checked })}
            />{' '}
            {t('visual.build.hold')}
          </label>
          <div className="row">
            <button disabled={!i} onClick={() => swap(i, i - 1)}>
              {t('visual.build.up')}
            </button>
            <button disabled={i === steps.length - 1} onClick={() => swap(i, i + 1)}>
              {t('visual.build.down')}
            </button>
            <button disabled={steps.length === 1} onClick={() => remove(s.id)}>
              {t('visual.build.remove')}
            </button>
          </div>
        </fieldset>
      ))}
      <div className="row">
        <button
          onClick={() =>
            setPlan({
              ...plan,
              steps: [
                ...steps,
                {
                  ...{ id: crypto.randomUUID(), name: t('visual.build.newStep'), parts: [] },
                  ...{ after: [], stageId: null, hold: false },
                },
              ],
            })
          }
        >
          {t('visual.build.add')}
        </button>
        <button data-testid="build-plan-reset" onClick={() => setPlan(DEFAULT_BUILD_PLAN)}>
          {t('visual.build.reset')}
        </button>
      </div>
    </Window>
  );
}
