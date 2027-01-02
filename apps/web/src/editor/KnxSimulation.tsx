import type { Id } from '@ed/core';
import { type KnxSimEvent, isMotionSensor } from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { knxSimTexts, simAssumptions, simIssue } from '../knxSim';
import { useProjectStore } from '../store';
import { resetSim, useSimState } from './sim-state';
import { useKnxRun } from './useTwinLight';

/** Simulace ovládání: co udělá stisk klávesy, čidlo nebo časový program. Projekt nemění. */
export function KnxSimulation({
  embedded = false,
  focus = null,
}: {
  /** Bez nadpisu a vždy rozbalené, v panelu vedle 3D. */
  embedded?: boolean;
  /** Jen tento ovladač, když je vybraný ve scéně. */
  focus?: Id | null;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const [opened, setOpen] = useState(false);
  const open = embedded || opened;
  const { mute, set } = useSimState();
  const { sim, live } = useKnxRun(p);
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const text = useMemo(() => knxSimTexts(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const send = (event: KnxSimEvent) => {
    const r = sim.step(live.state, event);
    set({ knx: { project: p, state: r.state, log: [r.step, ...live.log].slice(0, 30) } });
  };
  const elements = sim.index.elements.filter((e) => live.state.elements[e.key]);
  const all = [...new Set(sim.links.map((l) => l.controllerId))];
  const controllers = focus && all.includes(focus) ? [focus] : all;
  const isSensor = (id: Id) => isMotionSensor(itemOf(p.devices[id]?.catalogCode ?? ''));
  const programs = Object.values(p.knxFunctions).filter((f) => f.kind === 'schedule');

  return (
    <section data-testid="knx-simulation">
      {!embedded && (
        <>
          <h3>{t('knxSim.title')}</h3>
          <p className="hint">{t('knxSim.hint')}</p>
          <button data-testid="knx-sim-open" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t(open ? 'knxSim.close' : 'knxSim.open')}
          </button>
        </>
      )}
      {open && (
        <>
          <div className="knx-sim-controls">
            {controllers.map((id) => (
              <fieldset key={id} data-testid="knx-sim-controller">
                <legend>{text.deviceName(id)}</legend>
                {isSensor(id) ? (
                  <>
                    <button onClick={() => send({ kind: 'sensor', deviceId: id, on: true })}>
                      {t('knxSim.motion')}
                    </button>
                    <button onClick={() => send({ kind: 'sensor', deviceId: id, on: false })}>
                      {t('knxSim.calm')}
                    </button>
                  </>
                ) : (
                  sim.links
                    .filter((l) => l.controllerId === id && l.binding)
                    .map((l) => (
                      <button
                        key={l.id}
                        data-testid="knx-sim-key"
                        onClick={() => send({ kind: 'press', linkId: l.id })}
                      >
                        {text.linkText(l)}
                      </button>
                    ))
                )}
              </fieldset>
            ))}
            {controllers.length === 0 && <p className="hint">{t('knxSim.noControls')}</p>}
          </div>
          <div className="knx-ga-tools">
            {programs.map((f) => (
              <button key={f.id} onClick={() => send({ kind: 'schedule', functionId: f.id })}>
                {t('knxFn.kind.schedule')}: {f.name}
              </button>
            ))}
            <button data-testid="knx-sim-elapse" onClick={() => send({ kind: 'elapse' })}>
              {t('knxSim.elapse')}
            </button>
            <button data-testid="knx-sim-reset" onClick={resetSim}>
              {t('knxSim.reset')}
            </button>
          </div>
          <ol className="knx-sim-log" data-testid="knx-sim-log" aria-live="polite">
            {live.log.map((s, i) => (
              <li key={live.log.length - i}>
                <strong>{text.event(sim, s.event)}</strong>
                {s.telegrams.map((x, k) => (
                  <div key={k} className={x.status ? 'hint' : undefined}>
                    {text.telegram(sim, x)}
                  </div>
                ))}
                {s.issues.map((c) => (
                  <div key={c} role="alert">
                    {simIssue(c)}
                  </div>
                ))}
              </li>
            ))}
          </ol>
          <div className="table-scroll">
            <table className="knx-ga" data-testid="knx-sim-state">
              <thead>
                <tr>
                  <th>{t('knxSim.output')}</th>
                  <th>{t('knxSim.load')}</th>
                  <th>{t('knxSim.state')}</th>
                  <th>{t('knxSim.feedback')}</th>
                </tr>
              </thead>
              <tbody>
                {elements.map((e) => (
                  <tr key={e.key}>
                    <td>{text.place(e.target)}</td>
                    <td>{text.deviceName(e.deviceId)}</td>
                    <td>{text.state(live.state.elements[e.key]!, e)}</td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${t('knxSim.feedback')}: ${text.place(e.target)}`}
                        checked={!mute.includes(e.deviceId)}
                        onChange={(x) => {
                          set({
                            knx: null,
                            mute: x.target.checked
                              ? mute.filter((id) => id !== e.deviceId)
                              : [...mute, e.deviceId],
                          });
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>{t('knxSim.assumptions')}</summary>
            <ul>
              {simAssumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
