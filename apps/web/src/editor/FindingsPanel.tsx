import { cableIssues, remedy } from '../findingText';
import { resolveDevice } from '@ed/geometry';
import type { Id } from '@ed/core';
import { collectFindings } from '@ed/electrical';
import type { Finding } from '@ed/rules';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { QuickChecks } from './QuickChecks';
import { useRoutingOptions, useCableTable } from './routing';

/** Nálezy kontrol projektu (M5c), přepočítané při každé změně modelu. */
export function useFindings(): Finding[] {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const { rows } = useCableTable();
  return useMemo(() => {
    const all = collectFindings(p, { ...opts, cables: rows });
    for (const c of rows) {
      for (const { code, severity } of cableIssues(c))
        all.push({
          ruleId: 'CABLE',
          code,
          params: { label: c.id },
          entity: { kind: 'device', id: c.deviceId },
          severity,
        });
    }
    return all;
  }, [p, opts, rows]);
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

  const [filter, setFilter] = useState('all');
  if (!store.findingsOpen) return null;

  const all = [...findings];
  const groups = new Map<string, Finding[]>();
  for (const f of all.sort(
    (a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'),
  )) {
    if (filter !== 'all' && filter !== f.severity) continue;
    const k = f.entity.kind === 'panelDevice' ? 'pd/' + f.entity.id : f.severity + '/' + f.code;
    const group = groups.get(k) ?? [];
    group.push(f);
    groups.set(k, group);
  }
  const go = (f: Finding) => {
    const e = f.entity;
    const p = store.project;
    const openPanel = (panelId: Id, selection: Id | null, sub: 'front' | 'circuits') => {
      store.setPanelViewId(panelId);
      store.setPanelSelection(selection);
      store.setPanelSub(sub);
      store.setMainView('panel');
    };
    if (e.kind === 'room') {
      const room = p.rooms[e.id as Id];
      if (room) {
        store.setMainView('plan');
        store.setFloor(room.floorId);
        store.setTool('select');
        store.select({ kind: 'room', id: room.id });
        store.setFindingsOpen(false);
      }
    } else if (e.kind === 'panel') openPanel(e.id as Id, null, 'front');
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
      <details style={{ padding: 8 }}>
        <summary>Meze kontrol pro tuto relaci</summary>
        <label>
          Rezerva LED (%){' '}
          <input
            type="number"
            min={0}
            max={99}
            value={store.settings.ledReservePct ?? 10}
            onChange={(e) =>
              e.target.validity.valid &&
              store.updateSettings({ ledReservePct: Number(e.target.value) })
            }
          />
        </label>
        <label>
          Obvodů na chránič{' '}
          <input
            type="number"
            min={1}
            max={100}
            value={store.settings.maxRcdCircuits ?? 6}
            onChange={(e) =>
              e.target.validity.valid &&
              e.target.value &&
              store.updateSettings({ maxRcdCircuits: Number(e.target.value) })
            }
          />
        </label>
        <small>Orientační upozornění. Nejde o normové limity.</small>
      </details>
      <QuickChecks />
      <select aria-label="Závažnost" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="all">Všechny nálezy ({all.length})</option>
        {['error', 'warning', 'info'].map((k) => (
          <option key={k} value={k}>
            {t('findings.severity_' + k)} ({all.filter((f) => f.severity === k).length})
          </option>
        ))}
      </select>
      {groups.size === 0 && <p className="hint">{t('findings.none')}</p>}
      <ul>
        {[...groups].map(([key, list]) => {
          const first = list[0]!;
          const entries = list.map((f, i) => (
            <div key={i}>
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
                  {f.ruleId === 'CABLE'
                    ? f.params['label'] + ' · ' + t('cable.finding.' + f.code)
                    : f.code === 'missingValue'
                      ? t('findings.missingValue', {
                          rule: ruleTitle(f.ruleId),
                          param: f.params['param'],
                        })
                      : t(`findings.${f.code}`, f.params)}
                </span>
                <span className="finding-rule">{remedy(f.code) || f.ruleId}</span>
              </button>
            </div>
          ));
          const title =
            first.entity.kind === 'panelDevice'
              ? store.project.panelDevices[first.entity.id as Id]?.label
              : first.code === 'reservesMissing'
                ? 'Kabely bez zadaných rezerv'
                : first.ruleId === 'CABLE'
                  ? t('cable.finding.' + first.code)
                  : t('findings.' + first.code, first.params);
          return (
            <li key={key}>
              {list.length === 1 ? (
                entries
              ) : (
                <details style={{ padding: 8 }}>
                  <summary style={{ cursor: 'pointer' }}>
                    {t('findings.severity_' + first.severity)} · {title} ({list.length})
                  </summary>
                  {entries}
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
