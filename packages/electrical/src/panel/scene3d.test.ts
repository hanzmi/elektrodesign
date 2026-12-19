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
import { movePanelDevice, updateEnclosure } from './commands';
import { ILLUSTRATIVE_3D, MODULE_MM, panelScene, sectionX, terminalLabels } from './scene3d';
import type { PanelWiring, TerminalGroup } from './wiring';

function setup() {
  const ids = createSeededIdGenerator(5);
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
  run(createPanel({ id: panelId, deviceId: dev, label: 'RP' }));
  const pd = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, place: true, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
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

const C = ILLUSTRATIVE_3D;

describe('panelScene – 3D scéna rozvaděče (M7c)', () => {
  it('skříň bez zadaných rozměrů se odvodí z řad × modulů a orientačních konstant', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.rows).toBe(2);
    expect(sc.modulesPerRow).toBe(12);
    expect(sc.enclosure.dimensionsFromModel).toBe(false);
    expect(sc.enclosure.w).toBeCloseTo(12 * MODULE_MM + 2 * C.marginMm);
    expect(sc.enclosure.h).toBeCloseTo(2 * C.rowPitchMm + 2 * C.marginMm);
    expect(sc.enclosure.d).toBeGreaterThan(C.deviceDepthMm);
    expect(sc.rails).toHaveLength(2);
    // lišty jsou vodorovně vycentrované a horní řada je nahoře
    expect(sc.rails[0]!.y).toBeGreaterThan(sc.rails[1]!.y);
    expect(sc.rails[0]!.x).toBeCloseTo((sc.enclosure.w - 12 * MODULE_MM) / 2);
    expect(sc.rails[0]!.length).toBeCloseTo(12 * MODULE_MM);
  });

  it('zadané rozměry skříně (dimensionsMm) mají přednost', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 3, modulesPerRow: 18 }));
    s.patchEnclosure({ dimensionsMm: [600, 750, 140] });
    const sc = panelScene(s.p, s.panelId);
    expect(sc.enclosure).toMatchObject({ w: 600, h: 750, d: 140, dimensionsFromModel: true });
    expect(sc.rails[0]!.x).toBeCloseTo((600 - 18 * MODULE_MM) / 2);
    // pole řad je svisle vycentrované
    const mid = (sc.rails[0]!.y + sc.rails[2]!.y) / 2;
    expect(mid).toBeCloseTo(375);
  });

  it('přístroj stojí na liště podle slotu; šířka = moduly × 17,5 mm', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const fi = s.pd('rcd', 'FI1', { poles: 4 });
    const fa = s.pd('breaker', 'FA1', { poles: 1, rcdId: fi });
    s.run(movePanelDevice({ id: fa, row: 1, index: 5 }));
    const sc = panelScene(s.p, s.panelId);
    const box = sc.devices.find((d) => d.id === fa)!;
    const rail = sc.rails[1]!;
    expect(box).toMatchObject({ kind: 'breaker', label: 'FA1', row: 1 });
    expect(box.w).toBeCloseTo(MODULE_MM);
    expect(box.x).toBeCloseTo(rail.x + 5 * MODULE_MM);
    expect(box.h).toBeCloseTo(C.deviceHeightMm);
    expect(box.d).toBeCloseTo(C.deviceDepthMm);
    // svisle na střed lišty, zezadu opřený o lištu
    expect(box.y + box.h / 2).toBeCloseTo(rail.y);
    expect(box.z).toBeCloseTo(rail.z + rail.depth);
    const rcd = sc.devices.find((d) => d.id === fi)!;
    expect(rcd.w).toBeCloseTo(4 * MODULE_MM);
  });

  it('nerozmístěné přístroje a přístroje mimo řady se do scény nedají', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const a = s.pd('breaker', 'FA1', { poles: 1 });
    s.run(addPanelDevice({ id: 'x' as Id, panelId: s.panelId, kind: 'breaker', label: 'FA2' }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.devices.map((d) => d.id)).toEqual([a]);
  });

  it('dvířka kryjí čelo skříně a otáčejí se kolem levé hrany', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sc.door).toMatchObject({
      hingeX: 0,
      z: sc.enclosure.d,
      w: sc.enclosure.w,
      h: sc.enclosure.h,
    });
  });

  it('řez: 0 = bez řezu, 1 = celá šířka; mimo rozsah se ořízne', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const sc = panelScene(s.p, s.panelId);
    expect(sectionX(sc, 0)).toBe(0);
    expect(sectionX(sc, 0.5)).toBeCloseTo(sc.enclosure.w / 2);
    expect(sectionX(sc, 2)).toBeCloseTo(sc.enclosure.w);
    expect(sectionX(sc, -1)).toBe(0);
  });

  it('neznámý rozvaděč vyhodí chybu', () => {
    const s = setup();
    expect(() => panelScene(s.p, 'nope' as Id)).toThrow();
  });
});

const group = (panelDeviceId: Id, label: string, conductors = ['L', 'N', 'PE']): TerminalGroup => ({
  panelDeviceId,
  channel: 1,
  circuit: `RP/${label}`,
  label,
  cable: null,
  conductors,
  block: 'lnpe',
  nBar: 'main',
  ownNPe: false,
});

function wiring(extra: Partial<PanelWiring>): PanelWiring {
  return {
    incoming: {
      source: null,
      conductors: ['L1', 'L2', 'L3', 'N', 'PE'],
      penSplit: false,
      met: false,
    },
    links: [],
    blocks: { lnpe: 0, ll: 0, feedThrough: 0, fuse: 0 },
    nBars: [{ id: 'main', label: 'N', count: 0 }],
    neutralFeeds: [],
    supplyNeutrals: [],
    supplyEarths: [],
    buses: [],
    peCount: 0,
    peRail: 0,
    phases: {},
    terminals: [],
    fuses: [],
    outputs: [],
    ...extra,
  };
}

/** Každý úsek trasy je rovnoběžný s jednou osou (vodiče vedou pravoúhle). */
function orthogonal(points: [number, number, number][]) {
  return points.slice(1).every((q, i) => {
    const p0 = points[i]!;
    return [0, 1, 2].filter((k) => Math.abs(q[k]! - p0[k]!) > 1e-6).length <= 1;
  });
}

describe('panelScene – vodiče ve 3D', () => {
  function wired() {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const q = s.pd('mainSwitch', 'Q1', { poles: 3 });
    const fi = s.pd('rcd', 'FI01', { poles: 4 });
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi });
    const fa2 = s.pd('breaker', 'FA02', { rcdId: fi });
    const fa3 = s.pd('breaker', 'FA03', { poles: 1 });
    s.run(movePanelDevice({ id: fa3, row: 1, index: 0 }));
    const w = wiring({
      links: [
        { from: null, to: q, kind: 'wire' },
        { from: q, to: fi, kind: 'wire' },
        { from: q, to: fa3, kind: 'wire' },
        { from: fi, to: fa1, kind: 'busbar' },
        { from: fi, to: fa2, kind: 'busbar' },
      ],
      terminals: [group(fa1, 'FA01'), group(fa3, 'FA03')],
    });
    return { s, q, fi, fa1, fa2, fa3, w };
  }

  it('bez zapojení nejsou vodiče ani svorkovnice', () => {
    const { s } = wired();
    const sc = panelScene(s.p, s.panelId);
    expect(sc.wires).toEqual([]);
    expect(sc.terminals).toEqual([]);
    expect(sc.busbars).toEqual([]);
  });

  it('svorkovnice nad řadami přístrojů zvětší odvozenou skříň', () => {
    const { s, w } = wired();
    const bare = panelScene(s.p, s.panelId);
    const sc = panelScene(s.p, s.panelId, w);
    expect(sc.terminalRails.length).toBeGreaterThanOrEqual(1);
    expect(sc.enclosure.h).toBeCloseTo(bare.enclosure.h + sc.terminalRails.length * C.rowPitchMm);
    // svorkovnice je nad horní řadou přístrojů
    expect(sc.terminalRails[0]!.y).toBeGreaterThan(sc.rails[0]!.y);
    // přívod (5 žil), PE, N a dvě skupiny po třech
    const labels = [...new Set(sc.terminals.map((t) => t.group))];
    expect(labels).toEqual(['incoming', 'PE', 'N', 'FA01', 'FA03']);
    expect(sc.terminals.filter((t) => t.group === 'incoming').map((t) => t.conductor)).toEqual([
      'L1',
      'L2',
      'L3',
      'N',
      'PE',
    ]);
  });

  it('vodič mezi přístroji, z přívodu a vývod ke svorkám; propojka zvlášť', () => {
    const { s, q, fi, fa1, fa3, w } = wired();
    const sc = panelScene(s.p, s.panelId, w);
    const kinds = sc.wires.map((x) => `${x.kind}:${x.from ?? 'in'}>${x.to}`);
    expect(kinds).toEqual([
      `incoming:in>${q}`,
      `wire:${q}>${fi}`,
      `wire:${q}>${fa3}`,
      `output:${fa1}>FA01`,
      `output:${fa3}>FA03`,
      `bar:in>PE`,
      `bar:in>N`,
    ]);
    expect(sc.busbars).toHaveLength(1);
    expect(sc.busbars[0]).toMatchObject({ from: fi, to: [fa1, expect.any(String)] });
    for (const x of sc.wires) {
      expect(x.points.length).toBeGreaterThanOrEqual(2);
      expect(orthogonal(x.points), x.kind).toBe(true);
    }
  });

  it('vodič začíná a končí na přístroji: vstup jističe nahoře, výstup vypínače dole', () => {
    const { s, q, fa3, w } = wired();
    const sc = panelScene(s.p, s.panelId, w);
    const dq = sc.devices.find((d) => d.id === q)!;
    const df = sc.devices.find((d) => d.id === fa3)!;
    const wire = sc.wires.find((x) => x.from === q && x.to === fa3)!;
    const [a, b] = [wire.points[0]!, wire.points.at(-1)!];
    expect(a[1]).toBeCloseTo(dq.y); // spodní hrana vypínače
    expect(a[0]).toBeGreaterThan(dq.x);
    expect(a[0]).toBeLessThan(dq.x + dq.w);
    expect(b[1]).toBeCloseTo(df.y + df.h); // samostatný jistič napájený shora
    expect(b[0]).toBeGreaterThan(df.x);
    expect(b[0]).toBeLessThan(df.x + df.w);
    // trasa mezi řadami nevede skrz přístroje: svislé úseky jsou mimo pole nebo v portech
    const out = sc.wires.find((x) => x.kind === 'output' && x.from === fa3)!;
    const term = sc.terminals.find((t) => t.group === 'FA03' && t.conductor === 'L')!;
    const end = out.points.at(-1)!;
    expect(end[0]).toBeGreaterThan(term.x);
    expect(end[0]).toBeLessThan(term.x + term.w);
    // vodič přichází do svorky zespodu
    expect(end[1]).toBeCloseTo(sc.terminalRails[term.row]!.y - C.terminalHeightMm / 2);
  });

  it('svorky se zalomí do dalších řad, když se nevejdou na šířku', () => {
    const { s, fa1, w } = wired();
    const many = Array.from({ length: 30 }, (_, i) => group(fa1, `FA01.${i + 1}`));
    const sc = panelScene(s.p, s.panelId, { ...w, terminals: many });
    expect(sc.terminalRails.length).toBeGreaterThan(1);
    const field = sc.rails[0]!;
    for (const t of sc.terminals) {
      expect(t.x).toBeGreaterThanOrEqual(field.x - 1e-6);
      expect(t.x + t.w).toBeLessThanOrEqual(field.x + field.length + 1e-6);
    }
  });

  it('fáze, N a PE: každá žíla má svůj vodič, svorky N vedou na svou přípojnici', () => {
    const { s, q, fi, fa1, fa2, fa3, w } = wired();
    const own = (id: Id, label: string, nBar: Id | 'main') => ({
      ...group(id, label),
      nBar,
      ownNPe: true,
    });
    const sc = panelScene(s.p, s.panelId, {
      ...w,
      incoming: { source: null, conductors: ['L1', 'L2', 'L3', 'PEN'], penSplit: true, met: true },
      phases: { [q]: ['L1', 'L2', 'L3'], [fi]: ['L1', 'L2', 'L3'], [fa1]: ['L1'], [fa2]: ['L2'] },
      nBars: [
        { id: 'main', label: 'N', count: 3 },
        { id: fi, label: 'N FI01', count: 2 },
      ],
      neutralFeeds: [{ id: fi, bar: 'main' }],
      terminals: [own(fa1, 'FA01', fi), own(fa3, 'FA03', 'main')],
    });
    const of = (kind: string) =>
      sc.wires.filter((x) => x.kind === kind).map((x) => `${x.core}>${x.to}`);
    expect(of('incoming')).toEqual([`L1>${q}`, `L2>${q}`, `L3>${q}`]);
    // barva vývodu = fáze jističe, bez údaje zůstane L
    expect(of('output')).toEqual(['L1>FA01', 'L>FA03']);
    expect(of('neutral')).toEqual(['N>N FI01', `N>${fi}`, 'N>N FI01', 'N>N']);
    expect(of('bar')).toEqual(['PE>PE', 'N>N', 'PE>MET']);
    // svorku vývodu na přípojnici chrániče zvýrazní jistič i jeho chránič
    expect(
      sc.wires.find((x) => x.kind === 'neutral' && x.deviceIds.includes(fa1))!.deviceIds,
    ).toEqual([fa1, fi]);
    // přípojnice na koncích vodičů a popisky skupin svorek
    const onBar = (key: string) => sc.wires.filter((x) => x.bars.includes(key)).length;
    expect(onBar(`N:${fi}`)).toBe(2); // N z chrániče a svorka FA01
    expect(onBar('N:main')).toBe(3); // propojka z PE, N do chrániče a svorka FA03
    expect(onBar('PE')).toBe(3); // PEN, propojka na N a MET
    const labels = terminalLabels(sc.terminals);
    expect(labels.filter((x) => x.bar).map((x) => x.text)).toEqual(['PE', 'N', 'N FI01', 'MET']);
    expect(labels.filter((x) => !x.bar).map((x) => x.text)).toEqual(['incoming', 'FA01', 'FA03']);
    // zuby hřebenové propojky jen na odebíraných fázích, póly chrániče na jeden modul
    const teeth = sc.busbars[0]!.teeth;
    expect(teeth.map((x) => x.core)).toEqual(['L1', 'L1', 'L2', 'L2']);
    expect(teeth[2]!.x - teeth[0]!.x).toBeCloseTo(MODULE_MM);
    for (const x of sc.wires) {
      expect(orthogonal(x.points), x.kind).toBe(true);
      for (const [px, py] of x.points) {
        expect(px).toBeGreaterThan(0);
        expect(px).toBeLessThan(sc.enclosure.w);
        expect(py).toBeGreaterThan(0);
        expect(py).toBeLessThan(sc.enclosure.h);
      }
    }
  });

  it('úzká skříň s mnoha vývody: svazky se zhustí a zůstanou ve skříni', () => {
    const { s, fa3, w } = wired();
    s.patchEnclosure({ dimensionsMm: [12 * MODULE_MM + 20, 700, 120] });
    const many = Array.from({ length: 30 }, (_, i) => group(fa3, `FA03.${i + 1}`));
    const sc = panelScene(s.p, s.panelId, { ...w, terminals: many });
    expect(sc.wires.filter((x) => x.kind === 'output')).toHaveLength(30);
    for (const x of sc.wires)
      for (const [px] of x.points) {
        expect(px).toBeGreaterThan(sc.enclosure.wall);
        expect(px).toBeLessThan(sc.enclosure.w - sc.enclosure.wall);
      }
  });
});
