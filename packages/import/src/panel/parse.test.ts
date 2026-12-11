import { describe, expect, it } from 'vitest';
import type { PdfPage, PdfText } from '../pdf/types';
import { parsePanelPage, resolveFeeds } from './parse';

const h = (str: string, x: number, y: number, sizePt = 3.3): PdfText => ({
  str,
  at: { x, y },
  angleDeg: 0,
  sizePt,
});
const v = (str: string, x: number, y: number, sizePt = 7.2): PdfText => ({
  str,
  at: { x, y },
  angleDeg: 90,
  sizePt,
});

/** Malé schéma: přívod, QA1, chránič FI01 se sběrnicí nad FA2–FA3, RCBO FA4, vývod FARX. */
function page(): PdfPage {
  const texts: PdfText[] = [
    h('ROZVADĚČ - RX', 120, 54, 10.8),
    h('3+N+PE~50Hz, 230/400V, TN-S, Ik<6kA', 130, 67, 5.4),
    v('Hlavní přívod z RP', 80, 485),
    v('CYKY-J 5x6', 86, 406, 8.2),
    h('QA1', 100, 180),
    h('3/40A', 100, 189),
    h('II. STUPEŇ', 150, 195, 3.6),
    h('FI01', 360, 110),
    h('40/4/0,03', 360, 115),
    h('30mA', 360, 120),
    h('(A)', 371, 120),
    // vývody
    ...[
      ['FARX', 200, 'B20A/3', 'ROZVADĚČ X', 'CYKY-J 5x6'],
      ['FA1', 240, 'B16A/3', '1 - WALL BOX (VÝVOD)', 'CYKY-J 5x4'],
      ['FA2', 380, 'B16A/1', '2 - ZÁSUVKY', 'CYKY-J 3x2,5'],
      ['FA3', 420, 'B16A/1', '3 - REZERVA', null],
    ].flatMap(([d, x, b, desc, cab]) => [
      h(d as string, x as number, 200),
      h(b as string, x as number, 205),
      h('6', x as number, 210),
      h('kA', (x as number) + 4.5, 210),
      v(desc as string, (x as number) - 15, 484),
      ...(cab ? [v(cab as string, (x as number) - 5, 406, 8.2)] : []),
    ]),
    h('FA4', 460, 200),
    h('B10/1+N', 460, 205),
    h('30mA', 460, 210),
    h('(A)', 471, 210),
    v('4 - OSVĚTLENÍ', 445, 484),
    v('CYKY-J 3x1,5', 466, 406, 8.2),
    v('JIŠTĚNÍ BUDE PROVEDENO', 223, 230, 5.7),
    v('DLE POŽADAVKU VÝROBCE ZAŘÍZENÍ', 230, 230, 5.7),
    h('Rozvodnice pro zapuštěnou montáž HAGER VU24NE', 37, 593, 10.8),
    h('min. 24 TE MOD', 37, 606, 10.8),
    h('- Krytí IP30/20B', 37, 620, 10.8),
  ];
  return {
    widthPt: 1000,
    heightPt: 800,
    generator: null,
    texts,
    paths: [
      {
        index: 0,
        closed: false,
        segments: [{ kind: 'line', a: { x: 355, y: 146 }, b: { x: 430, y: 146 } }],
        style: { widthPt: 2.83, stroke: '#000000', fill: null, dash: [], layer: null },
      },
    ],
  };
}

describe('rozpoznání rozvaděče ze schématu', () => {
  it('hlavička, skříň, chránič se sběrnicí, vývody se sloupci a RCBO', () => {
    const r = parsePanelPage(page());
    expect(r.panel).toMatchObject({
      designation: 'RX',
      network: 'TN-S',
      fedFrom: { panel: 'RP', output: null, cable: 'CYKY-J 5x6' },
      mainSwitch: { designation: 'QA1', poles: 3, ratedA: 40 },
      spd: { type: 'II' },
      enclosure: { manufacturer: 'Hager', type: 'VU24NE', modulesMin: 24, ip: 'IP30/20B' },
    });
    expect(r.panel.enclosure.mounting).toBe('flush');
    expect(r.rcds).toMatchObject([
      { designation: 'FI01', ratedA: 40, poles: 4, residualMa: 30, type: 'A', outputs: ['2', '3'] },
    ]);
    const by = (d: string) => r.outputs.find((o) => o.designation === d)!;
    expect(by('FARX')).toMatchObject({ number: null, kind: 'feeder', rcd: null });
    expect(by('FA1')).toMatchObject({
      number: '1',
      description: 'WALL BOX (VÝVOD)',
      kind: 'feeder',
      breaker: { curve: 'B', ratedA: 16, poles: '3', breakingKa: 6 },
      cable: { type: 'CYKY-J', cores: 5, crossSectionMm2: 4 },
      note: 'Jištění bude provedeno dle požadavku výrobce zařízení.',
    });
    expect(by('FA2').rcd).toBe('FI01');
    expect(by('FA3')).toMatchObject({ kind: 'reserve', cable: null, rcd: 'FI01' });
    expect(by('FA4')).toMatchObject({
      breaker: { curve: 'B', ratedA: 10, poles: '1+N' },
      rcd: { integrated: true, residualMa: 30, type: 'A' },
      cable: { cores: 3, crossSectionMm2: 1.5 },
    });
    expect(by('FA4').breaker).not.toHaveProperty('breakingKa');
  });

  it('napájecí vývod z nadřazeného rozvaděče podle označení FA<rozvaděč>', () => {
    const rx = parsePanelPage(page());
    const rp = parsePanelPage(page());
    rp.panel.designation = 'RP';
    rp.outputs.push({ ...rp.outputs[0]!, designation: 'FARX' });
    resolveFeeds([rx, rp]);
    expect(rx.panel.fedFrom?.output).toBe('FARX');
  });
});
