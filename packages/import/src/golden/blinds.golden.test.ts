import { readFileSync } from 'node:fs';
import {
  type CommandContext,
  type Id,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { importPlan, proposeBlinds } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { detectScale } from '../pdf/scale';
import { ALLPLAN_PROJEKCE_A } from '../profile/defaults';
import { proposeImport } from '../propose/import';
import { buildImportPlan } from '../propose/plan';
import { suggestCrop } from '../propose/walls';
import { hasDum01, readDum01 } from './dum01';

const expected = JSON.parse(
  readFileSync(
    new URL('../../../../fixtures/dum-01-expected/floorplan.expected.json', import.meta.url),
    'utf8',
  ),
) as { blinds: { byCode: Record<string, number> } };

describe.skipIf(!hasDum01)('golden C7: návrh žaluzií z oken dum-01', () => {
  it('ke každému oknu se žaluzií jeden prvek motoru na vnitřní straně, počty podle výpisu', async () => {
    const page = await extractPdfPage(readDum01());
    const scale = detectScale(page.texts)!;
    const crop = suggestCrop(page, ALLPLAN_PROJEKCE_A)!;
    const proposal = proposeImport(page, ALLPLAN_PROJEKCE_A, { mmPerPt: scale.mmPerPt, crop });

    const ids = createSeededIdGenerator(7);
    const user: CommandContext = { ids, actor: 'user' };
    const auto: CommandContext = { ids, actor: 'automation' };
    let p = createProject({ name: 'dum-01' }, ids);
    p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
    const floorId = p.floorOrder[0]! as Id;
    const { payload, skipped } = buildImportPlan(proposal, {
      floorId,
      originMm: { x: 0, y: 0 },
      reason: () => '',
    });
    expect(skipped).toEqual([]);
    p = execute(p, importPlan(payload), user).state;
    p = execute(p, proposeBlinds({ floorId, catalogCode: 'GEN-ZAL-MOTOR' }), auto).state;

    const devs = Object.values(p.devices);
    const byLabel: Record<string, number> = {};
    for (const d of devs) byLabel[d.label] = (byLabel[d.label] ?? 0) + 1;
    expect(byLabel).toEqual(expected.blinds.byCode);

    for (const d of devs) {
      expect(d).toMatchObject({ origin: 'auto', review: 'pending' });
      expect(d.placement.kind).toBe('opening');
      expect(d.heightMm).toBeGreaterThan(0);
    }
    // jedno okno = jeden prvek
    const openingIds = devs.map((d) =>
      d.placement.kind === 'opening' ? d.placement.openingId : '',
    );
    expect(new Set(openingIds).size).toBe(devs.length);

    // opakovaný návrh nic nepřidá
    const again = execute(p, proposeBlinds({ floorId, catalogCode: 'GEN-ZAL-MOTOR' }), auto).state;
    expect(Object.keys(again.devices)).toHaveLength(devs.length);
  });
});
