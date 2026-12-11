import { createHash } from 'node:crypto';
import {
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { createPanel, importPanel, planCircuitLabels } from '@ed/electrical';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { parseCircuitLabels } from '../links/labels';
import { parsePanelPage, resolveFeeds } from '../panel/parse';
import { panelImportToPayload } from '../panel/to-command';
import { extractPdfPage } from '../pdf/extract';
import { readDum01File, readExpected } from './dum01';

interface LinksExpected {
  source: { file: string; sha256: string; page: number };
  labels: { total: number; byPanel: Record<string, number> };
  unmatched: { match: 'exact'; items: { panel: string; designation: string }[] };
}
interface PanelExpected {
  source: { file: string };
}

const L = readExpected<LinksExpected>('1NP.links.expected.json');
const np = readDum01File(L.source.file);
const rg = readDum01File(readExpected<PanelExpected>('RG.panel.expected.json').source.file);
const rp = readDum01File(readExpected<PanelExpected>('RP.panel.expected.json').source.file);

describe.skipIf(!np || !rg || !rp)('golden M7b: popisky obvodů z výkresu 1.NP', () => {
  it('výkres se nezměnil; 150 popisků (RP 130, RG 20); po importu RG a RP chybí jen RG/FA11', async () => {
    expect(createHash('sha256').update(np!).digest('hex')).toBe(L.source.sha256);
    const labels = parseCircuitLabels(await extractPdfPage(np!, { pageIndex: L.source.page - 1 }));
    expect(labels).toHaveLength(L.labels.total);
    const byPanel: Record<string, number> = {};
    for (const l of labels) byPanel[l.panel] = (byPanel[l.panel] ?? 0) + 1;
    expect(byPanel).toEqual(L.labels.byPanel);

    // projekt s rozvaděči RG a RP importovanými z jejich výkresů
    const imports = [
      parsePanelPage(await extractPdfPage(rg!)),
      parsePanelPage(await extractPdfPage(rp!)),
    ];
    resolveFeeds(imports);
    const ids = createSeededIdGenerator(7);
    const user = { ids, actor: 'user' as const };
    let p: Project = createProject({ name: 'dum-01' }, ids);
    p = execute(p, addFloor({ name: '1.NP' }), user).state;
    const floorId = p.floorOrder[0]!;
    imports.forEach((imp, i) => {
      const dev = ids.next();
      p = execute(
        p,
        placeDevice({
          id: dev,
          floorId,
          catalogCode: 'GEN-RZV',
          placement: { kind: 'free', x: i * 1000, y: 0, rotationDeg: 0 },
          mounting: 'wall',
          heightMm: 1500,
        }),
        user,
      ).state;
      const panelId = ids.next() as Id;
      p = execute(
        p,
        createPanel({ id: panelId, deviceId: dev, label: imp.panel.designation! }),
        user,
      ).state;
      p = execute(p, importPanel(panelImportToPayload(imp, panelId)), user).state;
    });

    const payload = {
      floorId,
      labels: labels.map((l) => ({
        text: l.text,
        panelLabel: l.panel,
        deviceLabel: l.device,
        order: l.order,
        x: null,
        y: null,
      })),
    };
    const plan = planCircuitLabels(p, payload);
    const unmatched = [
      ...new Set(plan.unmatched.map((i) => `${labels[i]!.panel}/${labels[i]!.device}`)),
    ];
    expect(unmatched).toEqual(L.unmatched.items.map((u) => `${u.panel}/${u.designation}`));
  }, 60000);
});
