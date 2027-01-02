import {
  type Command,
  type Id,
  type Project,
  addFloor,
  savePlotRow,
  saveRoof,
  saveVisualView,
  setPlotBoundary,
} from '../../packages/core/src';
import {
  addBusLine,
  addControlLink,
  addPanelDevice,
  connectDevice,
  createPanel,
  setBusMember,
} from '../../packages/electrical/src';
import {
  addOpening,
  addRoom,
  addWalls,
  floorWalls,
  placeDevice,
  roofSites,
  saveEquipment,
  setFloorPlacement,
  updateDevice,
} from '../../packages/geometry/src';

/**
 * Domy pro celkovou přejímku digitálního dvojčete (#362). Všechno je smyšlené. Příkazy jdou po jednom,
 * aby stejný postup prošel přímo i přes MCP.
 */
const rect = (x: number, y: number, w: number, h: number) => [
  ...[
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
];
const id = (n: number) => `0000000000000000000ACC${String(n).padStart(4, '0')}` as Id;
export const ACCEPT = {
  ...{ light: id(1), strip: id(2), button: id(3), cabinet: id(4), panel: id(5), dimmer: id(6) },
  ...{ line: id(7) },
};
const spot = (n: string, x: number, y: number, zMm: number) =>
  savePlotRow({ list: 'points', row: { id: n, state: 'existing', x, y, zMm } });

/** Dům A1 (`house.edc`) doplněný o místnosti, světla, KNX, vybavení, pozemek a kamery. */
export function* acceptA(project: () => Project): Generator<Command> {
  const floorId = project().floorOrder[0]!;
  yield addRoom({
    ...{ floorId, number: '101', name: 'Obývák', type: 'room' },
    boundary: { kind: 'auto', seed: { x: 0, y: 6500 } },
  });
  yield addRoom({
    ...{ floorId, number: '102', name: 'Garáž', type: 'garage' },
    boundary: { kind: 'auto', seed: { x: -6000, y: 4000 } },
  });
  const place = (
    device: Id,
    catalogCode: string,
    x: number,
    y: number,
    mounting: 'wall' | 'ceiling',
  ) =>
    placeDevice({
      ...{ id: device, floorId, catalogCode, mounting, heightMm: null },
      placement: { kind: 'free', x, y, rotationDeg: 0 },
    });
  yield place(ACCEPT.light, 'GEN-LED24-1', 0, 1800, 'ceiling');
  yield place(ACCEPT.strip, 'GEN-LED24-CCT', -2500, 6500, 'ceiling');
  const cct = { beamDeg: 120, warmShare: 0.5, warmK: 2700, coolK: 6500 };
  yield updateDevice({
    id: ACCEPT.strip,
    light: { watts: 8, lumens: 800, ...cct },
    led: { lengthM: 2.5, wattsPerM: 8, colorWattsPerM: [4, 4] },
  });
  yield updateDevice({
    id: ACCEPT.light,
    light: { watts: 12, lumens: 1200, beamDeg: 120, colorK: 3000 },
    led: { lengthM: 2, wattsPerM: 12 },
  });
  yield place(ACCEPT.button, 'GEN-KNX-TL2', 1700, 1000, 'wall');
  yield place(ACCEPT.cabinet, 'GEN-RZV', -7000, 7000, 'wall');
  yield createPanel({ id: ACCEPT.panel, deviceId: ACCEPT.cabinet, label: 'RD' });
  yield addPanelDevice({
    ...{ id: ACCEPT.dimmer, panelId: ACCEPT.panel, kind: 'knxActuator', label: 'AK1' },
    ...{ channels: 4, channelType: 'ledCv' },
  });
  yield connectDevice({
    deviceId: ACCEPT.light,
    to: { kind: 'panelDevice', panelDeviceId: ACCEPT.dimmer, channel: 1 },
  });
  yield addBusLine({ id: ACCEPT.line, area: 1, line: 1, panelId: ACCEPT.panel });
  yield setBusMember({
    ...{ member: { kind: 'device', deviceId: ACCEPT.button }, lineId: ACCEPT.line, index: 1 },
  });
  yield addControlLink({
    controllerId: ACCEPT.button,
    target: { kind: 'channel', panelDeviceId: ACCEPT.dimmer, channel: 1 },
    ...{ function: 'switch', binding: { key: 1, long: false, action: 'toggle' } },
  });
  for (const [kind, x, y, w, h] of [
    ['sofa', -3600, 5200, 900, 2200],
    ['table', -900, 6300, 900, 1400],
    ['cabinet', 1100, 5500, 600, 1800],
  ] as const)
    yield saveEquipment({ floorId, kind, x, y, widthMm: w, heightMm: h });
  yield setPlotBoundary({ boundary: rect(-15_000, -12_000, 32_000, 30_000) });
  yield spot('a', -15_000, -12_000, -300);
  yield spot('b', 17_000, -12_000, -300);
  yield spot('c', 17_000, 18_000, -300);
  yield spot('d', -15_000, 18_000, -300);
  yield savePlotRow({
    list: 'areas',
    row: {
      ...{ id: 'terasa', name: 'Terasa', kind: 'terrace', cut: false, layers: [] },
      polygon: rect(3000, 1000, 3000, 5000),
    },
  });
  yield savePlotRow({
    list: 'objects',
    row: {
      ...{ id: 'strom', name: 'Strom', kind: 'tree', points: [{ x: 9000, y: -6000 }] },
      ...{ widthMm: 3000, heightMm: 6000, baseMm: null, shadow: true },
    },
  });
  yield saveVisualView({
    ...{ id: 'den', name: 'Ulice', kind: 'orbit', fovDeg: 44, floorId: null },
    ...{ position: { x: 9000, y: -11_000, z: 4500 }, target: { x: -1500, y: 4000, z: 2500 } },
  });
}

/**
 * Dům B: svah, půdorys se šikmou stěnou a výklenkem, patro otočené o 12° a chybějící podklady: střecha
 * bez sklonu, neznámý sever, jen dva výškové body v jednom rohu, místnost bez zadaného typu svítidla.
 */
export function* acceptB(project: () => Project): Generator<Command> {
  yield addFloor({ name: '1. NP', elevationMm: 0, clearHeightMm: 2750 });
  yield addFloor({ name: '2. NP', elevationMm: 3050, clearHeightMm: 2500 });
  const [ground, upper] = project().floorOrder as [Id, Id];
  yield setFloorPlacement({ floorId: upper, offsetMm: { x: 1200, y: 400 }, rotationDeg: 12 });
  const outline = [
    ...[
      { x: 0, y: 0 },
      { x: 9000, y: 0 },
      { x: 11_000, y: 3500 },
      { x: 11_000, y: 9000 },
    ],
    ...[
      { x: 6000, y: 9000 },
      { x: 6000, y: 7000 },
      { x: 0, y: 7000 },
    ],
  ];
  const wall = { closed: true, thicknessMm: 440, type: 'exterior' as const };
  yield addWalls({ ...wall, floorId: ground, points: outline, heightMm: 2750 });
  yield addWalls({ ...wall, floorId: upper, points: rect(0, 0, 7000, 6000), heightMm: 2500 });
  const size = { widthMm: 1500, heightMm: 1350, sillMm: 900 };
  for (const [floorId, n, offsetMm] of [
    [ground, 0, 2000],
    // šikmá stěna
    [ground, 1, 1200],
    [upper, 2, 2500],
  ] as const)
    yield addOpening({
      wallId: floorWalls(project(), floorId)[n]!.id,
      ...{ kind: 'window', offsetMm, ...size },
    });
  yield addOpening({
    wallId: floorWalls(project(), ground)[0]!.id,
    ...{ kind: 'door', offsetMm: 5500, widthMm: 1000, heightMm: 2100, sillMm: 0 },
  });
  yield addRoom({
    ...{ floorId: ground, number: '101', name: 'Hala', type: 'hall' },
    boundary: { kind: 'auto', seed: { x: 3000, y: 3000 } },
  });
  yield saveRoof({
    ...{ name: 'Střecha', floorId: upper, kind: 'gable', pitchDeg: null },
    outline: roofSites(project(), upper)[0]!.outline,
  });
  yield spot('1', -4000, -6000, -2200);
  yield spot('2', 16_000, -6000, -900);
  yield spot('3', 16_000, 15_000, 700);
  yield spot('4', -4000, 15_000, -400);
}
