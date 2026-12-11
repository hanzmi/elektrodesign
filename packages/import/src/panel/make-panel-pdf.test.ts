import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { makePanelPdf } from './make-panel-pdf';
import { parsePanelPage } from './parse';

describe('syntetický výkres rozvaděče přes PDF (pro e2e)', () => {
  it('projde extrakcí i rozpoznáním', async () => {
    const r = parsePanelPage(await extractPdfPage(makePanelPdf()));
    expect(r.panel).toMatchObject({
      designation: 'RX',
      network: 'TN-S',
      mainSwitch: { designation: 'QA1', poles: 3, ratedA: 40 },
      spd: { type: 'II' },
      enclosure: { manufacturer: 'Hager', type: 'VU24NE', ip: 'IP30/20B', mounting: 'flush' },
    });
    expect(r.rcds.map((x) => [x.designation, x.outputs])).toEqual([['FI01', ['2', '3']]]);
    expect(r.outputs.map((o) => o.designation)).toEqual(['FARX', 'FA1', 'FA2', 'FA3', 'FA4']);
    expect(r.outputs.find((o) => o.designation === 'FA1')).toMatchObject({
      description: 'WALL BOX (VÝVOD)',
      cable: { type: 'CYKY-J', cores: 5, crossSectionMm2: 4 },
    });
  });
});
