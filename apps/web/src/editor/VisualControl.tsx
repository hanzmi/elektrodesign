import type { Id, Project } from '@ed/core';
import { useTranslation } from 'react-i18next';
import { knxBlinds } from '../twinLight';
import { KnxSimulation } from './KnxSimulation';
import { useSimState } from './sim-state';
import type { KnxRun } from './useTwinLight';
import { useVisualState } from './visual-state';

/** Poloha žaluzií: známá ze simulace, jinak ručně nastavená. Mění jen obraz a stín. */
export function useBlinds(p: Project, run: KnxRun): { openingId: Id; position: number }[] {
  const manual = useSimState((s) => s.blinds);
  const known = new Map(
    run.running
      ? knxBlinds(p, run.sim, run.live.state).flatMap((b) =>
          b.position === null ? [] : [[b.openingId, b.position] as const],
        )
      : [],
  );
  return Object.values(p.openings).flatMap((o) => {
    const position = known.get(o.id) ?? manual[o.id] ?? 0;
    return position > 0 ? [{ openingId: o.id, position }] : [];
  });
}
/** Ovládání domu ve 3D: simulace KNX a ruční žaluzie. Nic nevysílá a do projektu nepíše. */
export function VisualControl({ project: p, run }: { project: Project; run: KnxRun }) {
  const { t } = useTranslation();
  const view = useVisualState();
  const { blinds, set } = useSimState();
  const states = knxBlinds(p, run.sim, run.live.state);
  const windows = Object.values(p.openings).filter(
    (o) => o.blindCode || states.some((b) => b.openingId === o.id),
  );
  return (
    <details className="visual-card" data-testid="visual-control" open={view.control}>
      <summary>{t('visual.control.title')}</summary>
      <label>
        <input
          type="checkbox"
          data-testid="visual-markers"
          checked={view.control}
          onChange={() => view.set({ control: !view.control, controller: null })}
        />{' '}
        {t('visual.control.markers')}
      </label>
      <p className="hint">{t('visual.control.hint')}</p>
      {view.controller && (
        <button onClick={() => view.set({ controller: null })}>{t('visual.control.all')}</button>
      )}
      {run.sim.index.elements.length > 0 ? (
        <KnxSimulation embedded focus={view.controller} />
      ) : (
        <p>{t('visual.control.noKnx')}</p>
      )}
      {windows.map((o) => {
        const s = run.running ? states.find((b) => b.openingId === o.id) : undefined;
        const fixed = s?.position ?? null;
        const value = fixed ?? blinds[o.id] ?? 0;
        return (
          <label key={o.id} className="visual-light">
            {t('visual.control.blind', { name: o.blindCode ?? o.code ?? '', pct: value })}
            {s && fixed === null && <em> {t('visual.control.unknown')}</em>}
            <input
              type="range"
              data-testid="visual-blind"
              {...{ min: 0, max: 100, step: 5, value, disabled: fixed !== null }}
              onChange={(e) => set({ blinds: { ...blinds, [o.id]: Number(e.target.value) } })}
            />
          </label>
        );
      })}
    </details>
  );
}
