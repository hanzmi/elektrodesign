import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  History,
} from '@ed/core';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, createPanel, updatePanelDevice } from '../connection-commands';
import { collectFindings } from '../findings';
import { updateEnclosure } from './commands';
import { type ImportPanelPayload, acceptPanelReview, importPanel, planPanelImport } from './import';

function setup() {
  const ids = createSeededIdGenerator(77);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'I' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1], ctx = user) => {
    p = execute(p, cmd, ctx).state;
  };
  const dev = ids.next();
  run(
    placeDevice({
      id: dev,
      floorId,
      catalogCode: 'GEN-RZV',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 1500,
    }),
  );
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: dev, label: 'RG' }));
  return {
    get p() {
      return p;
    },
    set p(v: Project) {
      p = v;
    },
    run,
    panelId,
    ids,
    user,
  };
}

const devicesOf = (p: Project, panelId: Id) =>
  Object.values(p.panelDevices).filter((d) => d.panelId === panelId);

function payload(panelId: Id): ImportPanelPayload {
  return {
    panelId,
    enclosure: {
      manufacturer: 'Hager',
      type: 'VF',
      mounting: 'flush',
      dimensionsMm: [550, 600, 100],
      ip: 'IP30',
      maxCurrentA: 63,
      modulesExtra: 24,
      reserveNotes: ['Rezerva pro FVE'],
    },
    devices: [
      { label: 'FI1', kind: 'rcd', ratedCurrentA: 40, poles: 4, residualMa: 30, rcdType: 'A' },
      {
        label: 'FA1',
        kind: 'breaker',
        characteristic: 'B',
        ratedCurrentA: 16,
        poles: 1,
        breakingKa: 10,
        description: 'ZÁSUVKY KUCHYŇ',
        feederCable: 'CYKY-J 3x2,5',
        rcdLabel: 'FI1',
        reason: 'sloupec u x 120 pt',
      },
      {
        label: 'FA10',
        kind: 'breaker',
        characteristic: 'B',
        ratedCurrentA: 10,
        poles: 1,
        description: 'SVĚTLA',
        rcdLabel: 'FI1',
      },
      {
        label: 'FA10',
        kind: 'breaker',
        characteristic: 'B',
        ratedCurrentA: 10,
        poles: 1,
        description: 'SVĚTLA 2',
        rcdLabel: 'FI1',
      },
      {
        label: 'FA20',
        kind: 'rcbo',
        characteristic: 'B',
        ratedCurrentA: 16,
        poles: 2,
        residualMa: 30,
        rcdType: 'A',
        note: 'Venkovní zásuvka',
      },
    ],
  };
}

describe('import rozvaděče z výkresu (M7a, Q39)', () => {
  it('do prázdného rozvaděče vytvoří přístroje jako návrh ke kontrole a doplní skříň', () => {
    const s = setup();
    s.run(importPanel(payload(s.panelId)));
    const ds = devicesOf(s.p, s.panelId);
    expect(ds).toHaveLength(5);
    for (const d of ds)
      expect(d).toMatchObject({ origin: 'auto', locked: false, review: 'pending' });
    const fi = ds.find((d) => d.label === 'FI1')!;
    const fa1 = ds.find((d) => d.label === 'FA1')!;
    expect(fa1).toMatchObject({
      kind: 'breaker',
      characteristic: 'B',
      ratedCurrentA: 16,
      poles: 1,
      breakingKa: 10,
      description: 'ZÁSUVKY KUCHYŇ',
      feederCable: 'CYKY-J 3x2,5',
      rcdId: fi.id,
      reason: 'sloupec u x 120 pt',
    });
    // dvojí FA10 z výkresu zůstane – duplicitu ukáže kontrola
    expect(ds.filter((d) => d.label === 'FA10').map((d) => d.description)).toEqual([
      'SVĚTLA',
      'SVĚTLA 2',
    ]);
    expect(ds.find((d) => d.label === 'FA20')).toMatchObject({ kind: 'rcbo', rcdId: null });
    // rozmístěno na lišty
    for (const d of ds) expect(d.slot).not.toBeNull();
    expect(s.p.panels[s.panelId]!.enclosure).toMatchObject({
      manufacturer: 'Hager',
      type: 'VF',
      mounting: 'flush',
      dimensionsMm: [550, 600, 100],
      ip: 'IP30',
      maxCurrentA: 63,
      modulesExtra: 24,
      reserveNotes: ['Rezerva pro FVE'],
    });
  });

  it('import je jeden krok zpět', () => {
    const s = setup();
    const before = s.p;
    const h = new History(s.p);
    h.execute(importPanel(payload(s.panelId)), s.user);
    expect(devicesOf(h.state, s.panelId)).toHaveLength(5);
    h.undo();
    expect(h.state).toEqual(before);
  });

  it('opakovaný import aktualizuje navržené přístroje, ruční a zamčené nechá a rozdíl vrátí v plánu', () => {
    const s = setup();
    s.run(importPanel(payload(s.panelId)));
    const ds = devicesOf(s.p, s.panelId);
    const fa1 = ds.find((d) => d.label === 'FA1')!;
    const fa20 = ds.find((d) => d.label === 'FA20')!;
    const fi = ds.find((d) => d.label === 'FI1')!;
    // uživatel upraví FA1 (převezme ho) a zamkne FA20
    s.run(updatePanelDevice({ id: fa1.id, ratedCurrentA: 20 }));
    s.p = { ...s.p, panelDevices: { ...s.p.panelDevices, [fa20.id]: { ...fa20, locked: true } } };
    // a ručně doplní vlastní přístroj
    s.run(addPanelDevice({ panelId: s.panelId, kind: 'breaker', label: 'FA99' }));

    const next = payload(s.panelId);
    next.devices = next.devices.map((d) =>
      d.label === 'FI1'
        ? { ...d, ratedCurrentA: 63 }
        : d.label === 'FA1' || d.label === 'FA20'
          ? { ...d, ratedCurrentA: 25 }
          : d,
    );
    const plan = planPanelImport(s.p, next);
    expect(plan.create).toHaveLength(0);
    expect(plan.update.map((u) => u.id).sort()).toEqual(
      ds
        .filter((d) => d.id !== fa1.id && d.id !== fa20.id)
        .map((d) => d.id)
        .sort(),
    );
    expect(plan.kept).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: fa1.id,
          label: 'FA1',
          reason: 'manual',
          fields: ['ratedCurrentA'],
        }),
        expect.objectContaining({
          id: fa20.id,
          index: 4,
          label: 'FA20',
          reason: 'locked',
          fields: ['ratedCurrentA'],
        }),
      ]),
    );

    s.run(importPanel(next));
    expect(s.p.panelDevices[fi.id]).toMatchObject({ ratedCurrentA: 63, review: 'pending' });
    expect(s.p.panelDevices[fa1.id]).toMatchObject({ ratedCurrentA: 20, origin: 'manual' });
    expect(s.p.panelDevices[fa20.id]).toMatchObject({ ratedCurrentA: 16, locked: true });
    // ručně přidaný přístroj, který ve výkresu není, zůstane
    expect(devicesOf(s.p, s.panelId).some((d) => d.label === 'FA99')).toBe(true);
    expect(devicesOf(s.p, s.panelId)).toHaveLength(6);
  });

  it('zadané údaje skříně nepřepíše, jen doplní chybějící; rozdíl je v plánu', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, manufacturer: 'ABB', mounting: 'surface' }));
    const plan = planPanelImport(s.p, payload(s.panelId));
    expect(plan.enclosureKept.sort()).toEqual(['manufacturer', 'mounting']);
    s.run(importPanel(payload(s.panelId)));
    expect(s.p.panels[s.panelId]!.enclosure).toMatchObject({
      manufacturer: 'ABB',
      mounting: 'surface',
      type: 'VF',
      ip: 'IP30',
    });
  });

  it('nový přístroj se přidá na volné místo, rozmístění ostatních se nemění', () => {
    const s = setup();
    s.run(importPanel(payload(s.panelId)));
    const slots = Object.fromEntries(devicesOf(s.p, s.panelId).map((d) => [d.id, d.slot]));
    const next = payload(s.panelId);
    next.devices.push({ label: 'FA30', kind: 'breaker', characteristic: 'C', ratedCurrentA: 32 });
    s.run(importPanel(next));
    for (const [id, slot] of Object.entries(slots))
      expect(s.p.panelDevices[id as Id]!.slot).toEqual(slot);
    const fa30 = devicesOf(s.p, s.panelId).find((d) => d.label === 'FA30')!;
    expect(fa30).toMatchObject({ origin: 'auto', review: 'pending' });
    expect(fa30.slot).not.toBeNull();
  });

  it('odmítne zamčený rozvaděč, neexistující chránič a neplatné hodnoty', () => {
    const s = setup();
    const bad = payload(s.panelId);
    bad.devices[1] = { ...bad.devices[1]!, rcdLabel: 'FI9' };
    expect(() => s.run(importPanel(bad))).toThrow('FI9');
    const neg = payload(s.panelId);
    neg.devices[1] = { ...neg.devices[1]!, ratedCurrentA: -1 };
    expect(() => s.run(importPanel(neg))).toThrow('kladné');
    s.p = {
      ...s.p,
      panels: { ...s.p.panels, [s.panelId]: { ...s.p.panels[s.panelId]!, locked: true } },
    };
    expect(() => s.run(importPanel(payload(s.panelId)))).toThrow('zamčený');
  });

  it('dvojí označení z výkresu (FA10 v RG) ukáže kontrola jako PANEL.CONSISTENCY:duplicateLabel (Q40)', () => {
    const s = setup();
    s.run(importPanel(payload(s.panelId)));
    const findings = collectFindings(s.p, {
      itemOf: (code) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
      profile: loadBuiltinProfile('CZ-2026-12'),
    });
    expect(findings).toContainEqual(
      expect.objectContaining({
        ruleId: 'PANEL.CONSISTENCY',
        code: 'duplicateLabel',
        severity: 'error',
        params: { panel: 'RG', label: 'FA10' },
      }),
    );
  });

  it('přijetí návrhu: vybrané nebo všechny přístroje rozvaděče, bez zamčení a bez změny původu', () => {
    const s = setup();
    s.run(importPanel(payload(s.panelId)));
    const [first, ...rest] = devicesOf(s.p, s.panelId);
    s.run(acceptPanelReview({ panelId: s.panelId, ids: [first!.id] }));
    expect(s.p.panelDevices[first!.id]).toMatchObject({
      review: 'accepted',
      origin: 'auto',
      locked: false,
    });
    for (const d of rest) expect(s.p.panelDevices[d.id]!.review).toBe('pending');
    s.run(acceptPanelReview({ panelId: s.panelId }));
    for (const d of devicesOf(s.p, s.panelId)) expect(d.review).toBe('accepted');
  });
});
