import type { CatalogItem } from '@ed/catalog';
import type { AlarmUnit, Id, Project } from '@ed/core';
import {
  WINDOW_OR_DOOR,
  pointInPolygon,
  resolveDevice,
  resolveFloorRooms,
  roomOpenings,
} from '@ed/geometry';
import type { RackStatus } from './rack-check';

/** Kontrola EZS: otvory ven bez čidla, odběr ze zdroje a výdrž baterie. */

type ItemOf = (code: string) => CatalogItem | null;

/**
 * contact = zapojený kontakt na otvoru, contactUnlinked = kontakt bez zapojení, knx = jen okenní
 * kontakt KNX, room = zapojené čidlo pohybu nebo skla v místnosti, none = nic.
 */
export type OpeningCover = 'contact' | 'contactUnlinked' | 'knx' | 'room' | 'none';

export interface AlarmOpening {
  openingId: Id;
  floorId: Id;
  code: string | null;
  kind: Project['openings'][Id]['kind'];
  /** Místnost u otvoru; null = žádná uzavřená místnost. */
  roomId: Id | null;
  cover: OpeningCover;
}

/** Okna a dveře v obvodových stěnách a ty, které nemají místnost z obou stran. */
export function alarmOpenings(p: Project, itemOf: ItemOf): AlarmOpening[] {
  const linked = new Set(Object.values(p.alarmLinks).map((l) => l.deviceId));
  const onOpening = new Map<Id, OpeningCover>();
  const watching: { floorId: Id; x: number; y: number }[] = [];
  const rank: OpeningCover[] = ['none', 'room', 'knx', 'contactUnlinked', 'contact'];
  for (const d of Object.values(p.devices)) {
    const item = itemOf(d.catalogCode);
    if (d.placement.kind === 'opening') {
      const cover =
        item?.category === 'ezsContact'
          ? linked.has(d.id)
            ? 'contact'
            : 'contactUnlinked'
          : item?.category === 'windowContact'
            ? 'knx'
            : null;
      const id = d.placement.openingId;
      if (cover && rank.indexOf(cover) > rank.indexOf(onOpening.get(id) ?? 'none'))
        onOpening.set(id, cover);
    }
    const sensor = item?.lowVoltage?.alarm?.sensor;
    if (linked.has(d.id) && (sensor === 'motion' || sensor === 'combined' || sensor === 'glass')) {
      const pose = resolveDevice(p, d)?.pose;
      // poloha je na líci stěny, bod kousek před prvkem leží v jeho místnosti
      const rad = ((pose?.rotationDeg ?? 0) * Math.PI) / 180;
      if (pose)
        watching.push({
          floorId: d.floorId,
          x: pose.x + 50 * Math.cos(rad),
          y: pose.y + 50 * Math.sin(rad),
        });
    }
  }
  return p.floorOrder.flatMap((floorId) => {
    const rooms = resolveFloorRooms(p, floorId).rooms.flatMap((r) =>
      r.polygon
        ? [
            {
              id: r.id,
              watched: watching.some((d) => d.floorId === floorId && pointInPolygon(d, r.polygon!)),
              openings: new Set(roomOpenings(p, floorId, r.polygon).map((o) => o.id)),
            },
          ]
        : [],
    );
    return Object.values(p.openings)
      .flatMap((o): AlarmOpening[] => {
        const wall = p.walls[o.wallId];
        if (wall?.floorId !== floorId || !WINDOW_OR_DOOR.includes(o.kind)) return [];
        const near = rooms.filter((r) => r.openings.has(o.id));
        // typ stěny bývá nechaný výchozí, proto je vnitřní jen otvor s místností z obou stran
        if (wall.type !== 'exterior' && near.length > 1) return [];
        return [
          {
            openingId: o.id,
            floorId,
            code: o.code,
            kind: o.kind,
            roomId: near[0]?.id ?? null,
            cover: onOpening.get(o.id) ?? (near.some((r) => r.watched) ? 'room' : 'none'),
          },
        ];
      })
      .sort(
        (a, b) =>
          (a.code ?? '').localeCompare(b.code ?? '', 'cs', { numeric: true }) ||
          (a.openingId < b.openingId ? -1 : 1),
      );
  });
}

export interface AlarmPowerOptions {
  itemOf: ItemOf;
  /** Doba zálohy, když ji jednotka nemá vlastní, h; null = nezadáno. */
  backupHours: number | null;
  /** Využitelný podíl jmenovité kapacity baterie, %; null = nezadáno. */
  usablePct: number | null;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Bilance každého zdroje: ústředna a expandér s vlastním zdrojem. Expandér bez zdroje i jeho
 * čidla napájí ústředna. Bezdrátové prvky mají vlastní baterii. Chybějící odběry vypíše, nedopočítá.
 */
export function alarmPower(p: Project, { itemOf, backupHours, usablePct }: AlarmPowerOptions) {
  const units = Object.values(p.alarmUnits);
  const specOf = (deviceId: Id) =>
    itemOf(p.devices[deviceId]?.catalogCode ?? '')?.lowVoltage?.alarm;
  const nameOf = (deviceId: Id) => {
    const d = p.devices[deviceId];
    return d ? d.label || itemOf(d.catalogCode)?.name || d.catalogCode : '?';
  };
  const source = (u: AlarmUnit): AlarmUnit =>
    u.panelId === null || u.supplyMa !== null ? u : (p.alarmUnits[u.panelId] ?? u);
  return units
    .filter((u) => source(u) === u)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
    .map((u) => {
      const loads = [
        ...units
          .filter((x) => source(x) === u)
          .map((x) => {
            const spec = specOf(x.deviceId);
            const standby = x.standbyMa ?? spec?.standbyMa ?? null;
            return { name: x.label, standby, alarm: spec?.alarmMa ?? standby };
          }),
        ...Object.values(p.alarmLinks).flatMap((l) => {
          const unit = p.alarmUnits[l.unitId];
          if (!unit || source(unit) !== u || l.connection === 'wireless') return [];
          const spec = specOf(l.deviceId);
          return [
            {
              name: nameOf(l.deviceId),
              // pasivní kontakt proud neodebírá
              standby:
                l.standbyMa ??
                spec?.standbyMa ??
                (spec?.sensor === 'contact' && l.connection === 'input' ? 0 : null),
              alarm:
                l.alarmMa ??
                spec?.alarmMa ??
                (spec?.sensor === 'contact' && l.connection === 'input' ? 0 : null),
            },
          ];
        }),
      ];
      const total = (k: 'standby' | 'alarm') => {
        const known = loads.map((x) => x[k]).filter((v) => v !== null);
        return round(known.reduce((s, v) => s + v, 0));
      };
      const without = (k: 'standby' | 'alarm') =>
        loads.filter((x) => x[k] === null).map((x) => x.name);
      const [standbyMa, alarmMa] = [total('standby'), total('alarm')];
      const [noStandby, noAlarm] = [without('standby'), without('alarm')];
      const hours = u.backupHours ?? backupHours;
      const needAh = hours === null ? null : round((standbyMa * hours) / 1000);
      const usableAh = u.batteryAh === null ? null : (u.batteryAh * (usablePct ?? 100)) / 100;
      const batteryStatus: RackStatus =
        needAh !== null && usableAh !== null && needAh > usableAh
          ? 'over'
          : needAh === null || usableAh === null || usablePct === null || noStandby.length
            ? 'unknown'
            : 'ok';
      return {
        unitId: u.id,
        label: u.label,
        supply: {
          status: (u.supplyMa !== null && alarmMa > u.supplyMa
            ? 'over'
            : u.supplyMa === null || noAlarm.length
              ? 'unknown'
              : 'ok') as RackStatus,
          needMa: alarmMa,
          haveMa: u.supplyMa,
          missing: noAlarm,
        },
        battery: {
          status: batteryStatus,
          standbyMa,
          hours,
          needAh,
          haveAh: u.batteryAh,
          usablePct,
          /** Výdrž v klidu, h; jen se všemi odběry a známým využitelným podílem. */
          lastsHours:
            usableAh !== null && usablePct !== null && standbyMa > 0 && !noStandby.length
              ? round((usableAh * 1000) / standbyMa)
              : null,
          missing: noStandby,
        },
      };
    });
}
