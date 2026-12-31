import type { Id, PipeTarget, Project } from '@ed/core';
import type { PipeAssembly } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { type PipePick, targetFrom, targetKey, targetOptions } from './pipeView';
import { NumberField, SelectField } from './fields';

/** Cíl větve: spotřebič, konec trasy, konec jiné sestavy, nebo zadané místo a výška. */
export function PipeTargetPicker({
  a,
  value,
  label,
  name,
  pick,
  onChange,
}: {
  a: PipeAssembly;
  value: PipeTarget | null;
  label: string;
  /** Odlišuje klepnutí do nákresu, když je výběrů víc. */
  name: string;
  pick: PipePick;
  onChange: (v: PipeTarget | null) => void;
}) {
  const { t } = useTranslation();
  const p: Project = useProjectStore((s) => s.project);
  const { floorId } = a.run;
  return (
    <>
      <div className="heat-fields">
        <SelectField
          label={label}
          value={targetKey(value)}
          testId={`pipe-target-${name}`}
          options={[
            ['', t('pipework.target.none')],
            ['place', t('pipework.target.place')],
            ...targetOptions(p, a, t),
          ]}
          onChange={(v) => onChange(targetFrom(v, floorId))}
        />
        {value?.kind === 'place' &&
          (['x', 'y', 'zMm'] as const).map((k) => (
            <NumberField
              key={k}
              label={t(`pipework.target.${k}`)}
              value={value[k]}
              testId={`pipe-target-${name}-${k}`}
              onCommit={(v) => onChange({ ...value, [k]: v })}
            />
          ))}
      </div>
      {value?.kind === 'place' && (
        <div className="foundation-picks">
          <Action
            small
            aria-pressed={pick.active === name}
            data-testid={`pipe-pick-${name}`}
            onClick={() =>
              pick.active === name
                ? pick.stop()
                : pick.start(name, (at) =>
                    onChange({ ...value, floorId: floorId as Id, x: at.x, y: at.y }),
                  )
            }
          >
            {t(pick.active === name ? 'pipework.target.picking' : 'pipework.target.pick')}
          </Action>
        </div>
      )}
    </>
  );
}
