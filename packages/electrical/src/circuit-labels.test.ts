import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  type ImportedCircuitLabel,
  acceptCircuitLabels,
  importCircuitLabels,
  planCircuitLabels,
} from './circuit-labels';
import { addPanelDevice, connectDevice, createPanel } from './connection-commands';
import { collectFindings } from './findings';

const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => items.get(code) ?? null;
const profile = loadBuiltinProfile('CZ-2026-12');

function setup() {
  const ids = createSeededIdGenerator(91);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'L' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const place = (code: string, x: number, y = 0) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV', -5000), label: 'RP' }));
  const fa20 = ids.next();
  run(addPanelDevice({ id: fa20, panelId, kind: 'breaker', label: 'FA20' }));
  const fa21 = ids.next();
  run(addPanelDevice({ id: fa21, panelId, kind: 'breaker', label: 'FA21' }));
  return {
    get p() {
      return p;
    },
    run,
    place,
    floorId,
    panelId,
    fa20,
    fa21,
    user,
  };
}

const label = (
  text: string,
  x: number | null = null,
  y: number | null = null,
): ImportedCircuitLabel => {
  const [panelLabel, rest] = text.split('/') as [string, string];
  const [deviceLabel, order] = rest.split('.') as [string, string | undefined];
  return { text, panelLabel, deviceLabel, order: order ? Number(order) : null, x, y };
};

const labelsOf = (p: Project) => Object.values(p.circuitLabels);

describe('popisky obvodů z výkresu (M7b, Q41)', () => {
  it('import vytvoří popisky jako návrh, plán řekne spárované a nespárované', () => {
    const s = setup();
    const labels = [label('RP/FA20.1'), label('RP/FA20.2'), label('RG/FA11.1'), label('RP/FA99')];
    const plan = planCircuitLabels(s.p, { floorId: s.floorId, labels });
    expect(plan.matched).toEqual([0, 1]);
    expect(plan.unmatched).toEqual([2, 3]);
    s.run(importCircuitLabels({ floorId: s.floorId, labels }));
    expect(labelsOf(s.p)).toHaveLength(4);
    for (const l of labelsOf(s.p))
      expect(l).toMatchObject({ floorId: s.floorId, origin: 'auto', review: 'pending' });
    expect(labelsOf(s.p).find((l) => l.text === 'RP/FA20.2')).toMatchObject({
      panelLabel: 'RP',
      deviceLabel: 'FA20',
      order: 2,
      x: null,
      y: null,
    });
  });

  it('nespárovaný popisek je nález LINK.LABEL_WITHOUT_DEVICE; po doplnění přístroje zmizí', () => {
    const s = setup();
    s.run(
      importCircuitLabels({
        floorId: s.floorId,
        labels: [label('RP/FA20.1'), label('RG/FA11.1')],
      }),
    );
    const linkFindings = () =>
      collectFindings(s.p, { itemOf, profile }).filter(
        (f) => f.ruleId === 'LINK.LABEL_WITHOUT_DEVICE',
      );
    const rg11 = labelsOf(s.p).find((l) => l.text === 'RG/FA11.1')!;
    expect(linkFindings()).toEqual([
      {
        ruleId: 'LINK.LABEL_WITHOUT_DEVICE',
        severity: 'error',
        code: 'labelWithoutDevice',
        params: { label: 'RG/FA11.1', panel: 'RG', device: 'FA11' },
        entity: { kind: 'circuitLabel', id: rg11.id },
      },
    ]);
    s.run(addPanelDevice({ panelId: s.panelId, kind: 'breaker', label: 'FA11' }));
    // jiný rozvaděč (RP) – pořád nespárovaný
    expect(linkFindings()).toHaveLength(1);
  });

  it('opakovaný import nahradí navržené popisky podlaží, ruční a zamčené nechá', () => {
    const s = setup();
    s.run(importCircuitLabels({ floorId: s.floorId, labels: [label('RP/FA20.1')] }));
    const [first] = labelsOf(s.p);
    s.run(acceptCircuitLabels({ floorId: s.floorId }));
    expect(s.p.circuitLabels[first!.id]!.review).toBe('accepted');
    s.run(importCircuitLabels({ floorId: s.floorId, labels: [label('RP/FA21.1')] }));
    // přijatý popisek je dál navržený (auto) – nahradí se
    expect(labelsOf(s.p).map((l) => l.text)).toEqual(['RP/FA21.1']);
  });

  it('připojí nejbližší nepřipojený prvek do 1 m podle pořadí na vývodu (Q41)', () => {
    const s = setup();
    const a = s.place('GEN-ZAS-1', 1000, 0);
    const b = s.place('GEN-ZAS-1', 3000, 0);
    const far = s.place('GEN-ZAS-1', 9000, 0);
    const busy = s.place('GEN-ZAS-1', 6000, 0);
    s.run(
      connectDevice({
        deviceId: busy,
        to: { kind: 'panelDevice', panelDeviceId: s.fa21, channel: 1 },
      }),
    );
    const labels = [
      label('RP/FA20.2', 3300, 200), // u b
      label('RP/FA20.1', 1200, 300), // u a
      label('RP/FA20.3', 10500, 0), // 1,5 m od far → nepřipojí
      label('RP/FA20.4', 6100, 0), // u busy – už připojený, nechá
    ];
    const plan = planCircuitLabels(s.p, { floorId: s.floorId, labels, connect: true });
    expect(plan.connections).toEqual([
      { deviceId: a, to: { kind: 'panelDevice', panelDeviceId: s.fa20, channel: 1 } },
      { deviceId: b, to: { kind: 'device', deviceId: a } },
    ]);
    const h = new History(s.p);
    const before = s.p;
    h.execute(importCircuitLabels({ floorId: s.floorId, labels, connect: true }), s.user);
    const conn = (id: Id) => Object.values(h.state.connections).find((c) => c.deviceId === id);
    expect(conn(a)).toMatchObject({
      origin: 'auto',
      to: { kind: 'panelDevice', panelDeviceId: s.fa20 },
    });
    expect(conn(b)).toMatchObject({ origin: 'auto', to: { kind: 'device', deviceId: a } });
    expect(conn(far)).toBeUndefined();
    expect(conn(busy)!.to).toMatchObject({ panelDeviceId: s.fa21 });
    // popisky i připojení zpět jedním krokem
    h.undo();
    expect(h.state).toEqual(before);
  });

  it('bez volby connect nic nepřipojí; odmítne neexistující podlaží', () => {
    const s = setup();
    const a = s.place('GEN-ZAS-1', 1000, 0);
    s.run(importCircuitLabels({ floorId: s.floorId, labels: [label('RP/FA20.1', 1000, 0)] }));
    expect(Object.values(s.p.connections).some((c) => c.deviceId === a)).toBe(false);
    expect(() =>
      s.run(importCircuitLabels({ floorId: 'nope' as Id, labels: [label('RP/FA20.1')] })),
    ).toThrow('Podlaží');
  });
});
