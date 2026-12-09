import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type LayoutDevice, defaultModules, planPanelLayout } from './layout';

const dev = (
  id: string,
  kind: LayoutDevice['kind'],
  extra: Partial<LayoutDevice> = {},
): LayoutDevice => ({
  id,
  kind,
  label: id,
  poles: null,
  channels: null,
  modules: null,
  rcdId: null,
  slot: null,
  pinned: false,
  ...extra,
});
const enclosure = (
  rows: number | null,
  modulesPerRow: number | null,
  reservePct: number | null = null,
) => ({
  rows,
  modulesPerRow,
  reservePct,
});

describe('výchozí šířky přístrojů v modulech (M5 Q29)', () => {
  it('jistič podle pólů, chránič 2/4, RCBO 2, zadaná šířka má přednost', () => {
    expect(defaultModules(dev('a', 'breaker', { poles: 1 }))).toBe(1);
    expect(defaultModules(dev('a', 'breaker', { poles: 3 }))).toBe(3);
    expect(defaultModules(dev('a', 'breaker'))).toBe(1);
    expect(defaultModules(dev('a', 'rcd', { poles: 2 }))).toBe(2);
    expect(defaultModules(dev('a', 'rcd'))).toBe(4);
    expect(defaultModules(dev('a', 'rcbo'))).toBe(2);
    expect(defaultModules(dev('a', 'breaker', { poles: 1, modules: 1.5 }))).toBe(1.5);
  });
});

describe('automatické rozložení rozvaděče (SPEC Modul 5)', () => {
  it('pořadí: přívod → přepěťová ochrana → hlavní vypínač → chránič s jističi → 3f vývody', () => {
    const devices = [
      dev('FA03', 'breaker', { poles: 3 }),
      dev('FA02', 'breaker', { poles: 1, rcdId: 'FI01' }),
      dev('FI01', 'rcd', { poles: 4 }),
      dev('FA01', 'breaker', { poles: 1, rcdId: 'FI01' }),
      dev('Q1', 'mainSwitch', { poles: 3 }),
      dev('FV1', 'spd', { poles: 4 }),
    ];
    const r = planPanelLayout(devices, enclosure(2, 18));
    const order = Object.entries(r.slots)
      .sort(([, a], [, b]) => a!.row - b!.row || a!.index - b!.index)
      .map(([id]) => id);
    expect(order).toEqual(['FV1', 'Q1', 'FI01', 'FA01', 'FA02', 'FA03']);
    expect(r.slots['FV1']).toEqual({ row: 0, index: 0 });
    expect(r.slots['Q1']).toEqual({ row: 0, index: 4 });
    expect(r.slots['FI01']).toEqual({ row: 0, index: 7 });
    expect(r.slots['FA01']).toEqual({ row: 0, index: 11 });
    expect(r.usedModules).toBe(4 + 3 + 4 + 1 + 1 + 3);
    expect(r.freeModules).toBe(36 - r.usedModules);
    expect(r.issues).toEqual([]);
  });

  it('skupina chránič + jističe se nedělí mezi řady, když se vejde do celé řady', () => {
    const group = [
      dev('FI01', 'rcd', { poles: 4 }),
      ...[1, 2, 3, 4, 5, 6].map((i) => dev(`FA0${i}`, 'breaker', { poles: 1, rcdId: 'FI01' })),
    ];
    const r = planPanelLayout(
      [dev('Q1', 'mainSwitch', { poles: 3 }), dev('FV1', 'spd'), ...group],
      enclosure(2, 12),
    );
    // FV1 (4) + Q1 (3) = 7, skupina má 10 → celá na řadu 1
    expect(r.slots['FI01']).toEqual({ row: 1, index: 0 });
    expect(r.slots['FA06']).toEqual({ row: 1, index: 9 });
    expect(r.issues).toEqual([]);
  });

  it('skupina delší než řada se rozdělí a vznikne nález', () => {
    const group = [
      dev('FI01', 'rcd', { poles: 4 }),
      ...Array.from({ length: 10 }, (_, i) =>
        dev(`FA${i + 1}`, 'breaker', { poles: 1, rcdId: 'FI01' }),
      ),
    ];
    const r = planPanelLayout(group, enclosure(2, 12));
    expect(r.slots['FI01']).toEqual({ row: 0, index: 0 });
    expect(r.slots['FA8']).toEqual({ row: 0, index: 11 });
    expect(r.slots['FA9']).toEqual({ row: 1, index: 0 });
    expect(r.issues).toContainEqual({ kind: 'groupSplit', deviceId: 'FI01' });
  });

  it('KNX a svorky začínají na nové řadě', () => {
    const r = planPanelLayout(
      [
        dev('FA01', 'breaker', { poles: 1 }),
        dev('G1', 'knxPsu'),
        dev('AK1', 'knxActuator', { channels: 8 }),
        dev('XN', 'terminalN'),
      ],
      enclosure(3, 12),
    );
    expect(r.slots['FA01']).toEqual({ row: 0, index: 0 });
    expect(r.slots['G1']).toEqual({ row: 1, index: 0 });
    expect(r.slots['AK1']!.row).toBe(1);
    expect(r.slots['XN']).toEqual({ row: 2, index: 0 });
  });

  it('ručně umístěný (pinned) přístroj zůstane a ostatní ho obtečou', () => {
    const r = planPanelLayout(
      [
        dev('FA01', 'breaker', { poles: 1 }),
        dev('FA02', 'breaker', { poles: 1 }),
        dev('Q1', 'mainSwitch', { poles: 3, slot: { row: 0, index: 1 }, pinned: true }),
      ],
      enclosure(1, 12),
    );
    expect(r.slots['Q1']).toEqual({ row: 0, index: 1 });
    expect(r.slots['FA01']).toEqual({ row: 0, index: 0 });
    expect(r.slots['FA02']).toEqual({ row: 0, index: 4 });
  });

  it('nezadaná skříň → nejmenší typická velikost s rezervou; nevejde-li se, návrh větší skříně', () => {
    const many = Array.from({ length: 20 }, (_, i) => dev(`FA${i + 1}`, 'breaker', { poles: 1 }));
    const auto = planPanelLayout(many, enclosure(null, null, 20));
    expect(auto.rows * auto.modulesPerRow).toBeGreaterThanOrEqual(25);
    expect(auto.freeModules).toBeGreaterThanOrEqual(
      Math.ceil((auto.rows * auto.modulesPerRow * 20) / 100),
    );
    expect(auto.issues).toEqual([]);
    expect(auto.chosenEnclosure).toEqual({ rows: auto.rows, modulesPerRow: auto.modulesPerRow });

    const small = planPanelLayout(many, enclosure(1, 12));
    expect(Object.values(small.slots).filter((s) => s === null)).toHaveLength(8);
    expect(small.issues).toContainEqual(
      expect.objectContaining({ kind: 'noSpace', missingModules: 8 }),
    );
    const suggestion = small.issues.find((i) => i.kind === 'noSpace')!;
    expect(suggestion.kind === 'noSpace' && suggestion.suggested).toBeTruthy();
  });

  it('je deterministické a nezávisí na pořadí vstupu', () => {
    const devices = [
      dev('FI01', 'rcd'),
      dev('FA02', 'breaker', { rcdId: 'FI01' }),
      dev('FA01', 'breaker', { rcdId: 'FI01' }),
      dev('FA10', 'breaker'),
    ];
    const a = planPanelLayout(devices, enclosure(2, 12));
    const b = planPanelLayout([...devices].reverse(), enclosure(2, 12));
    expect(a).toEqual(b);
  });

  it('golden: typický rodinný dům (fixtures/m5/rd-typical.json)', () => {
    const path = fileURLToPath(new URL('../../../../fixtures/m5/rd-typical.json', import.meta.url));
    const fx = JSON.parse(readFileSync(path, 'utf8')) as {
      enclosure: { rows: number | null; modulesPerRow: number | null; reservePct: number | null };
      devices: Partial<LayoutDevice>[];
      expected: {
        rows: number;
        modulesPerRow: number;
        slots: Record<string, { row: number; index: number }>;
      };
    };
    const r = planPanelLayout(
      fx.devices.map((d) => dev(d.id!, d.kind!, d)),
      fx.enclosure,
    );
    expect({ rows: r.rows, modulesPerRow: r.modulesPerRow }).toEqual({
      rows: fx.expected.rows,
      modulesPerRow: fx.expected.modulesPerRow,
    });
    expect(r.slots).toEqual(fx.expected.slots);
    expect(r.issues).toEqual([]);
  });
});
