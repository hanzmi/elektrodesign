import type { CircuitRow } from '@ed/electrical';
import type { Id } from '@ed/core';
import { useTranslation } from 'react-i18next';
import { filterCables, goTo, showCircuitInPlan } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { CircuitTable, useCircuitRows } from './PanelDiagram';
import './cables.css';

/** Obvody všech rozvaděčů; upravují se v rozvaděči, odsud vedou odkazy na kabely a do výkresu. */
export function CircuitsView() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const panels = Object.values(p.panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  return (
    <div className="cables-view circuits-view" data-testid="circuits-view">
      <p className="hint">{t('circuitsView.intro')}</p>
      {panels.length === 0 && <p className="hint">{t('topology.empty')}</p>}
      {panels.map((x) => (
        <PanelCircuits key={x.id} panelId={x.id} label={x.label} />
      ))}
    </div>
  );
}

function PanelCircuits(props: { panelId: Id; label: string }) {
  const { t } = useTranslation();
  const rows = useCircuitRows(props.panelId);
  const inPanel = (r: CircuitRow) =>
    goTo('panel', r.panelDeviceId, {
      panel: { id: props.panelId, device: r.panelDeviceId, sub: 'circuits' },
    });
  return (
    <section>
      <h3>{t('topology.panel', { label: props.label || '?' })}</h3>
      {rows.length === 0 ? (
        <p className="hint">{t('circuits.none')}</p>
      ) : (
        <CircuitTable
          rows={rows}
          selected={null}
          actions={(r) => (
            <>
              <Action
                small
                kind="quiet"
                data-testid="circuit-cables"
                reason={r.cableTypes.length || r.lengthMm ? undefined : t('circuitsView.noCables')}
                onClick={() => {
                  goTo('cables', null, { every: true });
                  filterCables({ circuit: r.circuit });
                }}
              >
                {t('circuitsView.cables')}
              </Action>
              <Action
                small
                kind="quiet"
                data-testid="circuit-plan"
                reason={r.deviceIds.length ? undefined : t('circuitsView.noDevices')}
                onClick={() => showCircuitInPlan(r.panelDeviceId, r.deviceIds)}
              >
                {t('circuitsView.plan')}
              </Action>
              <Action small kind="quiet" data-testid="circuit-panel" onClick={() => inPanel(r)}>
                {t('circuitsView.panel')}
              </Action>
            </>
          )}
        />
      )}
    </section>
  );
}
