import { DEFAULT_CATALOG_CZ, type CatalogItem } from '../../packages/catalog/src/index';
import {
  type Command,
  type CommandContext,
  type Id,
  type KeyAction,
  type Project,
  type RoomType,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '../../packages/core/src/index';
import {
  addBusLine,
  addControlLink,
  addPanelDevice,
  connectDevice,
  createPanel,
  setBusMember,
} from '../../packages/electrical/src/index';
import { addRoom, placeDevice } from '../../packages/geometry/src/index';

/**
 * Smyšlený dům pro testy KNX: žádný údaj nepochází ze skutečného projektu, jen se v něm potkávají
 * stejné případy (část přístrojů bez fyzické adresy, žádné skupinové adresy, vazby z jediného
 * tlačítka, teplá a studená bílá CCT pásku na dvou klávesách, stejně pojmenované pokoje).
 */

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
export const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;

/** Místnosti 4 × 4 m v řadě vedle sebe. */
const ROOMS: { key: string; floor: 0 | 1; number: string; name: string; type: RoomType }[] = [
  { key: 'hall', floor: 0, number: '101', name: 'Zádveří', type: 'hall' },
  {
    key: 'living',
    floor: 0,
    number: '102',
    name: 'Obývací pokoj s kuchyní',
    type: 'living-kitchen',
  },
  { key: 'bath', floor: 0, number: '103', name: 'Koupelna', type: 'bathroom' },
  { key: 'tech', floor: 0, number: '104', name: 'Technická místnost', type: 'technical' },
  { key: 'garage', floor: 0, number: '105', name: 'Garáž', type: 'garage' },
  { key: 'bedroom', floor: 1, number: '201', name: 'Ložnice', type: 'bedroom' },
  { key: 'roomA', floor: 1, number: '202', name: 'Pokoj', type: 'room' },
  { key: 'roomB', floor: 1, number: '203', name: 'Pokoj', type: 'room' },
  { key: 'study', floor: 1, number: '204', name: 'Pracovna', type: 'room' },
];

/** Prvky: klíč, kód, místnost, případně svorka v rozvaděči (přístroj, kanál, další kanály barev). */
const DEVICES: [key: string, code: string, room: string, to?: [string, number, number[]?]][] = [
  ['hallLight', 'GEN-SV-LAMPA', 'hall', ['AK2', 1]],
  ['hallMotion', 'GEN-KNX-PIR', 'hall'],
  ['hallButton', 'GEN-KNX-TL1', 'hall'],
  ['cctA', 'GEN-LED24-CCT', 'living', ['AK3', 1, [2]]],
  ['cctB', 'GEN-LED24-CCT', 'living', ['AK3', 3, [4]]],
  ['mono', 'GEN-LED24-1', 'living', ['AK4', 1]],
  ['livingBlindA', 'GEN-ZAL-MOTOR', 'living', ['AK1', 1]],
  ['livingBlindB', 'GEN-ZAL-MOTOR', 'living', ['AK1', 2]],
  ['livingContact', 'GEN-OKNO-KONTAKT', 'living', ['BI1', 1]],
  ['livingButton', 'GEN-KNX-TL6', 'living'],
  ['bathLight', 'GEN-SV-LAMPA', 'bath', ['AK2', 2]],
  ['bathButton', 'GEN-KNX-TL2', 'bath'],
  ['techLight', 'GEN-SV-LAMPA', 'tech', ['AK2', 3]],
  ['techButton', 'GEN-KNX-TL1', 'tech'],
  ['garageLight', 'GEN-SV-LAMPA', 'garage', ['AK2', 4]],
  ['bedroomLight', 'GEN-LED24-1', 'bedroom', ['AK4', 2]],
  ['bedroomBlind', 'GEN-ZAL-MOTOR', 'bedroom', ['AK1', 3]],
  ['bedroomContact', 'GEN-OKNO-KONTAKT', 'bedroom', ['BI1', 2]],
  ['bedroomButton', 'GEN-KNX-TL4', 'bedroom'],
  ['roomALight', 'GEN-LED24-1', 'roomA', ['AK4', 3]],
  ['roomABlind', 'GEN-ZAL-MOTOR', 'roomA', ['AK1', 4]],
  ['roomAButton', 'GEN-KNX-TL4', 'roomA'],
  ['roomBLight', 'GEN-LED24-1', 'roomB', ['AK4', 4]],
  ['roomBBlind', 'GEN-ZAL-MOTOR', 'roomB', ['AK1', 5]],
  ['roomBButton', 'GEN-KNX-TL6', 'roomB'],
  ['studyLight1', 'GEN-SV-LAMPA', 'study', ['AK2', 5]],
  ['studyLight2', 'GEN-SV-LAMPA', 'study', ['AK2', 6]],
  ['studyDisplay', 'GEN-KNX-DISP', 'study'],
];

/** Tlačítka bez fyzické adresy; ostatní prvky ji mají ručně. */
const WITHOUT_ADDRESS = new Set(['studyDisplay', 'techButton']);

/** Klávesa obývákového tlačítka → kanál: stejná chyba jako v zadání (dvě klávesy na jeden pásek). */
const LIVING_KEYS: [key: number, actuator: string, channel: number, action: KeyAction][] = [
  [1, 'AK3', 4, 'brighter'],
  [2, 'AK4', 1, 'toggle'],
  [3, 'AK4', 1, 'brighter'],
  [4, 'AK3', 3, 'brighter'],
  [6, 'AK3', 1, 'toggle'],
];

export function buildKnxHouse() {
  const ids = createSeededIdGenerator(2026);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'Zkušební dům KNX' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  run(addFloor({ name: '1.NP' }));
  run(addFloor({ name: '2.NP' }));
  const rooms: Record<string, Id> = {};
  const devices: Record<string, Id> = {};
  const panel: Record<string, Id> = {};

  const place = (code: string, floorId: Id, x: number, y: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const left = (key: string) => ROOMS.findIndex((r) => r.key === key) * 5000;
  const floorOf = (key: string) => p.floorOrder[ROOMS.find((r) => r.key === key)!.floor]!;
  for (const r of ROOMS) {
    const x = left(r.key);
    run(
      addRoom({
        floorId: floorOf(r.key),
        number: r.number,
        name: r.name,
        type: r.type,
        boundary: {
          kind: 'manual',
          polygon: [
            { x, y: 0 },
            { x: x + 4000, y: 0 },
            { x: x + 4000, y: 4000 },
            { x, y: 4000 },
          ],
        },
      }),
    );
    rooms[r.key] = Object.values(p.rooms).find((x) => x.number === r.number)!.id;
  }

  const cabinet = place('GEN-RZV', floorOf('tech'), left('tech') + 3500, 3500);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: cabinet, label: 'RD' }));
  const kit = [
    ['AK1', 'knxActuator', 8, 'blind'],
    ['AK2', 'knxActuator', 8, 'switch'],
    ['AK3', 'knxActuator', 4, 'ledCv'],
    ['AK4', 'knxActuator', 4, 'dimmer'],
    ['BI1', 'knxBinaryInput', 8, null],
    ['GW1', 'knxGateway', null, null],
  ] as const;
  for (const [label, kind, channels, channelType] of kit) {
    const id = (panel[label] = ids.next());
    run(
      addPanelDevice({
        id,
        panelId,
        kind,
        label,
        ...(channels ? { channels } : {}),
        ...(channelType ? { channelType } : {}),
      }),
    );
  }

  const count = new Map<string, number>();
  for (const [key, code, room, to] of DEVICES) {
    const n = count.get(room) ?? 0;
    count.set(room, n + 1);
    const id = (devices[key] = place(
      code,
      floorOf(room),
      left(room) + 500 + (n % 4) * 900,
      500 + Math.floor(n / 4) * 900,
    ));
    if (!to) continue;
    const [label, channel, more] = to;
    run(
      connectDevice({
        deviceId: id,
        to: {
          kind: 'panelDevice',
          panelDeviceId: panel[label]!,
          channel,
          ...(more ? { more } : {}),
        },
      }),
    );
  }

  const lineId = ids.next();
  run(addBusLine({ id: lineId, area: 1, line: 1, panelId }));
  let index = 1;
  for (const [key, code] of DEVICES)
    if (code.startsWith('GEN-KNX') && !WITHOUT_ADDRESS.has(key))
      run(
        setBusMember({
          member: { kind: 'device', deviceId: devices[key]! },
          lineId,
          index: index++,
        }),
      );

  for (const [key, actuator, channel, action] of LIVING_KEYS)
    run(
      addControlLink({
        controllerId: devices['livingButton']!,
        target: { kind: 'channel', panelDeviceId: panel[actuator]!, channel },
        function: action === 'toggle' ? 'switch' : 'dim',
        binding: { key, long: false, action },
      }),
    );

  return {
    get p() {
      return p;
    },
    set p(next: Project) {
      p = next;
    },
    ids,
    user,
    auto,
    run,
    place,
    rooms,
    devices,
    panel,
    panelId,
    lineId,
  };
}
export type KnxHouse = ReturnType<typeof buildKnxHouse>;
