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
import type { CircuitRow } from './circuits';
import { layoutPanel, updateEnclosure } from './commands';
import type { DrawingItem, DrawingText } from './drawing';
import {
  LABEL_STRIP_MM,
  circuitTableCells,
  circuitTableSheets,
  panelFrontDrawing,
  panelLabelSheets,
} from './documents';
import { MODULE_WIDTH_MM } from './layout';

const tr = (k: string, params?: Record<string, unknown>) =>
  params ? `${k}${JSON.stringify(params)}` : k;
const META = { date: '12. 12. 2026' };

function setup(perRow = 12, rowsCount = 2, extra = 0) {
  const ids = createSeededIdGenerator(21);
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
  const qs = pd('mainSwitch', 'QS1', { poles: 3, ratedCurrentA: 40 });
  const fi = pd('rcd', 'FI01', { poles: 4, ratedCurrentA: 40, residualMa: 30 });
  const fa1 = pd('breaker', 'FA01', {
    poles: 1,
    characteristic: 'B',
    ratedCurrentA: 16,
    rcdId: fi,
    description: 'Zásuvky kuchyň a velmi dlouhý popis vývodu, který se nevejde',
  });
  const fa2 = pd('breaker', 'FA02', {
    poles: 1,
    characteristic: 'B',
    ratedCurrentA: 10,
    rcdId: fi,
  });
  for (let i = 0; i < extra; i++)
    pd('breaker', `FA${10 + i}`, { poles: 1, characteristic: 'B', ratedCurrentA: 16 });
  run(
    updateEnclosure({
      panelId,
      rows: rowsCount,
      modulesPerRow: perRow,
      mounting: null,
      reservePct: null,
      manufacturer: null,
      type: null,
    }),
  );
  run(layoutPanel({ panelId }));
  return { p, panelId, qs, fi, fa1, fa2 };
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

const texts = (items: readonly DrawingItem[]) =>
  items.filter((i): i is DrawingText => i.kind === 'text').map((i) => i.text);

describe('čelní pohled rozvaděče jako výkres (M8c)', () => {
  it('A3, měřítko 1:2, přístroje v šířce podle modulů, označení a jištění', () => {
    const { p, panelId } = setup();
    const d = panelFrontDrawing(p, panelId, tr, META);
    expect(d.sheet.width).toBe(420);
    expect(d.sheet.height).toBe(297);
    expect(d.scale).toBe(2);
    expect(d.fits).toBe(true);
    const t = texts(d.sheet.items);
    expect(t).toContain('panelFront.title{"label":"RG"}');
    expect(t).toContain('panelFront.scale{"scale":2}');
    expect(t).toContain('FA01');
    expect(t).toContain('B16');
    expect(t).toContain('panelDrawing.legalNote');
    // chránič 4 TE = 70 mm → 35 mm na papíře
    const devs = d.sheet.items.filter((i) => i.kind === 'rect' && i.stroke === 'wire');
    const widths = devs.map((i) => (i.kind === 'rect' ? i.w : 0));
    expect(widths).toContain((4 * MODULE_WIDTH_MM) / 2);
    expect(widths).toContain((1 * MODULE_WIDTH_MM) / 2);
    // dvě DIN lišty
    expect(d.sheet.items.filter((i) => i.kind === 'rect' && i.stroke === 'thin')).toHaveLength(2);
  });

  it('velká skříň → 1:5', () => {
    const { p, panelId } = setup(24, 6);
    const d = panelFrontDrawing(p, panelId, tr, META);
    expect(d.scale).toBe(5);
    expect(d.fits).toBe(true);
  });
});

describe('štítky rozvaděče (M8c)', () => {
  it('pásky 1:1 po řadách, buňky v šířce přístroje, označení a zkrácený popis', () => {
    const { p, panelId, fa2 } = setup();
    const sheets = panelLabelSheets(
      p,
      panelId,
      [row('RG/FA02', fa2, { rooms: ['1.01 Kuchyň'] })],
      tr,
      META,
    );
    expect(sheets.length).toBeGreaterThanOrEqual(1);
    const s = sheets[0]!;
    expect(s.width).toBe(210);
    expect(s.height).toBe(297);
    const cells = s.items.filter((i) => i.kind === 'rect' && i.stroke === 'wire');
    expect(cells.every((c) => c.kind === 'rect' && c.h === LABEL_STRIP_MM)).toBe(true);
    expect(cells.map((c) => (c.kind === 'rect' ? c.w : 0))).toContain(MODULE_WIDTH_MM);
    expect(cells.map((c) => (c.kind === 'rect' ? c.w : 0))).toContain(4 * MODULE_WIDTH_MM);
    const t = texts(s.items);
    expect(t).toContain('FA01');
    expect(t).toContain('FI01');
    // popis se zkrátí, místnost doplní chybějící popis
    expect(t.some((x) => x.startsWith('Zásuvky') && x.endsWith('…'))).toBe(true);
    expect(t.some((x) => x.startsWith('1.01'))).toBe(true);
    expect(t).toContain('panelDrawing.legalNote');
  });

  it('řada širší než A4 se rozdělí na části na hranici přístrojů', () => {
    const { p, panelId } = setup(24, 2, 12);
    const sheets = panelLabelSheets(p, panelId, [], tr, META);
    // 21 TE = 367,5 mm → tři části; prázdná druhá řada se netiskne
    expect(sheets.flatMap((s) => texts(s.items)).some((x) => x.includes('"row":2'))).toBe(false);
    const t = sheets.flatMap((s) => texts(s.items));
    expect(t).toContain('panelLabels.strip{"row":1,"part":1,"parts":3}');
    for (const s of sheets)
      for (const i of s.items)
        if (i.kind === 'rect' && i.stroke === 'wire') expect(i.x + i.w).toBeLessThanOrEqual(200);
  });
});

describe('tabulka obvodů (M8c)', () => {
  const rows = (fa1: Id, fa2: Id) => [
    row('RG/FA01', fa1, {
      protection: 'B16',
      poles: 1,
      rcd: 'FI01',
      phase: 'L1',
      cableTypes: ['CYKY-J 3x2,5'],
      lengthMm: 12340,
      rooms: ['1.01 Kuchyň'],
      deviceIds: ['a' as Id, 'b' as Id],
      powerW: 2300,
      ibA: 10,
    }),
    row('RG/FA02', fa2),
  ];

  it('buňky: hlavička a hodnoty, čísla jako čísla, rezerva', () => {
    const { fa1, fa2 } = setup();
    const cells = circuitTableCells(rows(fa1, fa2), tr);
    expect(cells[0]).toEqual([
      'circuits.circuit',
      'circuits.protection',
      'circuits.rcd',
      'circuits.phase',
      'circuits.cable',
      'circuits.lengthM',
      'circuits.rooms',
      'circuits.devices',
      'circuits.power',
      'circuits.ib',
    ]);
    expect(cells[1]).toEqual([
      'RG/FA01',
      'B16 · 1P',
      'FI01',
      'L1',
      'CYKY-J 3x2,5',
      12.3,
      '1.01 Kuchyň',
      2,
      2300,
      10,
    ]);
    expect(cells[2]![7]).toBe('circuits.reserve');
    expect(cells[2]![5]).toBeNull();
  });

  it('PDF listy A4 na šířku, záhlaví na každém listu, pokračování', () => {
    const { p, panelId, fa1, fa2 } = setup();
    const many = Array.from({ length: 60 }, (_, i) => row(`RG/FA${i + 1}`, i % 2 ? fa1 : fa2));
    const sheets = circuitTableSheets(p, panelId, many, tr, META);
    expect(sheets.length).toBeGreaterThan(1);
    for (const [i, s] of sheets.entries()) {
      expect(s.width).toBe(297);
      expect(s.height).toBe(210);
      const t = texts(s.items);
      expect(t).toContain('circuits.circuit');
      expect(t).toContain(`panelDrawing.sheet{"n":${i + 1},"count":${sheets.length}}`);
      expect(t).toContain('panelDrawing.legalNote');
    }
    const all = sheets.flatMap((s) => texts(s.items));
    expect(all).toContain('RG/FA1');
    expect(all).toContain('RG/FA60');
  });
});
