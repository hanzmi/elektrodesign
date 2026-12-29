import { DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
import { billOfMaterials } from './bom';
import {
  type ActuatorChannelType,
  type Command,
  type Id,
  type PanelDeviceKind,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanelDevice,
} from './connection-commands';
import {
  connectToDeviceRule,
  connectToPanelDeviceRule,
  ledChannelCount,
  occupancy,
  outputPairRule,
  suggestLedSpan,
  outputUsage,
} from './connections';
import {
  conductorSectionMm2,
  dcBalance,
  devicePowerW,
  ledLoad,
  ledPreviewGroups,
  ledCableType,
  ledChannelLoads,
  ledSizing,
  ledStripPowerW,
  setLedMaxDrop,
} from './led';
import { collectFindings } from './findings';
import { planConnectBehind, planStripLinks, stripFeeds } from './switch-wiring';

const item = (code: string): CatalogItem | null =>
  DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(5);
  let p: Project = createProject({ name: 'T' }, ids);
  const run = (cmd: Command) => (p = execute(p, cmd, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP' }));
  const place = (catalogCode: string): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode,
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: null,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV'), label: 'RP' }));
  const pd = (kind: PanelDeviceKind, channelType: ActuatorChannelType | null, channels: number) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label: 'AK1', channelType, channels }));
    return id;
  };
  const behind = (a: Id, b: Id) => {
    const plan = planConnectBehind(p, item, a, b);
    if (plan.ok) plan.commands.forEach(run);
    return plan;
  };
  const ledOf = (id: Id) => ledChannelCount(item(p.devices[id]!.catalogCode));
  return {
    get p() {
      return p;
    },
    run,
    place,
    pd,
    behind,
    ledOf,
  };
}

const led = { kind: 'knxActuator' as const, channelType: 'ledCv' as const };

describe('LED pásky v katalogu a pravidla', () => {
  it('katalog má pásky 12 a 24 V od jednobarevných po RGB+CCT', () => {
    for (const v of [12, 24])
      expect(
        ['1', 'CCT', 'RGB', 'RGBW', 'RGBCCT'].map((s) => item(`GEN-LED${v}-${s}`)?.led?.channels),
      ).toEqual([1, 2, 3, 4, 5]);
  });

  it('pásek 24 V nejde na jistič, jde na LED CV aktor; digitální ani na něj', () => {
    const rgb = item('GEN-LED24-RGB');
    expect(connectToPanelDeviceRule(rgb, { kind: 'breaker', channelType: null })).toEqual({
      ok: false,
      reason: 'ledSource',
    });
    expect(connectToPanelDeviceRule(rgb, led)).toEqual({ ok: true });
    expect(connectToPanelDeviceRule(rgb, { ...led, channelType: 'switch' }).ok).toBe(false);
    expect(connectToPanelDeviceRule(item('GEN-LED24-DIG'), led).ok).toBe(false);
    expect(
      connectToPanelDeviceRule(item('GEN-LED-ZDR24'), { kind: 'breaker', channelType: null }).ok,
    ).toBe(true);
  });

  it.each([
    ['GEN-LED24-1', 'GEN-LED-ZDR24', null],
    ['GEN-LED24-1', 'GEN-LED-ZDR12', 'ledVoltage'],
    ['GEN-LED24-RGB', 'GEN-LED-ZDR24', 'ledController'],
    ['GEN-LED24-RGB', 'GEN-LED-OVL5', null],
    ['GEN-LED24-RGB', 'GEN-KNX-LED4', null],
    ['GEN-LED24-RGBCCT', 'GEN-KNX-LED4', 'ledChannels'],
    ['GEN-LED24-RGB', 'GEN-LED-OVL1', 'ledChannels'],
    ['GEN-LED24-RGB', 'GEN-LED24-RGB', null],
    ['GEN-LED24-RGB', 'GEN-LED24-1', 'ledChannels'],
    ['GEN-LED5-DIG', 'GEN-LED-OVLD', null],
    ['GEN-LED5-DIG', 'GEN-LED-OVL5', 'ledChannels'],
    ['GEN-LED-OVL5', 'GEN-LED-ZDR24', null],
    ['GEN-LED24-1', 'GEN-ZAS-1', 'ledSource'],
    ['GEN-ZAS-1', 'GEN-LED24-1', 'targetNotPowered'],
  ])('%s za %s → %s', (a, b, reason) => {
    const r = connectToDeviceRule(item(a), item(b));
    expect(r.ok ? null : r.reason).toBe(reason);
  });

  it('napětí se hlídá i přes ovladač', () => {
    const s = setup();
    const ctrl = s.place('GEN-LED-OVL5');
    expect(s.behind(ctrl, s.place('GEN-LED-ZDR12')).ok).toBe(true);
    expect(s.behind(s.place('GEN-LED24-RGB'), ctrl)).toEqual({ ok: false, reason: 'ledVoltage' });
    expect(s.behind(s.place('GEN-LED12-RGB'), ctrl).ok).toBe(true);
    expect(s.behind(ctrl, s.place('GEN-LED-ZDR24'))).toEqual({ ok: false, reason: 'ledVoltage' });
  });

  it('RGB pásek zabere tři kanály vedle sebe', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const rgb = s.place('GEN-LED24-RGB');
    s.run(
      connectDevice({ deviceId: rgb, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 1 } }),
    );
    expect(outputUsage(s.p, ak, undefined, s.ledOf).map((u) => u.led)).toEqual([null, 1, 1, null]);
    expect(occupancy(s.p, ak, undefined, s.ledOf)).toEqual({ used: 3, total: 4 });
    const rule = (code: string, channel: number) => {
      const t = { panelDeviceId: ak, channel };
      const r = outputPairRule(s.p, s.place(code), t, () => null, s.ledOf);
      return r.ok ? null : r.reason;
    };
    expect(rule('GEN-LED24-1', 3)).toBe('ledSpanTaken');
    expect(rule('GEN-LED24-1', 4)).toBeNull();
    expect(rule('GEN-LED24-RGB', 4)).toBe('ledSpanMissing');
    expect(rule('GEN-LED24-RGB', 1)).toBeNull();
  });

  it('každá barva má vlastní, libovolně zvolený kanál', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 8);
    const to = (channel: number, more?: number[]) => ({
      kind: 'panelDevice' as const,
      panelDeviceId: ak,
      channel,
      ...(more ? { more } : {}),
    });
    const cct = s.place('GEN-LED24-CCT');
    s.run(connectDevice({ deviceId: cct, to: to(2, [5]) }));
    expect(outputUsage(s.p, ak, undefined, s.ledOf).map((u) => u.led)).toEqual([
      null,
      null,
      null,
      null,
      2,
      null,
      null,
      null,
    ]);
    const rgb = s.place('GEN-LED24-RGB');
    const rule = (channel: number, more?: number[]) => {
      const r = outputPairRule(s.p, rgb, to(channel, more), () => null, s.ledOf);
      return r.ok ? null : r.reason;
    };
    expect(rule(6)).toBeNull();
    expect(rule(1, [3, 4])).toBeNull();
    expect(rule(1, [3, 5])).toBe('ledSpanTaken');
    expect(rule(1, [3, 3])).toBe('ledSpanSame');
    // návrh přeskočí obsazené kanály; na kanálu stejného pásku převezme jeho kanály
    expect(suggestLedSpan(s.p, rgb, ak, s.ledOf)).toEqual([1, 3, 4]);
    expect(suggestLedSpan(s.p, rgb, ak, s.ledOf, 7)).toEqual([7, 8, 1]);
    expect(suggestLedSpan(s.p, s.place('GEN-LED24-CCT'), ak, s.ledOf, 2)).toEqual([2, 5]);
    expect(() => s.run(connectDevice({ deviceId: rgb, to: to(1, [9, 3]) }))).toThrow(
      'nemá kanál 9',
    );
    expect(() => s.run(connectDevice({ deviceId: rgb, to: to(1, [1, 3]) }))).toThrow('vlastní');
  });
});

describe('příkon pásku a průřez vodiče', () => {
  it('příkon je spotřeba na metr krát délka; bez údajů neznámý', () => {
    const s = setup();
    const a = s.place('GEN-LED24-1');
    expect(ledStripPowerW(s.p, item, a)).toBeNull();
    s.run(updateDevice({ id: a, led: { wattsPerM: 9.6, lengthM: 5 } }));
    expect(ledStripPowerW(s.p, item, a)).toBeCloseTo(48);
    expect(() => s.run(updateDevice({ id: a, led: { wattsPerM: -1, lengthM: 5 } }))).toThrow(
      /kladn/,
    );
  });

  it('barevný pásek: příkon je součet barev, dokud chybí, platí celková spotřeba', () => {
    const s = setup();
    const rgbw = s.place('GEN-LED24-RGBW');
    const set = (colorWattsPerM: (number | null)[]) =>
      s.run(updateDevice({ id: rgbw, led: { wattsPerM: 10, lengthM: 5, colorWattsPerM } }));
    set([4, 4, 4, null]);
    expect(ledStripPowerW(s.p, item, rgbw)).toBeCloseTo(50);
    set([4, 4, 4, 8]);
    expect(ledStripPowerW(s.p, item, rgbw)).toBeCloseTo(100);
    // po výměně pásku za jiný počet barev hodnoty neplatí
    s.run(updateDevice({ id: rgbw, catalogCode: 'GEN-LED24-RGB' }));
    expect(ledStripPowerW(s.p, item, rgbw)).toBeCloseTo(50);
    expect(() => set([4, 0, 4, 8])).toThrow(/kladn/);
  });

  it('úbytek po barvách: plusem proud všech barev, zpět jen proud barvy', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const a = s.place('GEN-LED24-CCT');
    const to = { kind: 'panelDevice' as const, panelDeviceId: ak, channel: 2, more: [3] };
    s.run(connectDevice({ deviceId: a, to }));
    const set = (id: Id, colorWattsPerM?: number[]) =>
      s.run(
        updateDevice({
          id,
          led: { wattsPerM: 30, lengthM: 5, ...(colorWattsPerM ? { colorWattsPerM } : {}) },
        }),
      );
    s.run(setLedMaxDrop({ pct: 7.5 }));
    const cable = () => ({ lengthMm: 20_000, cableType: 'CYKY-O 3×2,5' });
    const size = (id = a) => ledSizing(s.p, item, cable, id)!;
    const V = (ampsMetres: number, mm2: number) => ((ampsMetres / 56 / mm2) * 100) / 24;

    // jen celková spotřeba 150 W: plný proud tam i zpět
    set(a);
    expect(size().chosenPct).toBeCloseTo(V(2 * 6.25 * 20, 2.5));
    expect(size().chosenByColor).toBeNull();
    // 75 W na barvu
    set(a, [15, 15]);
    expect(size().currentA).toBeCloseTo(6.25);
    expect(size().chosenPct).toBeCloseTo(V((6.25 + 3.125) * 20, 2.5));
    expect(size().drops.find((d) => d.sectionMm2 === 1.5)!.dropPct).toBeCloseTo(9.3, 1);
    expect(size().recommendedMm2).toBe(2.5);
    // nestejné barvy: rozhoduje ta s větším proudem
    set(a, [10, 20]);
    const [warm, cold] = size().chosenByColor!;
    expect(warm).toBeCloseTo(V((6.25 + 50 / 24) * 20, 2.5));
    expect(cold).toBeCloseTo(V((6.25 + 100 / 24) * 20, 2.5));
    expect(size().chosenPct).toBe(cold);

    // pásek za páskem: první úsek vede proud obou, bez údajů po barvách se počítá plný proud
    const b = s.place('GEN-LED24-CCT');
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    set(a, [15, 15]);
    set(b, [15, 15]);
    expect(size(b).chosenPct).toBeCloseTo(V((12.5 + 6.25) * 20 + (6.25 + 3.125) * 20, 2.5));
    set(b);
    expect(size(b).chosenPct).toBeCloseTo(V(2 * 12.5 * 20 + 2 * 6.25 * 20, 2.5));
    expect(size(b).chosenByColor).toBeNull();
  });

  it('úbytek po barvách: ke zdroji před ovladačem teče celý proud oběma žilami', () => {
    const s = setup();
    const [psu, ctl, cct] = ['GEN-LED-ZDR24', 'GEN-LED-OVL5', 'GEN-LED24-CCT'].map(s.place);
    s.run(connectDevice({ deviceId: ctl!, to: { kind: 'device', deviceId: psu! } }));
    s.run(connectDevice({ deviceId: cct!, to: { kind: 'device', deviceId: ctl! } }));
    s.run(
      updateDevice({ id: cct!, led: { wattsPerM: null, lengthM: 5, colorWattsPerM: [15, 15] } }),
    );
    const size = ledSizing(
      s.p,
      item,
      () => ({ lengthMm: 10_000, cableType: 'CYKY-O 3×2,5' }),
      cct!,
    )!;
    const ampMetres = 2 * 6.25 * 10 + (6.25 + 3.125) * 10;
    expect(size.chosenPct).toBeCloseTo(((ampMetres / 56 / 2.5) * 100) / 24);
  });

  it('zatížení kanálů: proud barvy i s pásky za ním proti nejvyššímu proudu kanálu', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const a = s.place('GEN-LED24-RGB');
    const b = s.place('GEN-LED24-RGB');
    const to = { kind: 'panelDevice' as const, panelDeviceId: ak, channel: 1, more: [2, 4] };
    s.run(connectDevice({ deviceId: a, to }));
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    const colorWattsPerM = [4.8, 4.8, 9.6];
    s.run(updateDevice({ id: a, led: { wattsPerM: null, lengthM: 5, colorWattsPerM } }));
    const loads = () => ledChannelLoads(s.p, item, ak);
    expect(loads().map((l) => [l.channel, l.color, l.unknown])).toEqual([
      [1, 0, 1],
      [2, 1, 1],
      [4, 2, 1],
    ]);
    s.run(updateDevice({ id: b, led: { wattsPerM: null, lengthM: 5, colorWattsPerM } }));
    expect(loads().map((l) => [l.watts, l.amps])).toEqual([
      [48, 2],
      [48, 2],
      [96, 4],
    ]);
    // bez zadaného proudu kanálu se nic nehlásí
    expect(loads().some((l) => l.over)).toBe(false);
    const codes = () =>
      collectFindings(s.p, { itemOf: item, profile: loadBuiltinProfile('CZ-2026-12') }).filter(
        (f) => f.code === 'ledChannelOver',
      );
    expect(codes()).toEqual([]);
    s.run(updatePanelDevice({ id: ak, channelMaxA: 3 }));
    expect(loads().map((l) => l.over)).toEqual([false, false, true]);
    expect(codes()).toHaveLength(1);
    expect(codes()[0]).toMatchObject({ params: { channel: 'RP/AK1.D', a: '4', maxA: '3' } });
    s.run(updatePanelDevice({ id: ak, channelMaxA: 4 }));
    expect(codes()).toEqual([]);
  });

  it('soupis: pásky v metrech, zdroj na kusy', () => {
    const s = setup();
    for (const lengthM of [5, 2.4, null]) {
      const id = s.place('GEN-LED24-1');
      s.run(updateDevice({ id, led: { wattsPerM: 10, lengthM } }));
    }
    s.place('GEN-LED-ZDR24');
    const rows = billOfMaterials(s.p, DEFAULT_CATALOG_CZ).devices;
    expect(rows.find((r) => r.code === 'GEN-LED24-1')).toMatchObject({
      count: 3,
      lengthM: 7.4,
      missingLength: 1,
    });
    expect(rows.find((r) => r.code === 'GEN-LED-ZDR24')).toMatchObject({
      count: 1,
      lengthM: null,
      missingLength: 0,
    });
  });

  it('zdroj sečte pásky za sebou, jeho vlastní příkon se nepočítá dvakrát', () => {
    const s = setup();
    const src = s.place('GEN-LED-ZDR24');
    const a = s.place('GEN-LED24-1');
    const b = s.place('GEN-LED24-1');
    s.behind(a, src);
    s.behind(b, a);
    s.run(updateDevice({ id: a, led: { wattsPerM: 10, lengthM: 5 } }));
    expect(ledLoad(s.p, item, src)).toEqual({ watts: 50, strips: 2, unknown: 1 });
    expect(devicePowerW(s.p, item, src)).toBe(0);
  });

  it('průřez z délky kabelu od KNX stmívače: 120 W, 24 V, 14 m', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const a = s.place('GEN-LED24-1');
    s.run(
      connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 1 } }),
    );
    s.run(updateDevice({ id: a, led: { wattsPerM: 12, lengthM: 10 } }));
    const cable = () => ({ lengthMm: 14000, cableType: 'CYKY-O 2×1,5' });
    const free = ledSizing(s.p, item, cable, a)!;
    expect(free.currentA).toBeCloseTo(5);
    expect(free.gaps).toEqual(['limit']);
    expect(free.recommendedMm2).toBeNull();
    // 2 · 14 m · 5 A / 56 = 2,5 V·mm²; na 2,5 mm² je to 1 V = 4,17 %
    expect(free.drops.find((d) => d.sectionMm2 === 2.5)!.dropPct).toBeCloseTo(4.167, 2);
    expect(free.chosenPct).toBeCloseTo(6.944, 2);
    s.run(setLedMaxDrop({ pct: 5 }));
    expect(ledSizing(s.p, item, cable, a)!.recommendedMm2).toBe(2.5);
    s.run(setLedMaxDrop({ pct: 4 }));
    expect(ledSizing(s.p, item, cable, a)!.recommendedMm2).toBe(4);
    s.run(setLedMaxDrop({ pct: 0.5 }));
    expect(ledSizing(s.p, item, cable, a)!.recommendedMm2).toBeNull();
  });

  it('pásky za sebou: první úsek nese proud obou', () => {
    const s = setup();
    const src = s.place('GEN-LED-ZDR24');
    const a = s.place('GEN-LED24-1');
    const b = s.place('GEN-LED24-1');
    s.behind(a, src);
    s.behind(b, a);
    for (const id of [a, b]) s.run(updateDevice({ id, led: { wattsPerM: 12, lengthM: 2 } }));
    const cable = () => ({ lengthMm: 10000, cableType: null });
    const r = ledSizing(s.p, item, cable, b)!;
    expect(r.cableMm).toBe(20000);
    // (1 A + 2 A) · 10 m · 2 / 56 / 1 mm² = 1,0714 V
    expect(r.drops.find((d) => d.sectionMm2 === 1)!.dropPct).toBeCloseTo(4.464, 2);
    expect(r.chosenPct).toBeNull();
  });

  it('typ kabelu: žíla na barvu a společný plus, průřez podle nejhoršího pásku za kabelem', () => {
    const s = setup();
    const src = s.place('GEN-LED-ZDR24');
    const a = s.place('GEN-LED24-CCT');
    const b = s.place('GEN-LED24-CCT');
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const to = { kind: 'panelDevice' as const, panelDeviceId: ak, channel: 1 };
    s.run(connectDevice({ deviceId: a, to }));
    s.run(updateDevice({ id: a, led: { wattsPerM: 30, lengthM: 5 } }));
    const cable = (mm: number) => () => ({ lengthMm: mm, cableType: null });
    expect(ledCableType(s.p, item, cable(25200), a)).toBeNull();
    s.run(setLedMaxDrop({ pct: 7.5 }));
    expect(ledCableType(s.p, item, cable(25200), a)).toBe('CYKY-O 3×4');
    // CYKY se vyrábí od 1,5 mm²
    expect(ledCableType(s.p, item, cable(1000), a)).toBe('CYKY-O 3×1,5');
    expect(ledCableType(s.p, item, cable(500000), a)).toBeNull();
    // pásek za páskem: první kabel musí vyhovět i druhému; bez jeho údajů se nehádá
    expect(s.behind(b, a).ok).toBe(true);
    expect(ledCableType(s.p, item, cable(12000), a)).toBeNull();
    s.run(updateDevice({ id: b, led: { wattsPerM: 30, lengthM: 5 } }));
    expect(ledCableType(s.p, item, cable(12000), a)).toBe('CYKY-O 3×6');
    expect(ledCableType(s.p, item, cable(12000), src)).toBeNull();
  });

  it('bez připojení nebo trasy řekne, co chybí', () => {
    const s = setup();
    const a = s.place('GEN-LED24-1');
    expect(ledSizing(s.p, item, () => undefined, a)).toMatchObject({
      gaps: ['power', 'cable', 'limit'],
      drops: [],
    });
    expect(ledSizing(s.p, item, () => undefined, s.place('GEN-LED230'))).toBeNull();
  });

  it('průřez z označení kabelu', () => {
    expect(conductorSectionMm2('CYKY-O 2×1,5')).toBe(1.5);
    expect(conductorSectionMm2('H05VV-F 4G0,75')).toBe(0.75);
    expect(conductorSectionMm2('CYKY-J 5x2.5')).toBe(2.5);
    expect(conductorSectionMm2('J-Y(St)Y 2×2×0,8')).toBeNull();
    expect(conductorSectionMm2('FTP Cat6')).toBeNull();
    expect(conductorSectionMm2(null)).toBeNull();
  });
});

describe('bilance zdrojů 12/24 V', () => {
  it('pásky na LED aktoru napájí zdroje v rozvaděči, pásky za zdrojem ten zdroj', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'ledCv', 4);
    const strip = (code: string, w: number) => {
      const id = s.place(code);
      s.run(updateDevice({ id, led: { wattsPerM: w, lengthM: 10 } }));
      return id;
    };
    const a = strip('GEN-LED24-1', 10);
    s.run(
      connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 1 } }),
    );
    // bez zdroje: potřeba 100 W, výkon 0
    expect(dcBalance(s.p, item).voltages).toMatchObject([
      { voltageV: 24, needW: 100, installedW: 0, short: true },
    ]);
    const gd = s.pd('dcSupply', null, 1);
    expect(dcBalance(s.p, item).noVoltage).toEqual([gd]);
    s.run(updatePanelDevice({ id: gd, dcVoltageV: 24, dcPowerW: 150 }));
    expect(dcBalance(s.p, item).voltages[0]).toMatchObject({ installedW: 150, short: false });

    // místní zdroj 60 W s páskem 80 W je přetížený, i když celkem výkon stačí
    const src = s.place('GEN-LED-ZDR24');
    s.run(updateDevice({ id: src, supplyW: 60 }));
    s.behind(strip('GEN-LED24-1', 8), src);
    const v = dcBalance(s.p, item).voltages[0]!;
    expect(v).toMatchObject({ needW: 180, installedW: 210, short: true });
    expect(v.sources).toHaveLength(2);

    // jiné napětí zvlášť; nepřipojený pásek se jen ohlásí, zdroj bez výkonu také
    const src12 = s.place('GEN-LED-ZDR12');
    s.behind(s.place('GEN-LED12-1'), src12);
    s.place('GEN-LED24-RGB');
    const all = dcBalance(s.p, item);
    expect(all.loose).toBe(1);
    expect(all.voltages[0]).toMatchObject({ voltageV: 12, needW: 0, unknown: 1, unrated: 1 });
  });
});

it('sdílí jas i CCT jen na shodných výstupech včetně navazujícího pásku', () => {
  const s = setup();
  const ak = s.pd('knxActuator', 'ledCv', 8);
  const other = s.pd('knxActuator', 'ledCv', 8);
  const strip = (panelDeviceId: Id, channel: number) => {
    const deviceId = s.place('GEN-LED24-CCT');
    s.run(
      connectDevice({
        deviceId,
        to: { kind: 'panelDevice', panelDeviceId, channel, more: [channel + 2] },
      }),
    );
    return deviceId;
  };
  const a = strip(ak, 1),
    b = strip(ak, 1),
    c = strip(ak, 2),
    d = strip(other, 1);
  const e = s.place('GEN-LED24-CCT');
  s.run(connectDevice({ deviceId: e, to: { kind: 'device', deviceId: a } }));
  const { groups, outputs } = ledPreviewGroups(s.p, item, [a, b, c, d, e]);
  expect(outputs.get(a)).toBe('panel/' + ak + '/1,3');
  expect(groups.get(a)).toBe(groups.get(b));
  expect(groups.get(e)).toBe(groups.get(a));
  expect(new Set(groups.values()).size).toBe(3);
});

it('připojí volný pásek ke stávajícímu přívodu a započítá oba úseky', () => {
  const s = setup();
  const ak = s.pd('knxActuator', 'ledCv', 8);
  const a = s.place('GEN-LED24-1'),
    b = s.place('GEN-LED24-1');
  for (const id of [a, b]) s.run(updateDevice({ id, led: { wattsPerM: 8, lengthM: 2.5 } }));
  s.run(connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 1 } }));
  const plan = planStripLinks(s.p, item, [b, a]);
  expect(plan.links).toEqual([{ deviceId: b, to: { kind: 'device', deviceId: a } }]);
  plan.links.forEach((link) => s.run(connectDevice(link)));
  expect(ledChannelLoads(s.p, item, ak)[0]?.watts).toBe(40);
  expect(planStripLinks(s.p, item, [a, b]).links).toEqual([]);
  const c = s.place('GEN-LED24-RGB');
  expect(planStripLinks(s.p, item, [a, c]).error).toBeTruthy();
  s.run(connectDevice({ deviceId: c, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 2 } }));
  expect(planStripLinks(s.p, item, [a, c]).error).toContain('různé přívody');
});

it('skupina pásků: společný kanál, chybějící přívod, různé kanály a překryv', () => {
  const s = setup();
  const ak = s.pd('knxActuator', 'ledCv', 8);
  const strip = (code: string, channel?: number) => {
    const deviceId = s.place(code);
    if (channel)
      s.run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId: ak, channel } }));
    return deviceId;
  };
  const a = strip('GEN-LED24-CCT', 1),
    b = strip('GEN-LED24-CCT'),
    c = strip('GEN-LED24-CCT', 3);
  expect(stripFeeds(s.p, item, [a, b])).toMatchObject({ state: 'missing', others: [] });
  expect(stripFeeds(s.p, item, [b])).toMatchObject({ state: 'none', feeds: [{ id: b, to: null }] });
  s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
  const joined = stripFeeds(s.p, item, [a, b]);
  expect(joined.state).toBe('shared');
  expect(joined.feeds[1]).toEqual({
    id: b,
    behind: a,
    to: { kind: 'panel', panelDeviceId: ak, channels: [1, 2] },
  });
  expect(stripFeeds(s.p, item, [a, c]).state).toBe('conflict');
  // pásek mimo výběr na stejném kanálu svítí s ním
  expect(stripFeeds(s.p, item, [a]).others).toEqual([b]);
  // jednobarevný pásek jen na jednom z obou kanálů CCT
  const d = s.place('GEN-LED24-1');
  const row = Object.values(s.p.connections).find((x) => x.deviceId === a)!;
  const p: Project = {
    ...s.p,
    connections: {
      ...s.p.connections,
      ['zz' as Id]: {
        ...row,
        id: 'zz' as Id,
        deviceId: d,
        to: { kind: 'panelDevice', panelDeviceId: ak, channel: 2 },
      },
    },
  };
  expect(stripFeeds(p, item, [a, b]).overlaps).toEqual([d]);
});
