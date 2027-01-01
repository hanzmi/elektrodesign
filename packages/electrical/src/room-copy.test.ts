import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type Point,
  type Project,
  addFloor,
  connectionOfDevice,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addOpening,
  addRoom,
  addWalls,
  createAssembly,
  distance,
  placeDevice,
  resolveDevice,
  updateDevice,
} from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { addControlLink, addPanelDevice, connectDevice, createPanel } from './connection-commands';
import { type RoomCopyOptions, planRoomCopy } from './room-copy';
import { addBusLine, setBusMember, setDeviceInstallMode } from './wiring-commands';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const first = (category: string, knx = false) =>
  DEFAULT_CATALOG_CZ.items.find((i) => i.category === category && i.code.includes('KNX') === knx)!
    .code;
const SOCKET = first('socket');
const SWITCH = first('switch');
const LIGHT = first('luminaire');
const BLIND = first('blind');

/**
 * Dva zrcadlové pokoje vedle sebe (dveře dole u společné stěny, okno nahoře) a třetí větší
 * otočený o 90° dál vpravo. Vnitřní líce jsou 100 mm od os.
 */
function house() {
  const ids = createSeededIdGenerator(77);
  const user: CommandContext = { ids, actor: 'user' };
  let p = createProject({ name: 'T' }, ids);
  const run = (c: Command) => (p = execute(p, c, user).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2700 }));
  const floorId = p.floorOrder[0]!;
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    run(
      addWalls({
        floorId,
        points: [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ],
        closed: true,
        thicknessMm: 200,
        type: 'partition',
      }),
    );
  const wallAt = (at: Point) =>
    Object.values(p.walls).find((w) => {
      const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
      return distance(a, at) + distance(at, b) - distance(a, b) < 1;
    })!;
  const open = (kind: 'window' | 'door', at: Point, widthMm: number) => {
    const w = wallAt(at);
    run(
      addOpening({
        wallId: w.id,
        kind,
        offsetMm: distance(p.wallNodes[w.startNode]!, at),
        widthMm,
        ...(kind === 'window' ? { sillMm: 900, heightMm: 1400 } : {}),
      }),
    );
  };
  const room = (x: number, y: number, name: string): Id => {
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x, y } }, name, type: 'bedroom' }));
    return Object.values(p.rooms).find((r) => r.name === name)!.id;
  };
  rect(0, 0, 4000, 3000);
  rect(10000, 0, 14000, 3000);
  rect(20000, 0, 23500, 4600);
  open('door', { x: 3300, y: 3000 }, 800);
  open('window', { x: 1500, y: 0 }, 1200);
  open('door', { x: 10700, y: 3000 }, 800);
  open('window', { x: 12500, y: 0 }, 1200);
  const a = room(2000, 1500, 'A');
  const b = room(12000, 1500, 'B');
  const c = room(21700, 2300, 'C');
  const onWall = (code: string, at: Point, inside: Point, heightMm = 300): Id => {
    const w = wallAt(at);
    const s = p.wallNodes[w.startNode]!;
    const id = ids.next();
    for (const side of ['left', 'right'] as const) {
      const d = {
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'wall' as const, wallId: w.id, offsetMm: distance(s, at), side },
        mounting: 'wall' as const,
        heightMm,
      };
      const next = execute(p, placeDevice(d), user).state;
      const pose = resolveDevice(next, next.devices[id]!)!.pose;
      if (distance(pose, inside) < distance(at, inside)) {
        run(placeDevice(d));
        return id;
      }
    }
    throw new Error('side');
  };
  const free = (code: string, at: Point, floor = floorId): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: floor,
        catalogCode: code,
        placement: { kind: 'free', ...at, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: 2700,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: free('GEN-RZV', { x: 30000, y: 0 }), label: 'RP' }));
  const din = (data: Omit<Parameters<typeof addPanelDevice>[0], 'panelId' | 'id'>): Id => {
    const id = ids.next();
    run(addPanelDevice({ ...data, id, panelId }));
    return id;
  };
  const on = (deviceId: Id, panelDeviceId: Id, channel = 1) =>
    run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId, channel } }));
  const copy = (o: Partial<RoomCopyOptions> & { targetId: Id }) => {
    const plan = planRoomCopy(p, { sourceId: a, itemOf, ...o }, user)!;
    const next = plan.commands.reduce((s, x) => execute(s, x, user).state, p);
    return { plan, next };
  };
  const pose = (q: Project, id: Id) => resolveDevice(q, q.devices[id]!)!.pose;
  return {
    ids,
    run,
    copy,
    pose,
    onWall,
    free,
    din,
    on,
    a,
    b,
    c,
    floorId,
    get p() {
      return p;
    },
  };
}
const IN_A = { x: 2000, y: 1500 };

describe('kopie místnosti: umístění', () => {
  it('pozná zrcadlovou místnost a prvky položí zrcadlově na líc stěny', () => {
    const h = house();
    const s = h.onWall(SOCKET, { x: 0, y: 1000 }, IN_A);
    const l = h.free(LIGHT, { x: 1600, y: 1200 });
    const { plan, next } = h.copy({ targetId: h.b });
    expect(plan.turn).toBe(4);
    expect(plan.resized).toBe(false);
    expect(plan.items.map((i) => i.state)).toEqual(['place', 'place']);
    const sp = h.pose(next, plan.ids.get(s)!);
    expect(sp.x).toBeCloseTo(13900);
    expect(sp.y).toBeCloseTo(1000);
    expect(h.pose(next, plan.ids.get(l)!)).toMatchObject({ x: 12400, y: 1200 });
    expect(next.devices[plan.ids.get(s)!]).toMatchObject({ heightMm: 300, origin: 'manual' });
    // předloha se nezmění
    expect(next.devices[s]).toEqual(h.p.devices[s]);
  });

  it('v jinak velké místnosti drží odstup od rohu a světlo poměr', () => {
    const h = house();
    const s = h.onWall(SOCKET, { x: 500, y: 0 }, IN_A);
    const l = h.free(LIGHT, { x: 2000, y: 1500 });
    const { plan, next } = h.copy({ targetId: h.c, turn: 1 });
    expect(plan.resized).toBe(true);
    const sp = h.pose(next, plan.ids.get(s)!);
    // 400 mm od rohu před i po otočení
    const corners = [
      [20100, 100],
      [23400, 100],
      [20100, 4500],
      [23400, 4500],
    ].map(([x, y]) => distance({ x: x!, y: y! }, sp));
    expect(Math.min(...corners)).toBeCloseTo(400, 0);
    expect(h.pose(next, plan.ids.get(l)!)).toMatchObject({ x: 21750, y: 2300 });
  });

  it('rámeček zůstane rámečkem a zrcadlení obrátí pořadí', () => {
    const h = house();
    const at = { x: 0, y: 1500 };
    const x = h.onWall(SWITCH, { ...at, y: 1460 }, IN_A, 1100);
    const y = h.onWall(SOCKET, { ...at, y: 1540 }, IN_A, 1100);
    h.run(createAssembly({ deviceIds: [x, y], orientation: 'horizontal', pitchMm: 71 }));
    const source = Object.values(h.p.assemblies)[0]!;
    const { plan, next } = h.copy({ targetId: h.b });
    const made = Object.values(next.assemblies).find((a) => a.id !== source.id)!;
    expect(made.members).toEqual([...source.members].reverse().map((m) => plan.ids.get(m)));
    expect(made).toMatchObject({ pitchMm: 71, heightMm: 1100, orientation: 'horizontal' });
    // poloha členů je zrcadlový obraz
    expect(h.pose(next, plan.ids.get(x)!).y).toBeCloseTo(h.pose(next, x).y, 0);
  });

  it('prvek, který by vyšel do dveří, posune vedle nich a řekne to', () => {
    const h = house();
    // bez zrcadlení vyjde zásuvka vlevo do dveří místnosti B
    const s = h.onWall(SOCKET, { x: 800, y: 3000 }, IN_A);
    const { plan, next } = h.copy({ targetId: h.b, turn: 0 });
    expect(plan.items[0]!.state).toBe('moved');
    expect(h.pose(next, plan.ids.get(s)!).x).toBeCloseTo(11200);
  });

  it.each(['uvnitř', 'venku'])('žaluzie %s patří k odpovídajícímu oknu', (where) => {
    const h = house();
    const flip = (s: 'left' | 'right') =>
      where === 'uvnitř' ? s : s === 'left' ? 'right' : 'left';
    const w = Object.values(h.p.openings).find((o) => o.kind === 'window')!;
    const id = h.ids.next();
    h.run(
      placeDevice({
        id,
        floorId: h.floorId,
        catalogCode: BLIND,
        placement: {
          kind: 'opening',
          openingId: w.id,
          alongMm: 300,
          side: flip(inside(h.p, w.id)),
        },
        mounting: 'wall',
        heightMm: 2300,
      }),
    );
    const b = h.copy({ targetId: h.b });
    expect(b.plan.items[0]!.state).toBe('place');
    const source = h.pose(h.p, id);
    expect(h.pose(b.next, b.plan.ids.get(id)!).x).toBeCloseTo(14000 - source.x);
    expect(h.pose(b.next, b.plan.ids.get(id)!).y).toBeCloseTo(source.y);
    const c = h.copy({ targetId: h.c });
    expect(c.plan.items[0]!.state).toBe('noOpening');
    expect(c.plan.commands).toEqual([]);
  });

  it('opakovaná kopie nic nezdvojí a rozvaděč se nekopíruje', () => {
    const h = house();
    h.onWall(SOCKET, { x: 0, y: 1000 }, IN_A);
    const box = h.free('GEN-RZV', { x: 2000, y: 2000 });
    h.run(createPanel({ id: h.ids.next(), deviceId: box, label: 'R2' }));
    const one = h.copy({ targetId: h.b });
    expect(one.plan).toMatchObject({ boards: 1, existing: [] });
    one.plan.commands.forEach((c) => h.run(c));
    const two = h.copy({ targetId: h.b });
    expect(two.plan.items.map((i) => i.state)).toEqual(['exists']);
    expect(two.plan.commands).toEqual([]);
    expect(two.plan.existing).toHaveLength(1);
  });

  it('přenese parametry prvku a skupinu světel', () => {
    const h = house();
    const x = h.free(LIGHT, { x: 1000, y: 1000 });
    const y = h.free(LIGHT, { x: 3000, y: 1000 });
    const group = h.ids.next();
    h.run(
      updateDevice({ id: x, lightGroupId: group, light: { watts: 9, lumens: 900, beamDeg: 60 } }),
    );
    h.run(updateDevice({ id: y, lightGroupId: group }));
    h.run(setDeviceInstallMode({ deviceId: x, mode: 'hybrid' }));
    const { plan, next } = h.copy({ targetId: h.b });
    const [cx, cy] = [next.devices[plan.ids.get(x)!]!, next.devices[plan.ids.get(y)!]!];
    expect(cx.light).toEqual(h.p.devices[x]!.light);
    expect(cx.installMode).toBe('hybrid');
    expect(cx.lightGroupId).toBe(cy.lightGroupId);
    expect(cx.lightGroupId).not.toBe(group);
  });
});

const inside = (p: Project, openingId: Id): 'left' | 'right' => {
  const w = p.walls[p.openings[openingId]!.wallId]!;
  // okno místnosti A leží nahoře, dovnitř vede kladné y
  return p.wallNodes[w.endNode]!.x > p.wallNodes[w.startNode]!.x ? 'right' : 'left';
};

describe('kopie místnosti: zapojení', () => {
  it('obvod jen v místnosti dostane nový jistič se stejným nastavením a zachová řetěz', () => {
    const h = house();
    const s1 = h.onWall(SOCKET, { x: 0, y: 1000 }, IN_A);
    const s2 = h.onWall(SOCKET, { x: 0, y: 2000 }, IN_A);
    const rcd = h.din({ kind: 'rcd', label: 'FI1' });
    const fa = h.din({ kind: 'breaker', label: 'FA1', rcdId: rcd });
    h.on(s1, fa);
    h.run(connectDevice({ deviceId: s2, to: { kind: 'device', deviceId: s1 } }));
    const { plan, next } = h.copy({ targetId: h.b });
    expect(plan.circuits).toEqual([
      expect.objectContaining({ devices: 2, shared: false, suggested: 'new', mode: 'new' }),
    ]);
    const to = connectionOfDevice(next, plan.ids.get(s1)!)!.to;
    if (to.kind !== 'panelDevice') throw new Error();
    expect(to.panelDeviceId).not.toBe(fa);
    const made = next.panelDevices[to.panelDeviceId]!;
    expect(made).toMatchObject({ kind: 'breaker', rcdId: rcd });
    expect(made.label).not.toBe('FA1');
    expect(connectionOfDevice(next, plan.ids.get(s2)!)!.to).toEqual({
      kind: 'device',
      deviceId: plan.ids.get(s1),
    });
  });

  it('obvod i pro jiné místnosti zůstane společný, volbu jde změnit', () => {
    const h = house();
    const s = h.onWall(SOCKET, { x: 0, y: 1000 }, IN_A);
    const other = h.free(SOCKET, { x: 21000, y: 2000 });
    const fa = h.din({ kind: 'breaker', label: 'FA1' });
    h.on(s, fa);
    h.on(other, fa);
    const same = h.copy({ targetId: h.b });
    const key = same.plan.circuits[0]!.key;
    expect(same.plan.circuits[0]).toMatchObject({ shared: true, mode: 'same' });
    expect(connectionOfDevice(same.next, same.plan.ids.get(s)!)!.to).toMatchObject({
      panelDeviceId: fa,
    });
    const none = h.copy({ targetId: h.b, circuits: { [key]: 'none' } });
    expect(connectionOfDevice(none.next, none.plan.ids.get(s)!)).toBeFalsy();
    const own = h.copy({ targetId: h.b, circuits: { [key]: 'new' } });
    expect(Object.keys(own.next.panelDevices)).toHaveLength(2);
  });

  it('aktor nabídne volný kanál, ovládání a sběrnice se přenesou uvnitř místnosti', () => {
    const h = house();
    const light = h.free(LIGHT, { x: 2000, y: 1500 });
    const away = h.free(LIGHT, { x: 21700, y: 2300 });
    const btn = h.onWall(SWITCH, { x: 0, y: 1000 }, IN_A, 1100);
    const ak = h.din({ kind: 'knxActuator', label: 'AK1', channelType: 'switch', channels: 3 });
    h.on(light, ak, 1);
    h.on(away, ak, 2);
    const line = h.ids.next();
    h.run(addBusLine({ id: line, area: 1, line: 1 }));
    h.run(setBusMember({ member: { kind: 'device', deviceId: btn }, lineId: line, index: 1 }));
    const link = (target: Parameters<typeof addControlLink>[0]['target']) =>
      h.run(addControlLink({ controllerId: btn, target, function: 'switch' }));
    link({ kind: 'channel', panelDeviceId: ak, channel: 1 });
    link({ kind: 'channel', panelDeviceId: ak, channel: 2 });
    const { plan, next } = h.copy({ targetId: h.b });
    expect(connectionOfDevice(next, plan.ids.get(light)!)!.to).toMatchObject({
      panelDeviceId: ak,
      channel: 3,
    });
    const made = Object.values(next.controlLinks).filter(
      (l) => l.controllerId === plan.ids.get(btn),
    );
    expect(made.map((l) => l.target)).toEqual([{ kind: 'channel', panelDeviceId: ak, channel: 3 }]);
    expect(plan.outsideLinks).toBe(1);
    expect(Object.values(next.busMembers).map((m) => m.index)).toEqual([1, 2]);

    plan.commands.forEach((c) => h.run(c));
    const c = h.copy({ targetId: h.c });
    expect(c.plan.circuits[0]!.full).toBe(true);
    expect(connectionOfDevice(c.next, c.plan.ids.get(light)!)).toBeFalsy();
  });

  it('bez obrysu nebo do sebe sama plán není', () => {
    const h = house();
    const ctx: CommandContext = { ids: h.ids, actor: 'user' };
    expect(planRoomCopy(h.p, { sourceId: h.a, targetId: h.a, itemOf }, ctx)).toBeNull();
  });
});
