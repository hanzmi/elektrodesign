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
import { placeDevice, setDeviceFlags, updateDevice } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addControlLink,
  addPanelDevice,
  connectDevice,
  createPanel,
  keyBinding,
} from './connection-commands';
import { planDeviceSwap } from './device-swap';

const custom = {
  ...DEFAULT_CATALOG_CZ.items.find((i) => i.code === 'GEN-ZAS-1')!,
  code: 'VLASTNI',
};
const itemOf = (code: string) =>
  code === custom.code ? custom : (DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null);
let ids = createSeededIdGenerator(9);
let p: Project;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
function place(catalogCode: string): Id {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode,
      placement: { kind: 'free', x: 100, y: 200, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  return id;
}
beforeEach(() => {
  ids = createSeededIdGenerator(9);
  p = createProject({ name: 'Výměna' }, ids);
  run(addFloor({ name: '1.NP' }));
});

describe('výměna výrobku prvku', () => {
  it('změní jen výrobek: poloha, výška, označení i zapojení zůstanou', () => {
    const id = place('GEN-ZAS-1');
    const panelId = ids.next();
    run(createPanel({ id: panelId, deviceId: place('GEN-RZV'), label: 'RP' }));
    const fa = ids.next();
    run(addPanelDevice({ id: fa, panelId, kind: 'breaker', label: 'FA1' }));
    run(
      connectDevice({ deviceId: id, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    run(updateDevice({ id, label: 'Lednice' }));
    const before = p;
    const plan = planDeviceSwap(p, itemOf, id, custom.code);
    expect(plan).toMatchObject({ refusal: null, kept: ['label', 'heightMm'] });
    run(plan.command!);
    expect(p.devices[id]).toEqual({ ...before.devices[id], catalogCode: custom.code });
    expect(p.connections).toEqual(before.connections);
  });
  it('odmítne zamčený prvek, stejný výrobek, jiné použití a jinou montáž', () => {
    const id = place('GEN-ZAS-1');
    const why = (code: string) => planDeviceSwap(p, itemOf, id, code).refusal;
    expect(why('GEN-ZAS-1')).toBe('same');
    expect(why('GEN-SP-1')).toBe('category');
    expect(why('NEZNAMY')).toBe('category');
    const floor = DEFAULT_CATALOG_CZ.items.find(
      (i) => i.category === 'socket' && i.mounting === 'floor',
    )!;
    expect(why(floor.code)).toBe('mounting');
    run(setDeviceFlags({ id, locked: true }));
    expect(why(custom.code)).toBe('locked');
    const strip = place('GEN-LED24-CCT');
    expect(planDeviceSwap(p, itemOf, strip, 'GEN-LED24-1').refusal).toBe('category');
  });
  it('tlačítko s méně klávesami nepustí, když je poslední klávesa použitá', () => {
    const buttons = DEFAULT_CATALOG_CZ.items
      .filter((i) => i.category === 'knxPushbutton' && i.knx?.channels && i.mounting === 'wall')
      .sort((a, b) => b.knx!.channels! - a.knx!.channels!);
    const [big, small] = [buttons[0]!, buttons.at(-1)!];
    expect(big.knx!.channels).toBeGreaterThan(small.knx!.channels!);
    const id = place(big.code);
    expect(planDeviceSwap(p, itemOf, id, small.code).refusal).toBeNull();
    run(
      addControlLink({
        controllerId: id,
        target: { kind: 'device', deviceId: place('GEN-SV-STROP') },
        function: 'switch',
        binding: keyBinding(big.knx!.channels!, false, 'switch'),
      }),
    );
    expect(planDeviceSwap(p, itemOf, id, small.code).refusal).toBe('keys');
  });
});
