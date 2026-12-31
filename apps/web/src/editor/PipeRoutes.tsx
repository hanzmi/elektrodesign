import type { Id, Project } from '@ed/core';
import {
  AUTO_PIPE_GROUPS,
  type AutoPipeGroup,
  type AutoPipeLevel,
  type AutoPipePlan,
  DEFAULT_PIPE_LEVELS,
  DEFAULT_PIPE_SPACING_MM,
  proposePipes,
  setServiceSettings,
} from '@ed/services';
import { DEFAULT_AUTO_ROUTE, createUlidGenerator } from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pipePlanLines } from '../serviceText';
import { autoCtx, useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { NumberField, OptionalNumberField, SelectField } from './fields';

/** Automatický návrh tras potrubí: volby, výsledek před použitím a použití jedním krokem. */
export function PipeRoutesPanel({ unitName }: { unitName: (id: Id) => string }) {
  const { t } = useTranslation();
  const store = useProjectStore();
  const p = store.project;
  const [groups, setGroups] = useState<readonly AutoPipeGroup[]>(AUTO_PIPE_GROUPS);
  const [levels, setLevels] = useState<Record<AutoPipeGroup, AutoPipeLevel>>(DEFAULT_PIPE_LEVELS);
  const [wallOffsetMm, setOffset] = useState(DEFAULT_AUTO_ROUTE.wallOffsetMm);
  const [spacingMm, setSpacing] = useState(DEFAULT_PIPE_SPACING_MM);
  const [allowWalls, setWalls] = useState(true);
  const [shaft, setShaft] = useState<Id | null>(null);
  /** Návrh platí jen pro projekt, ze kterého vznikl. */
  const [result, setResult] = useState<{ of: Project; plan: AutoPipePlan } | null>(null);
  const plan = result?.of === p ? result.plan : null;

  const change = (f: () => void) => {
    f();
    setResult(null);
  };
  const level = (g: AutoPipeGroup, c: Partial<AutoPipeLevel>) =>
    change(() => setLevels({ ...levels, [g]: { ...levels[g], ...c } }));
  const shaftUnitId = shaft && p.units[shaft] ? shaft : null;
  const units = Object.values(p.units).sort((a, b) =>
    unitName(a.id).localeCompare(unitName(b.id), 'cs'),
  );
  return (
    <div className="pipe-routes">
      <p className="hint">{t('pipeRoutes.hint')}</p>
      {AUTO_PIPE_GROUPS.map((g) => (
        <fieldset key={g} data-testid={`pipe-routes-${g}`}>
          <legend>
            <label>
              <input
                type="checkbox"
                checked={groups.includes(g)}
                onChange={(e) =>
                  change(() =>
                    setGroups(
                      AUTO_PIPE_GROUPS.filter((x) =>
                        x === g ? e.target.checked : groups.includes(x),
                      ),
                    ),
                  )
                }
                data-testid={`pipe-routes-use-${g}`}
              />{' '}
              {t(`pipeRoutes.group.${g}`)}
            </label>
          </legend>
          <div className="heat-fields">
            <SelectField
              label={t('pipeRoutes.level')}
              testId={`pipe-routes-level-${g}`}
              value={levels[g].laying}
              options={(['floorConduit', 'ceilingConduit'] as const).map((x) => [
                x,
                t(`pipeRoutes.laying.${x}`),
              ])}
              onChange={(v) =>
                level(g, { laying: v === 'ceilingConduit' ? 'ceilingConduit' : 'floorConduit' })
              }
            />
            <OptionalNumberField
              label={t(g === 'waste' ? 'pipeRoutes.heightWaste' : 'pipeRoutes.height')}
              testId={`pipe-routes-height-${g}`}
              value={levels[g].zMm ?? null}
              onCommit={(zMm) => level(g, { zMm })}
            />
            {g === 'waste' && (
              <OptionalNumberField
                label={t('services.minSlope')}
                testId="pipe-routes-slope"
                value={p.serviceSettings?.minSlopePct ?? null}
                onCommit={(minSlopePct) => store.dispatch(setServiceSettings({ minSlopePct }))}
              />
            )}
          </div>
        </fieldset>
      ))}
      <div className="heat-fields">
        <NumberField
          label={t('pipeRoutes.wallOffset')}
          testId="pipe-routes-offset"
          value={wallOffsetMm}
          onCommit={(v) => change(() => setOffset(Math.max(0, v)))}
        />
        <NumberField
          label={t('pipeRoutes.spacing')}
          testId="pipe-routes-spacing"
          value={spacingMm}
          onCommit={(v) => change(() => setSpacing(Math.max(0, v)))}
        />
        {p.floorOrder.length > 1 && (
          <SelectField
            label={t('pipeRoutes.shaft')}
            testId="pipe-routes-shaft"
            value={shaftUnitId ?? ''}
            options={[
              ['', t('pipeRoutes.shaftAuto')],
              ...units.map((u): [string, string] => [
                u.id,
                `${unitName(u.id)} · ${p.floors[u.floorId]?.name ?? ''}`,
              ]),
            ]}
            onChange={(v) => change(() => setShaft(v ? (v as Id) : null))}
          />
        )}
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={allowWalls}
          onChange={(e) => change(() => setWalls(e.target.checked))}
          data-testid="pipe-routes-walls"
        />{' '}
        {t('pipeRoutes.walls')}
      </label>
      <p>
        <Action
          disabled={!groups.length}
          onClick={() =>
            setResult({
              of: p,
              plan: proposePipes(p, {
                ids: createUlidGenerator(),
                groups,
                levels,
                wallOffsetMm,
                spacingMm,
                allowWalls,
                shaftUnitId,
              }),
            })
          }
          data-testid="pipe-routes-run"
        >
          {t('pipeRoutes.run')}
        </Action>
      </p>
      {plan && (
        <>
          <h4>{t('pipeRoutes.result')}</h4>
          <ul data-testid="pipe-routes-result">
            {pipePlanLines(plan, unitName, t).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <Action
            disabled={!plan.commands.length}
            onClick={() => {
              store.batch(plan.commands, t('pipeRoutes.apply'), autoCtx);
              store.updateSettings({ showRoutes: true });
            }}
            data-testid="pipe-routes-apply"
          >
            {t('pipeRoutes.apply')}
          </Action>
        </>
      )}
      <p className="hint">{t('pipeRoutes.scope')}</p>
    </div>
  );
}
