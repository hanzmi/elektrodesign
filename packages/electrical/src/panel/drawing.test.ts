import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, createPanel } from '../connection-commands';
import { updateEnclosure } from './commands';
import type { CircuitRow } from './circuits';
import { type DrawingText, type PanelDrawing, SHEET, panelDrawing } from './drawing';

function setup() {
  const ids = createSeededIdGenerator(17);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'Dům' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const dev = ids.next();
  run(
    placeDevice({
      id: dev,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-RZV',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 1500,
    }),
  );
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: dev, label: 'RG' }));
  const pd = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
    /** Jen pro test: údaje skříně z importu výkresu (v15), které běžný příkaz nemění. */
    patchEnclosure(e: Partial<Project['panels'][Id]['enclosure']>) {
      const panel = p.panels[panelId]!;
      p = {
        ...p,
        panels: { ...p.panels, [panelId]: { ...panel, enclosure: { ...panel.enclosure, ...e } } },
      };
    },
    panelId,
    pd,
  };
}

const row = (circuit: string, panelDeviceId: Id, extra: Partial<CircuitRow> = {}): CircuitRow => ({
  circuit,
  panelDeviceId,
  channel: 1,
  protection: null,
  poles: null,
  rcd: null,
  phase: null,
  deviceIds: [],
  rooms: [],
  cableTypes: [],
  feederCables: [],
  feederBlinds: [],
  feederLed: [],
  lengthMm: null,
  powerW: null,
  powerMissing: 0,
  ibA: null,
  ...extra,
});

/** Překlad pro test: klíč a parametry, aby šlo ověřit, co se kam napsalo. */
const tr = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;
const meta = { date: '2026-12-11' };

const texts = (d: PanelDrawing): DrawingText[] =>
  d.sheets.flatMap((s) => s.items.filter((i): i is DrawingText => i.kind === 'text'));
const textsOf = (d: PanelDrawing, id: Id) => {
  const c = d.columns.find((x) => x.panelDeviceId === id)!;
  const sheet = d.sheets[c.sheet]!;
  return sheet.items
    .filter((i): i is DrawingText => i.kind === 'text' && Math.abs(i.x - c.x) < SHEET.col / 2)
    .map((i) => i.text);
};

/** Rozvaděč sestavený podle výkresu RG z fixtures (bez soukromých dat). */
function rg() {
  const s = setup();
  const B16 = { characteristic: 'B', ratedCurrentA: 16, breakingKa: 6 };
  const qa1 = s.pd('mainSwitch', 'QA1', { ratedCurrentA: 40, poles: 3 });
  const fv = s.pd('spd', 'FV01', { description: 'Přepěťová ochrana II. stupeň' });
  const farb = s.pd('breaker', 'FARB', {
    ...B16,
    ratedCurrentA: 20,
    poles: 3,
    feederCable: 'CYKY-J 5x6',
    description: 'ROZVADĚČ BAZÉN (VÝVOD)',
  });
  const fa1 = s.pd('breaker', 'FA1', {
    ...B16,
    poles: 3,
    feederCable: 'CYKY-J 5x4',
    description: 'WALL BOX (VÝVOD)',
  });
  const fa2 = s.pd('breaker', 'FA2', { ...B16, poles: 3, feederCable: 'CYKY-J 5x4' });
  const fa3 = s.pd('rcbo', 'FA3', {
    characteristic: 'B',
    ratedCurrentA: 16,
    poles: 2,
    residualMa: 30,
    rcdType: 'A',
    feederCable: 'CYKY-J 3x2,5',
    description: 'ZÁSUVKA 230V 16A - TUV',
  });
  const fi = s.pd('rcd', 'FI01', { ratedCurrentA: 40, poles: 4, residualMa: 30, rcdType: 'A' });
  const group = ['FA4', 'FA5', 'FA6', 'FA7', 'FA8', 'FA9'].map((l) =>
    s.pd('breaker', l, { ...B16, poles: 1, rcdId: fi, feederCable: 'CYKY-J 3x2,5' }),
  );
  const fa10a = s.pd('rcbo', 'FA10', { characteristic: 'B', ratedCurrentA: 10, poles: 2 });
  const fa10b = s.pd('rcbo', 'FA10', { characteristic: 'B', ratedCurrentA: 10, poles: 2 });
  s.run(
    updateEnclosure({
      panelId: s.panelId,
      manufacturer: 'HAGER',
      type: 'VU48NE',
      rows: 4,
      modulesPerRow: 12,
      mounting: 'flush',
    }),
  );
  s.patchEnclosure({
    modulesExtra: 8,
    dimensionsMm: [755, 348, 95],
    ip: 'IP30/20B',
    maxCurrentA: 63,
  });
  // FA9 je rezerva: bez obvodu a bez popisu
  const rows = [
    row('RG/FA4', group[0]!, { rooms: ['Vjezd'] }),
    row('RG/FA5', group[1]!),
    row('RG/FA6', group[2]!),
    row('RG/FA7', group[3]!),
    row('RG/FA8', group[4]!),
    row('RG/FA10', fa10a, { cableTypes: ['CYKY-J 3x1,5'] }),
    row('RG/FA10', fa10b),
  ];
  return { s, ids: { qa1, fv, farb, fa1, fa2, fa3, fi, group, fa10a, fa10b }, rows };
}

describe('jednopólové schéma jako výkres (M8a)', () => {
  it('sloupce v pořadí přívod, SPD, 3P vývody, ostatní podle čísla; chránič nad svou skupinou', () => {
    const { s, ids, rows } = rg();
    const d = panelDrawing(s.p, s.panelId, rows, tr, meta);
    expect(d.sheets).toHaveLength(1);
    expect(d.columns.map((c) => c.label)).toEqual([
      'QA1',
      'FV01',
      'FA1',
      'FA2',
      'FARB',
      'FA3',
      'FA4',
      'FA5',
      'FA6',
      'FA7',
      'FA8',
      'FA9',
      'FA10',
      'FA10',
    ]);
    const xs = d.columns.map((c) => c.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    // chránič je nad středem své skupiny
    const fi = d.groups.find((g) => g.panelDeviceId === ids.fi)!;
    const gx = d.columns.filter((c) => ids.group.includes(c.panelDeviceId!)).map((c) => c.x);
    expect(fi.x).toBeCloseTo((gx[0]! + gx.at(-1)!) / 2);
    expect(fi.x1).toBe(gx[0]);
    expect(fi.x2).toBe(gx.at(-1));
    // vše uvnitř listu
    for (const c of d.columns) expect(c.x).toBeLessThan(SHEET.width - SHEET.margin);
  });

  it('texty sloupců jako na výkresu: označení, jištění, vypínací schopnost, chránič, kabel, popis', () => {
    const { s, ids, rows } = rg();
    const d = panelDrawing(s.p, s.panelId, rows, tr, meta);
    expect(textsOf(d, ids.fa1)).toEqual(
      expect.arrayContaining(['FA1', 'B16A/3', '6 kA', 'CYKY-J 5x4', 'WALL BOX (VÝVOD)']),
    );
    expect(textsOf(d, ids.fa3)).toEqual(
      expect.arrayContaining(['FA3', 'B16A/1+N', '30mA (A)', 'CYKY-J 3x2,5']),
    );
    expect(textsOf(d, ids.qa1)).toEqual(expect.arrayContaining(['QA1', '40A/3']));
    // kabel z tabulky obvodů, když přístroj nemá kabel z výkresu; popis z místností
    expect(textsOf(d, ids.fa10a)).toContain('CYKY-J 3x1,5');
    expect(textsOf(d, ids.group[0]!)).toContain('Vjezd');
    // rezerva: jistič bez obvodu a bez popisu
    expect(textsOf(d, ids.group[5]!)).toContain('panelDrawing.reserve');
    // kabel a popis jsou otočené svisle
    const cable = texts(d).find((t) => t.text === 'CYKY-J 5x4')!;
    expect(cable.angle).toBe(-90);
    // chránič: In/póly/IΔn v A a citlivost s typem
    const all = texts(d).map((t) => t.text);
    expect(all).toEqual(expect.arrayContaining(['FI01', '40/4/0,03', '30mA (A)']));
    expect(all).toContain('panelDrawing.title:{"label":"RG"}');
    expect(all).toContain('3+N+PE ~50 Hz, 230/400 V, TN-C-S');
  });

  it('blok skříně jen z vyplněných údajů a razítko s datem, profilem a právní poznámkou', () => {
    const { s, rows } = rg();
    const all = texts(panelDrawing(s.p, s.panelId, rows, tr, meta)).map((t) => t.text);
    expect(all).toEqual(
      expect.arrayContaining([
        'panelDrawing.enclosure:{"name":"HAGER VU48NE"}',
        'panelDrawing.modules:{"modules":48,"extra":8}',
        'panelDrawing.dimensions:{"w":755,"h":348,"d":95}',
        'panelDrawing.ip:{"ip":"IP30/20B"}',
        'panelDrawing.maxCurrent:{"a":63}',
        'Dům',
        'panelDrawing.date:{"date":"2026-12-11"}',
        `panelDrawing.profile:{"profile":"${s.p.rulesProfile}"}`,
        'panelDrawing.legalNote',
        'panelDrawing.sheet:{"n":1,"count":1}',
      ]),
    );
    // nevyplněné údaje se nepíšou
    const empty = setup();
    const t2 = texts(panelDrawing(empty.p, empty.panelId, [], tr, meta)).map((t) => t.text);
    expect(t2.some((t) => t.startsWith('panelDrawing.ip'))).toBe(false);
    expect(t2.some((t) => t.startsWith('panelDrawing.enclosure'))).toBe(false);
  });

  it('mnoho vývodů → další listy A3; skupina chrániče se nedělí, sběrnice pokračuje', () => {
    const s = setup();
    const fis = [1, 2, 3, 4, 5, 6].map((i) =>
      s.pd('rcd', `FI0${i}`, { ratedCurrentA: 40, poles: 4, residualMa: 30 }),
    );
    let n = 1;
    for (const fi of fis)
      for (let i = 0; i < 6; i++)
        s.pd('breaker', `FA${n++}`, { characteristic: 'B', ratedCurrentA: 16, rcdId: fi });
    const d = panelDrawing(s.p, s.panelId, [], tr, meta);
    expect(d.sheets.length).toBeGreaterThanOrEqual(2);
    expect(d.columns).toHaveLength(1 + 36);
    for (const g of d.groups) {
      const cols = d.columns.filter((c) => c.groupId === g.panelDeviceId);
      expect(new Set(cols.map((c) => c.sheet)).size).toBe(1);
    }
    for (const c of d.columns) expect(c.x).toBeLessThan(SHEET.width - SHEET.margin);
    const all = texts(d).map((t) => t.text);
    expect(all).toContain('panelDrawing.continuedTo:{"n":2}');
    expect(all).toContain('panelDrawing.continuedFrom:{"n":1}');
    expect(all).toContain(`panelDrawing.sheet:{"n":2,"count":${d.sheets.length}}`);
  });

  it('je deterministický a klikací oblasti nesou přístroj', () => {
    const { s, ids, rows } = rg();
    const a = panelDrawing(s.p, s.panelId, rows, tr, meta);
    expect(panelDrawing(s.p, s.panelId, rows, tr, meta)).toEqual(a);
    const hitIds = a.sheets.flatMap((sh) => sh.hits.map((h) => h.panelDeviceId));
    expect(hitIds).toEqual(expect.arrayContaining([ids.fa1, ids.fi, ids.fv, ids.qa1]));
  });
});
