import {
  type CommandContext,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  cableOf,
  setCableFree,
  setCableLocked,
  setCableReserves,
  setCableType,
  setRoutingWeight,
} from './cable-commands';

function setup() {
  const ids = createSeededIdGenerator(505);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'K' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const id = ids.next();
  p = execute(
    p,
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-ZAS-1',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
    user,
  ).state;
  return { p, id, user, auto };
}

const frozen = { points: [], edgeIds: [], lengthMm: 1234 };

describe('příkazy kabelů (M4 Q19)', () => {
  it('entita kabelu vznikne jen s rozhodnutím uživatele a zmizí, když žádné nezbude', () => {
    const s = setup();
    let p = execute(
      s.p,
      setCableType({ deviceId: s.id, kind: 'power', cableType: 'CYKY-J 3×4' }),
      s.user,
    ).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ cableType: 'CYKY-J 3×4', origin: 'manual' });
    p = execute(p, setCableType({ deviceId: s.id, kind: 'power', cableType: null }), s.user).state;
    expect(Object.keys(p.cables)).toHaveLength(0);
  });

  it('zamknutí potřebuje uloženou cestu, zamčený kabel nejde vést volně; odemknutí ji zahodí', () => {
    const s = setup();
    expect(() =>
      execute(s.p, setCableLocked({ deviceId: s.id, kind: 'power', locked: true }), s.user),
    ).toThrow();
    let p = execute(
      s.p,
      setCableLocked({ deviceId: s.id, kind: 'power', locked: true, frozen }),
      s.user,
    ).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ locked: true, frozen });
    expect(() =>
      execute(p, setCableFree({ deviceId: s.id, kind: 'power', free: true }), s.user),
    ).toThrow();
    p = execute(p, setCableLocked({ deviceId: s.id, kind: 'power', locked: false }), s.user).state;
    expect(Object.keys(p.cables)).toHaveLength(0);
  });

  it('automatika zámek, rezervy ani váhy nemění', () => {
    const s = setup();
    expect(() =>
      execute(s.p, setCableLocked({ deviceId: s.id, kind: 'power', locked: true, frozen }), s.auto),
    ).toThrow();
    expect(() => execute(s.p, setCableReserves({ boxMm: 300 }), s.auto)).toThrow();
    expect(() =>
      execute(s.p, setRoutingWeight({ key: 'wallCrossingMm', value: 1 }), s.auto),
    ).toThrow();
  });

  it('rezervy a váhy zadá uživatel; null váhu vrátí na výchozí', () => {
    const s = setup();
    let p = execute(s.p, setCableReserves({ boxMm: 300, panelMm: 1000 }), s.user).state;
    expect(p.cableReserves).toEqual({ boxMm: 300, panelMm: 1000 });
    expect(() => execute(p, setCableReserves({ boxMm: -1 }), s.user)).toThrow();
    p = execute(p, setRoutingWeight({ key: 'wallCrossingMm', value: 500 }), s.user).state;
    expect(p.routingWeights).toEqual({ wallCrossingMm: 500 });
    p = execute(p, setRoutingWeight({ key: 'wallCrossingMm', value: null }), s.user).state;
    expect(p.routingWeights).toEqual({});
  });
});
