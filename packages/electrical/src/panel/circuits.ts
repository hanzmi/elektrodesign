import type { CatalogItem } from '@ed/catalog';
import { connectionOfDevice, type Id, type PanelDevice, type Phase, type Project } from '@ed/core';
import { pointInPolygon, resolveDevice, resolveFloorRooms } from '@ed/geometry';
import { circuitAt } from '../wiring-commands';
import { ledChannelCount, ledSpan, outputUsage, terminalLabel } from '../connections';
import { devicePowerW } from '../led';
import { channelBreaker } from './supply';
import type { CableRow } from '../routing/table';

/** Řádek tabulky obvodů (M5b R7): jeden vývod jističe / RCBO nebo kanál KNX aktoru. */
export interface CircuitRow {
  /** Označení obvodu jako v kabelové tabulce: `RP/FA01`, `RP/AK1.A`. */
  circuit: string;
  panelDeviceId: Id;
  channel: number;
  /** Jištění: `B16`; u kanálu aktoru napájecí jistič `FA10 · B10`; null = nezadáno. */
  protection: string | null;
  poles: number | null;
  /** Označení chrániče, `RCBO` u jističe s chráničem, null = bez chrániče. */
  rcd: string | null;
  phase: Phase | null;
  deviceIds: Id[];
  /** Místnosti s prvky obvodu (`1.01 Obývák`), seřazené. */
  rooms: string[];
  cableTypes: string[];
  /**
   * Kabely, které z rozvaděče odcházejí (jeden na každý prvek připojený přímo na vývod), v pořadí
   * obvodu; null = typ neznámý nebo kabel není v kabelové tabulce.
   */
  feederCables: (string | null)[];
  /** Vede kabel z `feederCables` (stejné pořadí) k motoru žaluzie? */
  feederBlinds: boolean[];
  /** Kanály barev LED pásku na kabelu z `feederCables`; jiný prvek jen svůj kanál. */
  feederLed: number[][];
  /** Součet délek silových kabelů obvodu, mm; null = žádný kabel s délkou. */
  lengthMm: number | null;
  /** Součet známých příkonů prvků z katalogu, W; null = žádný neznámý. */
  powerW: number | null;
  /** Počet prvků bez příkonu v katalogu. */
  powerMissing: number;
  /**
   * Provozní proud Ib = P / U (1f), P / (3·U) (3f, souměrná zátěž); U je fázové napětí z profilu.
   * Null, chybí-li příkon některého prvku nebo napětí (M5 Q33).
   */
  ibA: number | null;
}

export interface CircuitTableOptions {
  itemOf: (code: string) => CatalogItem | null;
  /** Fázové napětí z profilu (`defaults.voltageV`); null = Ib se nepočítá. */
  voltageV: number | null;
  /** Řádky kabelové tabulky (délky a typy kabelů). */
  cables: readonly CableRow[];
}

const cmp = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

function rating(pd: PanelDevice): string | null {
  if (!pd.characteristic && pd.ratedCurrentA === null) return null;
  return `${pd.characteristic ?? ''}${pd.ratedCurrentA ?? '?'}`;
}

/** Místnost prvku podle polohy na podlaží (nejmenší polygon, který bod obsahuje). */
export function roomFinder(p: Project): (deviceId: Id) => Id | null {
  const byFloor = new Map<Id, { id: Id; polygon: { x: number; y: number }[]; area: number }[]>();
  const roomsOf = (floorId: Id) => {
    let list = byFloor.get(floorId);
    if (!list) {
      list = resolveFloorRooms(p, floorId)
        .rooms.filter((r) => r.polygon)
        .map((r) => {
          const room = p.rooms[r.id]!;
          return {
            id: room.id,
            polygon: r.polygon!,
            area: r.areaM2 ?? Infinity,
          };
        })
        .sort((a, b) => a.area - b.area);
      byFloor.set(floorId, list);
    }
    return list;
  };
  return (deviceId) => {
    const d = p.devices[deviceId];
    if (!d) return null;
    const pose = resolveDevice(p, d)?.pose;
    if (!pose) return null;
    const angle = (pose.rotationDeg * Math.PI) / 180;
    const point = pose.wallId ? { x: pose.x + Math.cos(angle), y: pose.y + Math.sin(angle) } : pose;
    return roomsOf(d.floorId).find((r) => pointInPolygon(point, r.polygon))?.id ?? null;
  };
}

/** Tabulka obvodů rozvaděče, seřazená podle označení obvodu. */
export function circuitTable(p: Project, panelId: Id, opts: CircuitTableOptions): CircuitRow[] {
  const find = roomFinder(p);
  const roomOf = (id: Id) => {
    const key = find(id),
      room = key && p.rooms[key];
    return room ? [room.number, room.name].join(' ').trim() || '?' : null;
  };
  const rows: CircuitRow[] = [];
  const outgoing = Object.values(p.panelDevices).filter(
    (pd) =>
      pd.panelId === panelId &&
      (pd.kind === 'breaker' || pd.kind === 'rcbo' || pd.kind === 'knxActuator'),
  );
  for (const pd of outgoing)
    for (const use of outputUsage(p, pd.id)) {
      // kanál aktoru jistí jistič, který ho napájí (žaluziový aktor po skupinách)
      const supply = pd.kind === 'knxActuator' ? channelBreaker(p, pd, use.channel) : null;
      const guard = supply ?? pd;
      const rcd =
        guard.kind === 'rcbo'
          ? 'RCBO'
          : guard.rcdId
            ? (p.panelDevices[guard.rcdId]?.label ?? null)
            : null;
      const protection =
        pd.kind === 'knxActuator'
          ? supply
            ? [supply.label, rating(supply)].filter(Boolean).join(' · ')
            : null
          : rating(pd);
      const circuit = terminalLabel(p, { panelDeviceId: pd.id, channel: use.channel });
      const cables = opts.cables.filter((c) => c.kind === 'power' && c.circuit === circuit);
      const lengths = cables.map((c) => c.lengthMm).filter((l): l is number => l !== null);
      let powerW: number | null = null;
      let powerMissing = 0;
      for (const id of use.devices) {
        const w = devicePowerW(p, opts.itemOf, id);
        if (w !== null) powerW = (powerW ?? 0) + w;
        else powerMissing += 1;
      }
      const phase =
        circuitAt(p, pd.id, use.channel)?.phase ??
        (supply ? circuitAt(p, supply.id, 1)?.phase : undefined) ??
        devicePhase(p, supply ?? pd);
      // LED aktor má na výstupu napětí pásku, ne sítě
      const ledV =
        pd.channelType === 'ledCv'
          ? (use.direct
              .map((id) => opts.itemOf(p.devices[id]?.catalogCode ?? '')?.led?.voltageV)
              .find((v) => typeof v === 'number') ?? null)
          : null;
      const ibA =
        powerW !== null && powerMissing === 0 && opts.voltageV
          ? ledV
            ? powerW / ledV
            : powerW / ((phase === '3f' ? 3 : 1) * opts.voltageV)
          : null;
      rows.push({
        circuit,
        panelDeviceId: pd.id,
        channel: use.channel,
        protection,
        poles: pd.kind === 'knxActuator' ? (supply?.poles ?? null) : pd.poles,
        rcd,
        phase,
        deviceIds: [...use.devices],
        rooms: [...new Set(use.devices.map(roomOf).filter((r): r is string => r !== null))].sort(
          cmp,
        ),
        feederCables: use.direct.map(
          (id) => cables.find((c) => c.deviceId === id)?.cableType ?? null,
        ),
        feederLed: use.direct.map((id) => {
          const to = connectionOfDevice(p, id)?.to;
          return ledSpan(
            to?.kind === 'panelDevice' ? to : use,
            ledChannelCount(opts.itemOf(p.devices[id]?.catalogCode ?? '')),
          );
        }),
        feederBlinds: use.direct.map((id) => {
          const d = p.devices[id];
          return d !== undefined && opts.itemOf(d.catalogCode)?.category === 'blind';
        }),
        cableTypes: [
          ...new Set(cables.map((c) => c.cableType).filter((t): t is string => t !== null)),
        ].sort(cmp),
        lengthMm: lengths.length ? lengths.reduce((a, b) => a + b, 0) : null,
        powerW,
        powerMissing,
        ibA,
      });
    }
  return rows.sort((a, b) => cmp(a.circuit, b.circuit) || a.channel - b.channel);
}

/**
 * Fáze obvodu podle fází přístroje: jedna fáze → ta fáze, tři → 3f; bez zadání z jednofázového
 * chrániče, pod kterým přístroj je. Dvě fáze (2F) nemají fázi obvodu → null.
 */
export function devicePhase(p: Project, pd: PanelDevice): Phase | null {
  const own = pd.phases;
  const rcd = pd.rcdId ? p.panelDevices[pd.rcdId] : undefined;
  const ph = own ?? (rcd?.phases?.length === 1 ? rcd.phases : null);
  if (!ph) return null;
  return ph.length === 1 ? ph[0]! : ph.length === 3 ? '3f' : null;
}
