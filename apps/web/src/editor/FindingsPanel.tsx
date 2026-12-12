import { resolveDevice } from '@ed/geometry';
import type { Id } from '@ed/core';
import { collectFindings } from '@ed/electrical';
import type { Finding } from '@ed/rules';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { useRoutingOptions } from './routing';

/** Nálezy kontrol projektu (M5c), přepočítané při každé změně modelu. */
export function useFindings(): Finding[] {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return useMemo(() => collectFindings(p, opts), [p, opts]);
}

/** Tlačítko „Kontroly (n)“ v hlavičce ribbonu. */
export function FindingsToggle() {
  const { t } = useTranslation();
  const findings = useFindings();
  const open = useProjectStore((s) => s.findingsOpen);
  const setOpen = useProjectStore((s) => s.setFindingsOpen);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const problems = findings.filter((f) => f.severity !== 'info').length;
  return (
    <button
      className={`findings-toggle ${errors ? 'has-errors' : problems ? 'has-warnings' : ''}`}
      aria-pressed={open}
      data-testid="findings-toggle"
      onClick={() => setOpen(!open)}
    >
      {t('findings.title')} <span className="findings-count">{problems}</span>
    </button>
  );
}

/** Panel Kontroly: seznam nálezů, klik přepne pohled a vybere entitu. */
export function FindingsPanel() {
  const { t } = useTranslation();
  const findings = useFindings();
  const store = useProjectStore();
  const { profile } = useRoutingOptions();
  if (!store.findingsOpen) return null;

  const go = (f: Finding) => {
    const e = f.entity;
    const p = store.project;
    const openPanel = (panelId: Id, selection: Id | null, sub: 'front' | 'circuits') => {
      store.setPanelViewId(panelId);
      store.setPanelSelection(selection);
      store.setPanelSub(sub);
      store.setMainView('panel');
    };
    if (e.kind === 'panel') openPanel(e.id as Id, null, 'front');
    else if (e.kind === 'panelDevice') {
      const pd = p.panelDevices[e.id as Id];
      if (pd) openPanel(pd.panelId, pd.id, 'front');
    } else if (e.kind === 'circuit') {
      const pd = p.panelDevices[e.panelDeviceId as Id];
      if (pd) openPanel(pd.panelId, pd.id, 'circuits');
    } else if (e.kind === 'circuitLabel') {
      const l = p.circuitLabels[e.id as Id];
      if (l) {
        store.setMainView('plan');
        store.setFloor(l.floorId);
        if (l.x !== null && l.y !== null) store.requestFocus([{ x: l.x, y: l.y }]);
      }
    } else if (e.kind === 'routeEdge') {
      const edge = p.routeEdges[e.id as Id];
      if (!edge) return;
      const a = p.routeNodes[edge.a]!,
        b = p.routeNodes[edge.b]!;
      store.setMainView('plan');
      store.setFloor(e.floorId as Id);
      store.setTool('select');
      store.setProposalOpen(false);
      store.updateSettings({ showRoutes: true });
      store.select({ kind: 'routeEdge', id: edge.id });
      store.requestFocus([
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
      ]);
      store.setFindingsOpen(false);
    } else if (e.kind === 'device') {
      if (f.code === 'zoneDevice') store.setFindingsOpen(false);
      const d = p.devices[e.id as Id];
      if (d) {
        store.setMainView('plan');
        store.setFloor(d.floorId);
        store.setTool('select');
        store.setProposalOpen(false);
        store.select({ kind: 'device', id: d.id });
        const pos = resolveDevice(p, d)?.pose;
        if (pos) store.requestFocus([{ x: pos.x, y: pos.y }]);
      }
    }
  };
  const ruleTitle = (id: string) => profile.rules.find((r) => r.id === id)?.title.cs ?? id;

  return (
    <aside className="findings-panel" data-testid="findings-panel">
      <header>
        <h3>{t('findings.title')}</h3>
        <button aria-label={t('findings.close')} onClick={() => store.setFindingsOpen(false)}>
          ×
        </button>
      </header>
      {findings.length === 0 && <p className="hint">{t('findings.none')}</p>}
      <ul>
        {findings.map((f, i) => (
          <li key={i}>
            <button
              className={`finding ${f.severity}`}
              data-testid="finding"
              data-code={f.code}
              data-rule={f.ruleId}
              disabled={f.entity.kind === 'rule'}
              onClick={() => go(f)}
            >
              <span className="finding-sev">{t(`findings.severity_${f.severity}`)}</span>
              <span className="finding-text">
                {f.code === 'missingValue'
                  ? t('findings.missingValue', {
                      rule: ruleTitle(f.ruleId),
                      param: f.params['param'],
                    })
                  : t(`findings.${f.code}`, f.params)}
              </span>
              <span className="finding-rule">{f.ruleId}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
