import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableSizing } from '../cable-sizing';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanelDevice,
} from '../connection-commands';
import { collectFindings } from '../findings';
import { loadReport, setCircuitLoad } from '../load-balance';
import { setCircuitPhase } from '../wiring-commands';
import { panelCheck } from './check';
import { layoutPanel, setPanelAccessory, updateEnclosure } from './commands';
import { panelWiring } from './wiring';

const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string) => items.get(code) ?? null;
const profile = loadBuiltinProfile('CZ-2026-12');
/** OEZ LTN B16 1P: 1,8 W podle listu, bez hloubky; Hager MBN116 2,44 W. */
const OEZ = 'OEZ-41640';
const HAGER = 'HAGER-MBN116';

function setup() {
  const ids = createSeededIdGenerator(97);
  let p: Project = createProject({ name: 'S' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP' }));
  const place = (code: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV', 0), label: 'RP' }));
  const add = (label: string, modelCode?: string) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind: 'breaker', label, ...(modelCode && { modelCode }) }));
    return id;
  };
  return {
    run,
    place,
    add,
    panelId,
    id: () => ids.next(),
    enclosure: (f: Omit<Parameters<typeof updateEnclosure>[0], 'panelId'>) =>
      run(updateEnclosure({ panelId, ...f })),
    check: () => panelCheck(p, panelId, { loads: loadReport(p, { itemOf }) }),
    findings: () =>
      collectFindings(p, { itemOf, profile })
        .filter((f) => f.code.startsWith('enclosure') || f.code === 'reserveShort')
        .map((f) => f.code),
    get p() {
      return p;
    },
  };
}

describe('kontrola skříně', () => {
  it('rozměry: vyhovuje, nevyhovuje a nelze ověřit bez údaje', () => {
    const s = setup();
    s.add('FA1', HAGER);
    s.enclosure({ rows: 1, modulesPerRow: 12 });
    s.run(layoutPanel({ panelId: s.panelId }));
    expect(s.check().dimensions.map((d) => d.status)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(s.findings()).toEqual([]);

    s.enclosure({ dimensionsMm: [209, 50, 40] });
    expect(s.check().dimensions[0]).toMatchObject({ status: 'over', needMm: 210, haveMm: 209 });
    expect(s.findings()).toEqual(
      expect.arrayContaining(['enclosure_width', 'enclosure_height', 'enclosure_depth']),
    );
    s.enclosure({ dimensionsMm: [300, 300, 100] });
    expect(s.check().dimensions.map((d) => d.status)).toEqual(['ok', 'ok', 'ok']);
    expect(s.findings()).toEqual([]);

    // přístroj bez listu: rozměr se nedosadí
    s.add('FA2');
    s.run(layoutPanel({ panelId: s.panelId }));
    expect(s.check().dimensions[2]).toMatchObject({ status: 'unknown', missing: ['FA2'] });
  });

  it('rezerva řad odečte svorky a držáky z příslušenství', () => {
    const s = setup();
    for (let i = 1; i <= 8; i++) s.add(`FA${i}`, OEZ);
    s.enclosure({ rows: 1, modulesPerRow: 12, reservePct: 20 });
    s.run(layoutPanel({ panelId: s.panelId }));
    expect(s.check()).toMatchObject({
      rows: [{ row: 0, used: 8, free: 4 }],
      freeModules: 4,
      reserveModules: 3,
    });
    expect(s.findings()).toEqual([]);
    // 2 × 9,5 mm + 2 × 7,2 mm = 33,4 mm → 2 moduly; hřeben místo na liště nezabere
    s.run(setPanelAccessory({ panelId: s.panelId, code: 'PHOENIX-3022218', qty: 2 }));
    s.run(setPanelAccessory({ panelId: s.panelId, code: 'WAGO-2002-2201-098-000', qty: 2 }));
    s.run(setPanelAccessory({ panelId: s.panelId, code: 'OEZ-37379', qty: 1 }));
    expect(s.check()).toMatchObject({ accessoryModules: 2, freeModules: 2 });
    expect(s.findings()).toEqual(['reserveShort']);
  });

  it('ztráty: limit výrobce, jmenovitý proud a provozní proud obvodu', () => {
    const s = setup();
    const fa = s.add('FA1', HAGER);
    s.add('FA2', OEZ);
    expect(s.check().loss).toMatchObject({ status: 'unknown', limitW: null });
    s.enclosure({ maxLossW: 5, maxRiseK: 30 });
    const full = s.check().loss;
    expect(full).toMatchObject({ status: 'ok', riseK: 30, missing: [] });
    expect(full.ratedW).toBeCloseTo(4.24);
    expect(full.loadW).toBeCloseTo(4.24);

    s.enclosure({ maxLossW: 3 });
    expect(s.check().loss.status).toBe('over');
    expect(s.findings()).toEqual(['enclosureLoss']);

    // známý proud 8 A na 16A jističi = čtvrtina jeho ztrát
    s.run(
      connectDevice({
        deviceId: s.place('GEN-SV-STROP', 900),
        to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 },
      }),
    );
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L1' }));
    s.run(setCableSizing({ powerFactor: 1 }));
    s.run(setCircuitLoad({ panelDeviceId: fa, installedW: 1840, demandFactor: 1 }));
    const load = s.check().loss;
    expect(load.ratedW).toBeCloseTo(4.24);
    expect(load.loadW).toBeCloseTo(2.44 / 4 + 1.8);
    expect(load.status).toBe('ok');
  });

  it('přístroj bez ztrát v listu výsledek neschválí, prokázané překročení platí i tak', () => {
    const s = setup();
    s.add('FA1', HAGER);
    s.add('FA2');
    s.enclosure({ maxLossW: 50 });
    expect(s.check().loss).toMatchObject({ status: 'unknown', missing: ['FA2'] });
    s.enclosure({ maxLossW: 1 });
    expect(s.check().loss.status).toBe('over');
  });

  it('objednací čísla: vyjmenuje přístroje bez výrobku a chybějící skříň', () => {
    const s = setup();
    s.add('FA1', OEZ);
    s.add('FA2');
    expect(s.check().order).toMatchObject({ devices: ['FA2'], enclosure: false, complete: false });
    const t = setup();
    t.add('FA1', OEZ);
    t.enclosure({ manufacturer: 'Hager', type: 'X' });
    expect(t.check().order.complete).toBe(true);
  });

  it('hřeben: chránič s jističi za ním a délka v modulech', () => {
    const s = setup();
    const rcdId = s.id();
    s.run(addPanelDevice({ id: rcdId, panelId: s.panelId, kind: 'rcd', label: 'FI1', poles: 4 }));
    for (const label of ['FA1', 'FA2']) s.run(updatePanelDevice({ id: s.add(label, OEZ), rcdId }));
    expect(s.check().combs).toEqual([]);
    s.run(layoutPanel({ panelId: s.panelId }));
    const wiring = panelWiring(s.p, s.panelId, []);
    const { combs } = panelCheck(s.p, s.panelId, { loads: loadReport(s.p, { itemOf }), wiring });
    expect(combs).toMatchObject([{ from: 'FI1', to: ['FA1', 'FA2'], modules: 6 }]);
  });

  it('neplatné údaje skříně příkaz odmítne', () => {
    const s = setup();
    expect(() => s.enclosure({ maxLossW: 0 })).toThrow('kladné');
    expect(() => s.enclosure({ dimensionsMm: [100, -1, 100] })).toThrow('kladné');
    expect(Object.keys(s.p.panels[s.panelId as Id]!.enclosure)).not.toContain('maxLossW');
  });
});
