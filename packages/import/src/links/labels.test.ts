import { describe, expect, it } from 'vitest';
import type { PdfPage, PdfText } from '../pdf/types';
import { parseCircuitLabel, parseCircuitLabels } from './labels';

const t = (str: string, x = 0, y = 0, angleDeg = 0): PdfText => ({
  str,
  at: { x, y },
  angleDeg,
  sizePt: 7.6,
});

describe('popisky obvodů z výkresu elektroinstalace', () => {
  it('rozpozná rozvaděč, přístroj a pořadí na vývodu', () => {
    expect(parseCircuitLabel('RP/FA20.1')).toEqual({
      text: 'RP/FA20.1',
      panel: 'RP',
      device: 'FA20',
      order: 1,
    });
    expect(parseCircuitLabel(' RG/FA2 ')).toEqual({
      text: 'RG/FA2',
      panel: 'RG',
      device: 'FA2',
      order: null,
    });
    expect(parseCircuitLabel('RG/FARB')).toMatchObject({ panel: 'RG', device: 'FARB' });
    // jiná přípona než číslo (tlačítko u vývodu FA41): popisek platí, pořadí není
    expect(parseCircuitLabel('RP/FA41.TL')).toEqual({
      text: 'RP/FA41.TL',
      panel: 'RP',
      device: 'FA41',
      order: null,
    });
    expect(parseCircuitLabel('R2/FI01.12')).toMatchObject({
      panel: 'R2',
      device: 'FI01',
      order: 12,
    });
  });

  it('jiné texty s lomítkem nebere (kabely, jističe, měřítko, kóty)', () => {
    for (const s of [
      'CYKY-J 3x2,5',
      'B16A/1',
      '40/4/0,03',
      '1 : 50',
      'RP',
      'RP/',
      '/FA1',
      'rp/fa1',
      'RP/FA1.x',
      'RP/FA1/2',
    ])
      expect(parseCircuitLabel(s)).toBeNull();
  });

  it('ze stránky vrátí popisky s polohou a úhlem v pořadí výkresu', () => {
    const page: PdfPage = {
      widthPt: 100,
      heightPt: 100,
      generator: null,
      paths: [],
      texts: [t('1 : 50'), t('RP/FA20.1', 10, 20), t('RG/FA6.2', 30, 40, 90), t('B16A/1')],
    };
    expect(parseCircuitLabels(page)).toEqual([
      {
        text: 'RP/FA20.1',
        panel: 'RP',
        device: 'FA20',
        order: 1,
        at: { x: 10, y: 20 },
        angleDeg: 0,
      },
      {
        text: 'RG/FA6.2',
        panel: 'RG',
        device: 'FA6',
        order: 2,
        at: { x: 30, y: 40 },
        angleDeg: 90,
      },
    ]);
  });
});
