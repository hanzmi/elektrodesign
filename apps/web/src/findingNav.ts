import type { Id, Project } from '@ed/core';
import {
  type FindingArea,
  type FindingSection,
  type FindingTarget,
  findingKey,
  findingTarget,
} from '@ed/electrical';
import type { Finding, FindingSeverity } from '@ed/rules';
import { create } from 'zustand';
import { CABLE_SIZING, goTo } from './navigate';
import { useProjectStore } from './store';

export interface FindingRow {
  /** Stejný i po přepočtu; opakované nálezy odliší pořadí. */
  key: string;
  f: Finding;
  /** Null: objekt už v projektu není. */
  target: FindingTarget | null;
}
export interface FindingGroup {
  key: string;
  rows: FindingRow[];
}

/** Nálezy se stabilním klíčem a místem nápravy, nejdřív chyby. */
export function findingRows(p: Project, findings: readonly Finding[]): FindingRow[] {
  const seen = new Map<string, number>();
  const rank = { error: 0, warning: 1, info: 2 };
  return [...findings]
    .sort((a, b) => rank[a.severity] - rank[b.severity])
    .map((f) => {
      const same = findingKey(f);
      const n = seen.get(same) ?? 0;
      seen.set(same, n + 1);
      return { key: `${same}#${n}`, f, target: findingTarget(p, f) };
    });
}

export type SeverityFilter = 'all' | FindingSeverity;
export type AreaFilter = 'all' | FindingArea;

const groupOf = (f: Finding) => `${f.severity}/${f.ruleId}/${f.code}`;

/** Stejné nálezy různých objektů jsou jedna rozbalovací skupina. */
export function groupFindings(
  rows: readonly FindingRow[],
  severity: SeverityFilter,
  area: AreaFilter,
): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const row of rows) {
    const { f, target } = row;
    if (severity !== 'all' && f.severity !== severity) continue;
    if (area !== 'all' && target?.area !== area) continue;
    const key = groupOf(f);
    const group = groups.get(key) ?? { key, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface FindingNav {
  severity: SeverityFilter;
  area: AreaFilter;
  /** Rozbalené skupiny a posun seznamu, aby návrat skončil na stejném místě. */
  open: string[];
  scroll: number;
  /** Nález, ke kterému se přešlo, a jeho pořadí v seznamu. */
  current: { key: string; index: number; f: Finding } | null;
  /** Oddíl vlastností, který se má po výběru objektu ukázat. */
  /** Oddíl vlastností, který se má rozbalit a dostat fokus. */
  section: FindingSection | 'levels' | null;
  /** Pravidlo, které má ukázat přehled norem. */
  rule: string | null;
}
const START: FindingNav = {
  severity: 'all',
  area: 'all',
  open: [],
  scroll: 0,
  current: null,
  section: null,
  rule: null,
};
export const useFindingNav = create<FindingNav>(() => START);

/** Přejde k místu nápravy. Vrací false, když objekt už v projektu není; výběr se pak nemění. */
export function openFinding({ key, f }: FindingRow, index: number): boolean {
  const s = useProjectStore.getState();
  // seznam může být o přepočet pozadu, rozhoduje současný projekt
  const target = findingTarget(s.project, f);
  if (!target) return false;
  // skupina nálezu se rozbalí, aby na něm návrat do seznamu skončil i po „Další“
  const group = groupOf(f);
  useFindingNav.setState((n) => ({
    current: { key, index, f },
    section: null,
    rule: null,
    open: n.open.includes(group) ? n.open : [...n.open, group],
  }));
  s.setFindingsOpen(false);
  s.setHelpOpen(false);
  switch (target.area) {
    case 'plan': {
      s.setMainView('plan');
      s.setFloor(target.floorId);
      s.setTool('select');
      s.setProposalOpen(false);
      if (target.select?.kind === 'routeEdge') s.updateSettings({ showRoutes: true });
      if (target.select) s.select(target.select);
      if (target.points.length) s.requestFocus(target.points);
      if (target.section === 'connect' && target.select) s.setConnectFor(target.select.id);
      else useFindingNav.setState({ section: target.section });
      break;
    }
    case 'cables': {
      const { deviceId, cable } = target;
      const row = deviceId && (cable ? `${deviceId}#${cable}` : deviceId);
      // nález bez kabelu je souhrn dimenzování
      goTo('circuits', row ?? CABLE_SIZING, { every: true });
      break;
    }
    case 'panel':
      goTo('panel', target.panelDeviceId, {
        panel: { id: target.panelId, device: target.panelDeviceId, sub: target.sub },
      });
      break;
    case 'knx':
      goTo('knx', target.entityId);
      break;
    case 'project':
      useFindingNav.setState({ rule: target.ruleId });
      s.setHelpOpen(true);
  }
  return true;
}

let project: Id | null = null;
useProjectStore.subscribe((s) => {
  if (project !== null && s.project.id !== project) useFindingNav.setState(START);
  project = s.project.id;
});
