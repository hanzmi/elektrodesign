import type { CircuitRow } from '@ed/electrical';
import type { Id } from '@ed/core';
import { useTranslation } from 'react-i18next';
import {
  CABLE_SIZING,
  CABLE_TABLE,
  filterCables,
  goTo,
  showCircuitInPlan,
  showRow,
} from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { CableSizing } from './CableSizing';
import { CableTable } from './CableTable';
import { CircuitTable, useCircuitRows } from './PanelDiagram';
import './cables.css';

/** Obvody všech rozvaděčů, pod nimi kabelová tabulka a dimenzování; obvod se upravuje v rozvaděči. */
export function CircuitsView() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const lowVoltage = useProjectStore((s) => s.settings.discipline === 'lowVoltage');
  const panels = Object.values(p.panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  return (
    <div className="cables-view circuits-view" data-testid="circuits-view">
      <header className="circuits-head">
        <p className="hint">{t('circuitsView.intro')}</p>
        <Action data-testid="circuits-to-cables" onClick={() => showRow(CABLE_TABLE)}>
          {t('cables.title')}
        </Action>
        {!lowVoltage && (
          <Action data-testid="circuits-to-sizing" onClick={() => showRow(CABLE_SIZING)}>
            {t('sizing.title')}
          </Action>
        )}
      </header>
      {panels.length === 0 && <p className="hint">{t('topology.empty')}</p>}
      {panels.map((x) => (
        <PanelCircuits key={x.id} panelId={x.id} label={x.label} />
      ))}
      <CableTable />
      {!lowVoltage && <CableSizing />}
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
                  // filtr profese by kabely obvodu mohl skrýt
                  useProjectStore.getState().updateSettings({ discipline: 'all' });
                  filterCables({ circuit: r.circuit, path: null, open: null });
                  showRow(CABLE_TABLE);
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
