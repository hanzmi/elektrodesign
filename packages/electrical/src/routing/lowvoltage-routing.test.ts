import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addRoutePath,
  addWalls,
  placeDevice,
  setRouteDiscipline,
  snapToWallFace,
} from '@ed/geometry';
import {
  addRackDevice,
  createRack,
  linkPort,
  setAlarmLink,
  setAlarmUnit,
  setLowVoltageSettings,
} from '@ed/lowvoltage';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, connectDevice, createPanel } from '../connection-commands';
import { setRuleOverride } from '../wiring-commands';
import { cableTable, routeAll } from './index';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;
const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };

/** Místnost 6 × 4 m, žlab pod stropem podél jižní stěny, rack a rozvaděč vlevo, zásuvky vpravo. */
function build() {
  const ids = createSeededIdGenerator(2102);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'S2 routing' }, ids);
  const run = (c: Command) => (p = execute(p, c, user).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 6000, y: 0 },
        { x: 6000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      closed: true,
      thicknessMm: 200,
    }),
  );
  const place = (code: string, x: number, heightMm = 300): Id => {
    const id = ids.next();
    const snap = snapToWallFace(p, floorId, { x, y: 100 }, 400)!;
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'wall', wallId: snap.wallId, offsetMm: snap.offsetMm, side: snap.side },
        mounting: 'wall',
        heightMm,
      }),
    );
    return id;
  };
  const drDev = place('GEN-DR', 600, 1500);
  const rackId = ids.next();
  run(createRack({ id: rackId, deviceId: drDev, label: 'DR1', heightU: 9 }));
  const pp = ids.next();
  run(addRackDevice({ id: pp, rackId, kind: 'patchPanel', ports: 24 }));
  const rzv = place('GEN-RZV', 1200, 1500);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: 'RD' }));
  const fa = ids.next();
  run(addPanelDevice({ id: fa, panelId, kind: 'breaker', label: 'FA1' }));
  const socket = place('GEN-ZAS-1', 4000);
  run(
    connectDevice({ deviceId: socket, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
  );
  const outlet = place('GEN-DZ-2', 5000);
  run(linkPort({ deviceId: outlet, kind: 'data', port: 0, rackDeviceId: pp, rackPort: 0 }));
  run(linkPort({ deviceId: outlet, kind: 'data', port: 1, rackDeviceId: pp, rackPort: 6 }));
  run(
    addRoutePath({
      floorId,
      laying: 'tray',
      zMm: 2400,
      points: [
        { x: 300, y: 300 },
        { x: 5700, y: 300 },
      ],
    }),
  );
  const routeId = Object.keys(p.routes)[0] as Id;
  return {
    get p() {
      return p;
    },
    run,
    ids,
    place,
    outlet,
    socket,
    drDev,
    routeId,
  };
}

const lv = (p: Project) => routeAll(p, opts).filter((c) => c.kind === 'data');

describe('slaboproudé kabely do hvězdy (v2 S2)', () => {
  it('zásuvka 2× RJ45 má dva datové kabely do racku; typ nezvolen = nález, po volbě typ z nastavení', () => {
    const s = build();
    const cables = lv(s.p);
    expect(cables.map((c) => [c.deviceId, c.port, c.toDeviceId, c.status])).toEqual([
      [s.outlet, 0, s.drDev, 'route'],
      [s.outlet, 1, s.drDev, 'route'],
    ]);
    expect(cables[0]!.findings).toContain('typeUnknown');
    s.run(setLowVoltageSettings({ dataCableType: 'U/UTP Cat6' }));
    expect(lv(s.p).map((c) => c.cableType)).toEqual(['U/UTP Cat6', 'U/UTP Cat6']);
  });

  it('trasa jen pro silnoproud slaboproud nepustí, silový kabel jí vede dál', () => {
    const s = build();
    s.run(setRouteDiscipline({ id: s.routeId, discipline: 'electrical' }));
    const all = routeAll(s.p, opts);
    expect(all.filter((c) => c.kind === 'data').every((c) => c.status === 'noRoute')).toBe(true);
    expect(all.find((c) => c.kind === 'power')!.status).toBe('route');
    s.run(setRouteDiscipline({ id: s.routeId, discipline: 'lowVoltage' }));
    const lvOnly = routeAll(s.p, opts);
    expect(lvOnly.find((c) => c.kind === 'power')!.status).toBe('noRoute');
    expect(lvOnly.filter((c) => c.kind === 'data').every((c) => c.status === 'route')).toBe(true);
  });

  it('společná trasa bez oddělení = nález separationMissing; trubka / chránička ho odstraní', () => {
    const s = build();
    expect(lv(s.p).every((c) => c.findings.includes('separationMissing'))).toBe(true);
    expect(routeAll(s.p, opts).find((c) => c.kind === 'power')!.findings).not.toContain(
      'separationMissing',
    );
    s.run(setRouteDiscipline({ id: s.routeId, lvSeparation: 'conduit' }));
    expect(lv(s.p).some((c) => c.findings.includes('separationMissing'))).toBe(false);
  });

  it('délka trvalého spojení se kontroluje jen se zadanou hodnotou (null = nekontroluje se)', () => {
    const s = build();
    expect(lv(s.p).some((c) => c.findings.includes('permanentLinkTooLong'))).toBe(false);
    s.run(setRuleOverride({ ruleId: 'LV.PERMANENT_LINK_MAX', key: 'maxLength_m', value: 1 }));
    expect(lv(s.p).every((c) => c.findings.includes('permanentLinkTooLong'))).toBe(true);
  });

  it('kabelová tabulka: ID podle portu patch panelu, obvod = rack', () => {
    const s = build();
    const rows = cableTable(s.p, opts).rows.filter((r) => r.kind === 'data');
    expect(rows.map((r) => [r.id, r.circuit, r.to, r.port])).toEqual([
      ['DR1/P1.01', 'DR1', 'DR1', 0],
      ['DR1/P1.07', 'DR1', 'DR1', 1],
    ]);
  });
});

describe('kabely zabezpečení (v2 S3)', () => {
  it('hvězda na vstup, sběrnice řetězem, bezdrátový prvek bez kabelu', () => {
    const b = build();
    const at = (code: string, x: number) => b.place(code, x);
    const [ust, ex, mk, kl, sir] = [
      at('GEN-EZS-UST', 1800),
      at('GEN-EZS-EXP', 2400),
      at('GEN-EZS-MK', 3000),
      at('GEN-EZS-KL', 3600),
      at('GEN-EZS-SIR', 4200),
    ];
    const [panel, exp] = [b.ids.next(), b.ids.next()];
    b.run(setAlarmUnit({ id: panel, deviceId: ust, label: 'EZS1', inputs: 8 }));
    b.run(setAlarmUnit({ id: exp, deviceId: ex, panelId: panel, label: 'EX1', inputs: 8 }));
    b.run(setAlarmLink({ deviceId: mk, unitId: exp, input: 1 }));
    b.run(setAlarmLink({ deviceId: kl, unitId: exp, connection: 'bus', afterDeviceId: ex }));
    b.run(setAlarmLink({ deviceId: sir, unitId: panel, connection: 'wireless' }));
    const rows = cableTable(b.p, opts).rows.filter((r) => r.kind === 'alarm');
    const of = (id: Id) => rows.find((r) => r.deviceId === id);
    expect(of(mk)).toMatchObject({
      id: 'EX1.02',
      circuit: 'EX1',
      toDeviceId: ex,
      cableType: 'EIB-YStY 2×2×0,8 Eca (4 kV)',
    });
    expect(of(kl)).toMatchObject({ circuit: 'EX1', toDeviceId: ex, cableType: null });
    expect(of(ex)).toMatchObject({ id: 'EX1', circuit: 'EZS1', toDeviceId: ust });
    expect(of(sir)).toBeUndefined();
  });
});
