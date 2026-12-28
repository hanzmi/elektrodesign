import type { Id, Project } from '@ed/core';
import { rackLinkReport } from '@ed/lowvoltage';
import type { DrawingMeta, DrawingTranslate } from './panel/drawing';
import {
  type CircuitCell,
  type DocSheet,
  MARGIN,
  STAMP_H,
  Sheet,
  fitText,
  tableSheets,
} from './panel/documents';
import { roomFinder } from './panel/circuits';
import type { CableRow } from './routing/table';

/** Dokumentace racků (v2 S4): patch list a štítky kabelů. Čisté funkce nad modelem. */

const compare = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

export function patchList(
  p: Project,
  cables: readonly CableRow[],
  caption: (deviceId: Id) => string,
  rackId?: Id,
) {
  const roomOf = roomFinder(p);
  const byKey = new Map(cables.map((c) => [`${c.deviceId}#${c.kind}#${c.port}`, c]));
  const rows = Object.values(p.portLinks).flatMap((l) => {
    const panel = p.rackDevices[l.rackDeviceId];
    const d = p.devices[l.deviceId];
    if (!panel || !d || (rackId && panel.rackId !== rackId)) return [];
    const sw = l.switchDeviceId ? p.rackDevices[l.switchDeviceId] : undefined;
    const roomId = roomOf(l.deviceId);
    const cable = byKey.get(`${l.deviceId}#${l.kind}#${l.port}`);
    return [
      {
        rackId: panel.rackId,
        port: `${p.racks[panel.rackId]?.label}/${panel.label}.${String(l.rackPort + 1).padStart(2, '0')}`,
        kind: l.kind,
        deviceId: l.deviceId,
        device: caption(l.deviceId),
        devicePort: l.port + 1,
        floor: p.floors[d.floorId]?.name ?? null,
        room: roomId
          ? [p.rooms[roomId]?.number, p.rooms[roomId]?.name].filter(Boolean).join(' ')
          : null,
        cableType: cable?.cableType ?? null,
        lengthMm: cable?.lengthMm ?? null,
        switchPort: sw && l.switchPort !== null ? `${sw.label}.${l.switchPort + 1}` : null,
      },
    ];
  });
  rows.sort((a, b) => compare(a.port, b.port));
  const links = rackLinkReport(p)
    .filter((l) => !rackId || l.a.rackId === rackId || l.b.rackId === rackId)
    .map((l) => ({
      ...l,
      from: `${l.a.rack}/${l.a.label}.${l.a.port}`,
      to: `${l.b.rack}/${l.b.label}.${l.b.port}`,
    }));
  return { rows, links };
}
export type PatchList = ReturnType<typeof patchList>;

/** Buňky patch listu, první řádek hlavička. Společné pro XLSX i PDF. */
export function patchListCells({ rows, links }: PatchList, tr: DrawingTranslate): CircuitCell[][] {
  const head = ['port', 'device', 'devicePort', 'floor', 'room', 'cable', 'length', 'switch'];
  return [
    head.map((k) => tr('patchList.' + k)),
    ...rows.map((r): CircuitCell[] => [
      r.port,
      r.device,
      r.devicePort,
      r.floor,
      r.room,
      r.cableType,
      r.lengthMm === null ? null : Math.round(r.lengthMm / 100) / 10,
      r.switchPort,
    ]),
    ...links.map((l): CircuitCell[] => [
      l.from,
      l.to,
      null,
      null,
      null,
      tr('network.medium.' + l.medium),
      l.lengthM,
      null,
    ]),
  ];
}

const COLS = [34, 62, 16, 32, 44, 38, 18, 22];

/** Štítek kabelu na papíře, mm (volba aplikace, ne údaj z normy). */
const LABEL_W = 45;
const LABEL_H = 14;

export function rackDocumentSheets(
  p: Project,
  list: PatchList,
  tr: DrawingTranslate,
  meta: DrawingMeta,
): DocSheet[] {
  const patch = tableSheets(p, {
    title: tr('patchList.title'),
    cells: patchListCells(list, tr),
    cols: COLS,
    empty: tr('patchList.none'),
    tr,
    meta,
  });
  // každý kabel má štítek na obou koncích
  const labels = [
    ...list.rows.map((r) => ({
      id: r.port,
      text: [r.device, r.room].filter(Boolean).join(' · '),
    })),
    ...list.links.map((l) => ({ id: l.from, text: '→ ' + l.to })),
  ].flatMap((x) => [x, x]);
  if (!labels.length) return patch;
  const columns = Math.floor((210 - 2 * MARGIN - 10) / LABEL_W);
  const top = MARGIN + 20;
  const perPage = columns * Math.floor((297 - MARGIN - STAMP_H - 5 - top) / LABEL_H);
  const pages = Math.ceil(labels.length / perPage);
  const title = tr('rackLabels.title');
  return [
    ...patch,
    ...Array.from({ length: pages }, (_, page) => {
      const s = new Sheet(210, 297);
      s.frame();
      s.text(MARGIN + 5, MARGIN + 9, title, 4.5, { bold: true });
      s.text(MARGIN + 5, MARGIN + 14.5, tr('rackLabels.hint'), 2.4);
      labels.slice(page * perPage, (page + 1) * perPage).forEach((l, i) => {
        const x = MARGIN + 5 + (i % columns) * LABEL_W;
        const y = top + Math.floor(i / columns) * LABEL_H;
        s.rect('thin', x, y, LABEL_W, LABEL_H);
        s.text(x + LABEL_W / 2, y + 6, fitText(l.id, LABEL_W - 2, 3.2), 3.2, {
          anchor: 'middle',
          bold: true,
        });
        s.text(x + LABEL_W / 2, y + 10.8, fitText(l.text, LABEL_W - 2, 2), 2, {
          anchor: 'middle',
        });
      });
      s.stamp(p, title, page + 1, pages, tr, meta);
      return s;
    }),
  ];
}
