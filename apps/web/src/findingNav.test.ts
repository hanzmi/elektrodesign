import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { cableTable, findingTarget, projectFindings } from '@ed/electrical';
import { loadEdc } from '@ed/io';
import { type Finding, loadBuiltinProfile } from '@ed/rules';
import { largeHouse } from '../../../tools/perf/large-house';
import { beforeEach, describe, expect, it } from 'vitest';
import { findingRows, groupFindings, openFinding, useFindingNav } from './findingNav';
import cs from './locales/cs.json';
import { detail } from './mcpData';
import { useProjectStore } from './store';

const p: Project = loadEdc(
  new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
).project;
const opts = {
  itemOf: (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
  profile: loadBuiltinProfile('CZ-2026-12'),
};
const findingsOf = (x: Project) => projectFindings(x, opts, cableTable(x, opts).rows);
const store = () => useProjectStore.getState();
const tally = (list: { severity: string; code: string }[]) => {
  const out: Record<string, number> = {};
  for (const f of list) out[`${f.severity}/${f.code}`] = (out[`${f.severity}/${f.code}`] ?? 0) + 1;
  return out;
};

beforeEach(() => {
  store().replace(p);
  useFindingNav.setState({ severity: 'all', area: 'all', open: [], scroll: 0, current: null });
});

describe('stejné nálezy v aplikaci i v MCP', () => {
  const empty = { ...p, devices: {}, connections: {}, panels: {}, panelDevices: {}, rooms: {} };
  it.each([
    ['referenční dům', () => p],
    [
      'stovky nálezů',
      () => largeHouse({ floors: 2, cols: 4, rows: 3, devicesPerFloor: 120, routeStepMm: 2000 }),
    ],
    [
      'bez výšky a bez obvodu',
      () => {
        const d = Object.values(p.devices).find((x) => x.mounting === 'wall')!;
        return {
          ...p,
          connections: {},
          devices: { ...p.devices, [d.id]: { ...d, heightMm: null } },
        };
      },
    ],
  ])('%s', (name, make) => {
    const x = make();
    const list = findingsOf(x);
    const report = detail(x, 'validate_project', {}, opts, true) as unknown as {
      total: number;
      findings: Finding[];
      bySeverity: Record<string, number>;
      byArea: Record<string, number>;
    };
    expect(tally(report.findings)).toEqual(tally(list));
    expect(report.total).toBe(list.length);
    if (name === 'stovky nálezů') expect(list.length).toBeGreaterThan(300);
    // skupiny v panelu nic neztratí ani nezdvojí
    const rows = findingRows(x, list);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(groupFindings(rows, 'all', 'all').flatMap((g) => g.rows)).toHaveLength(list.length);
    for (const [area, n] of Object.entries(report.byArea))
      expect(groupFindings(rows, 'all', area as 'plan').flatMap((g) => g.rows)).toHaveLength(n);
  });
  it('projekt bez objektů hlásí nejvýš chybějící hodnoty pravidel', () => {
    expect(findingsOf(empty as Project).every((f) => f.entity.kind !== 'device')).toBe(true);
    expect(groupFindings([], 'all', 'all')).toEqual([]);
  });
});

it('každý nález domu má místo nápravy, text i název skupiny', () => {
  for (const { f, target } of findingRows(p, findingsOf(p))) {
    expect(target, f.code).not.toBeNull();
    if (f.ruleId === 'CABLE') expect(cs.cable.finding).toHaveProperty(f.code);
    else {
      expect(cs.findings).toHaveProperty(f.code);
      expect(cs.findings.group).toHaveProperty(f.code);
    }
  }
});

it('přechod otevře místo nápravy a filtr zůstane', () => {
  useFindingNav.setState({ severity: 'warning', area: 'panel', open: ['x'], scroll: 40 });
  const rows = findingRows(p, findingsOf(p));
  const by = (area: string) => rows.find((r) => r.target?.area === area)!;
  store().setFindingsOpen(true);
  expect(openFinding(by('panel'), 3)).toBe(true);
  expect(store()).toMatchObject({ mainView: 'panel', findingsOpen: false });
  expect(openFinding(by('plan'), 4)).toBe(true);
  expect(store().mainView).toBe('plan');
  expect(openFinding(by('project'), 5)).toBe(true);
  expect(store().helpOpen).toBe(true);
  expect(useFindingNav.getState()).toMatchObject({
    severity: 'warning',
    area: 'panel',
    scroll: 40,
    current: { index: 5 },
  });
  // dřív rozbalené skupiny zůstanou a přibude skupina otevřeného nálezu, kam vede cesta zpět
  const { f } = by('project');
  const { open } = useFindingNav.getState();
  expect(open).toContain('x');
  expect(open).toContain(`${f.severity}/${f.ruleId}/${f.code}`);
  expect(new Set(open).size).toBe(open.length);
});

it('nález smazaného objektu nevybere jiný', () => {
  const row = findingRows(p, findingsOf(p)).find((r) => r.f.entity.kind === 'device')!;
  const id = row.f.entity.kind === 'device' ? row.f.entity.id : '';
  const devices = Object.fromEntries(Object.entries(p.devices).filter(([k]) => k !== id));
  store().replace({ ...p, devices });
  store().select({ kind: 'room', id: Object.keys(p.rooms)[0] as Id });
  const before = store().selection;
  expect(findingTarget(store().project, row.f)).toBeNull();
  expect(openFinding(row, 0)).toBe(false);
  expect(store().selection).toEqual(before);
  expect(useFindingNav.getState().current).toBeNull();
});

it('jiný projekt začíná od začátku seznamu', () => {
  useFindingNav.setState({ severity: 'error', scroll: 9 });
  store().replace({ ...p, id: 'jiny' as Id });
  expect(useFindingNav.getState()).toMatchObject({ severity: 'all', scroll: 0 });
});
