import { roomChoices } from '@ed/geometry';
import { quantityName } from './serviceText';
import type { Catalog } from '@ed/catalog';
import { isCompany, type CostStatus, type Id, type Project } from '@ed/core';
import {
  FUSE_TERMINAL,
  bomTotals,
  linePrice,
  priceTarget,
  projectBom,
  projectCost,
  type BomLine,
  type CableTable,
} from '@ed/electrical';
import type { XlsxSheet } from '@ed/io';
import type { TFunction } from 'i18next';
import { lastResult } from './lastResult';

/** Jeden výkaz pro rozpočet, tisk, XLSX i MCP. */
export const bomFor = lastResult((p: Project, catalog: Catalog, cables: CableTable) =>
  projectBom(p, catalog, cables),
);

const join = (parts: unknown[], separator = ' ') => parts.filter(Boolean).join(separator);

function specName({ spec, sources }: BomLine, t: TFunction): string {
  switch (spec.group) {
    case 'device':
      return join([spec.item?.name, spec.code], ' · ');
    case 'frame':
      return join([
        t('budget.frame'),
        spec.slots + '×',
        t(`assembly.${spec.orientation}`),
        spec.manufacturer,
        spec.series,
      ]);
    case 'box':
      return t('bom.box') + ' ' + (spec.boxType ?? t('bom.unknown'));
    case 'panel':
      return join([
        spec.fuseTerminal
          ? t(
              (spec.ratedCurrentA ?? 0) > FUSE_TERMINAL.maxA
                ? 'bom.fuseTerminalOver'
                : 'bom.fuseTerminal',
            )
          : t(`panelDevice.kind.${spec.kind}`),
        spec.modelCode && join([spec.modelName, spec.orderCode ?? spec.modelCode], ' · '),
        spec.characteristic,
        spec.ratedCurrentA == null ? null : spec.ratedCurrentA + ' A',
        spec.poles == null ? null : spec.poles + 'P',
        spec.residualMa == null ? null : spec.residualMa + ' mA',
        spec.rcdType,
        spec.channels == null ? null : spec.channels + '×',
        spec.channelType ? t(`panelDevice.channelType.${spec.channelType}`) : null,
        spec.dcVoltageV ? spec.dcVoltageV + ' V' : null,
        spec.dcPowerW ? spec.dcPowerW + ' W' : null,
        '·',
        labels(sources),
      ]);
    case 'accessory':
      return join(
        [
          t(spec.kind ? `accessory.kind.${spec.kind}` : 'accessory.title'),
          spec.name ?? spec.code,
          spec.orderCode,
          labels(sources),
        ],
        ' · ',
      );
    case 'ledPart':
      return join(
        [
          t(`strip.part.${spec.part}`),
          spec.stickM && t('strip.stick', { m: spec.stickM.toLocaleString('cs-CZ') }),
        ],
        ' · ',
      );
    case 'sleeve':
      return t('budget.sleeve');
    case 'cable':
      return t('budget.cable') + ' ' + (spec.cableType ?? t('bom.unknown'));
    case 'rack':
      return join(
        [
          t('budget.rack', { name: t(`rack.kind.${spec.kind}`) }),
          spec.modelCode ??
            join([spec.heightU + ' U', spec.ports && t('budget.ports', { n: spec.ports })], ' · '),
          !spec.modelCode && spec.poe && 'PoE',
          labels(sources),
        ],
        ' · ',
      );
    case 'pipe':
    case 'fitting':
    case 'unit':
      return quantityName(spec, t);
    case 'patchCord':
      return t('budget.patchCord');
    case 'rackLink':
      return join(
        [
          t(`network.medium.${spec.medium}`),
          spec.speedMbps && speedText(spec.speedMbps),
          spec.lengthM ? spec.lengthM.toLocaleString('cs-CZ') + ' m' : t('network.lengthMissing'),
          labels(sources),
        ],
        ' · ',
      );
    case 'drive':
      return join(
        [
          t('budget.drive'),
          spec.capacityTb
            ? spec.capacityTb.toLocaleString('cs-CZ') + ' TB'
            : t('budget.driveSizeMissing'),
          labels(sources),
        ],
        ' · ',
      );
    case 'transceiver':
      return join(
        [t(`network.module.${spec.medium}`, { connector: spec.connector }), labels(sources)],
        ' · ',
      );
    case 'masonry':
      return join(
        [
          t('budget.block', { name: spec.name }),
          mm(spec.length, spec.height, spec.depth),
          spec.cuts > 0 && t('budget.cuts', { n: spec.cuts }),
        ],
        ' · ',
      );
    case 'lintel':
      return t('budget.lintel') + ' · ' + mm(spec.length, spec.height, spec.depth);
    case 'ring':
      return t('budget.ring') + ' · ' + mm(spec.height, spec.depth);
    case 'masonryAux':
      return join(
        [t(`masonryOrder.item.${spec.item}`), spec.size !== null && mm(spec.size)],
        ' · ',
      );
    case 'insulation':
      return t('budget.insulation') + ' · ' + mm(spec.thickness);
    case 'layer':
      return t('budget.layer', { name: spec.material }) + ' · ' + mm(spec.thickness);
    case 'finish':
      return t(`finish.kind.${spec.kind}`) + ' · ' + spec.name;
    case 'foundation':
      return join(
        [
          t(`foundation.kind.${spec.kind}`),
          spec.name,
          spec.thickness !== undefined && mm(spec.thickness),
        ],
        ' · ',
      );
    case 'pv':
      return join([t('pv.bom'), spec.name, `${spec.wp.toLocaleString('cs-CZ')} Wp`], ' · ');
    case 'pipePart':
      return join([t(`pipework.family.${spec.family}`), spec.name, spec.maker, spec.code], ' · ');
    case 'earthJoint':
      return join([t(`earthwork.bom.${spec.kind}`), spec.name, spec.code], ' · ');
    case 'stairs':
      return join([t(`stairs.part.${spec.kind}`), spec.name], ' · ');
    case 'roof':
      return join(
        [t(`roof.part.${spec.kind}`), spec.name, spec.size.length > 0 && mm(...spec.size)],
        ' · ',
      );
    case 'drywall':
      return t('finish.kind.drywall') + ' · ' + mm(spec.thickness);
    case 'work':
      return spec.job === 'mount'
        ? t('budget.mount', { name: t(`catalog.category.${spec.category!}`) })
        : spec.job === 'finish'
          ? t(`finish.work.${spec.slot!}`)
          : spec.job === 'drywall'
            ? t('finish.work.drywall')
            : t(`budget.${spec.job}`);
  }
}
/** Rychlost portu: 2500 → „2,5 Gb/s“. */
export const speedText = (mbps: number) =>
  mbps >= 1000 ? (mbps / 1000).toLocaleString('cs-CZ') + ' Gb/s' : mbps + ' Mb/s';
const mm = (...sizes: number[]) =>
  sizes.map((n) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })).join(' × ') + ' mm';
const labels = (sources: BomLine['sources']) =>
  sources
    .flatMap((s) => s.label ?? [])
    .sort((a, b) => a.localeCompare(b, 'cs', { numeric: true }))
    .join(', ');

export const statusName = (s: CostStatus, t: TFunction) => s.name ?? t('status.default.' + s.id);

/** Zda jsou ceny výkazu s DPH, nebo bez. Patří ke každému součtu. */
export const vatNote = (p: Project, t: TFunction) =>
  t(isCompany(p) ? 'budget.vatCompany' : 'budget.vatSelf');

/** Název bez označení přístrojů ve výkresu, jak ho může mít i ceník. */
export const bomName = (line: BomLine, t: TFunction) =>
  specName({ ...line, sources: [] }, t).replace(/[\s·]+$/, '');

export type BomRow = ReturnType<typeof bomRow>;
/** Řádek výkazu s názvem a cenou. `cost` je null, když částka není úplně nebo vůbec známá. */
export function bomRow(p: Project, line: BomLine, t: TFunction) {
  const { price, own, source, cents, info } = linePrice(p, line);
  return {
    ...line,
    name: specName(line, t),
    unit: line.unit === 'ks' ? t('bom.unit') : line.unit,
    price,
    own,
    source,
    info,
    cents,
    cost: !line.qty && line.missing ? null : cents,
  };
}

export function roomLabels(p: Project, t: TFunction): Map<Id, string> {
  const nth = new Map(Object.keys(p.rooms).map((id, i) => [id, i]));
  return new Map(
    roomChoices(p, '')
      .map(({ id }) => [id, p.rooms[id]!, nth.get(id)!] as const)
      .map(([id, r, i]) => [
        id,
        [
          p.floors[r.floorId]?.name,
          join([r.number, r.name]) || t('budget.room', { n: i + 1 }),
        ].join(' · '),
      ]),
  );
}

/** Součty místností a společných položek proti celku, stejné pro obrazovku, tisk i XLSX. */
export function roomComparison(p: Project, lines: readonly BomLine[], t: TFunction) {
  const totals = bomTotals(p, lines);
  const names = roomLabels(p, t);
  return {
    ...totals,
    rows: totals.shares.map((s) => ({
      id: s.roomId ?? 'none',
      name: s.roomId ? names.get(s.roomId)! : t('budget.none'),
      material: s.materialCents,
      work: s.workCents,
      total: s.materialCents + s.workCents,
    })),
  };
}

export function budgetSheet(
  name: string,
  rows: readonly BomRow[],
  t: TFunction,
  footer: XlsxSheet['rows'],
): XlsxSheet {
  return {
    name,
    columnWidths: [65, 16, 14, 12, 17, 17, 23],
    rows: [
      [
        t('budget.item'),
        t('discipline.title'),
        t('budget.amount'),
        t('budget.measure'),
        t('budget.unit'),
        t('budget.cost'),
        t('bom.cableMissing'),
      ],
      ...rows.map((r) => [
        r.name,
        t(`budget.trade.${r.trade}`),
        r.qty,
        r.unit,
        r.price,
        r.cost === null ? null : r.cost / 100,
        r.missing || null,
      ]),
      [],
      ...footer,
    ],
  };
}

/**
 * Podklad k ocenění: dodavatel doplní ceny a soubor jde načíst zpět. Podle klíče se cena vrátí
 * přesně ke své položce, i v jiné stavbě.
 */
export function pricingSheet(p: Project, lines: readonly BomLine[], t: TFunction): XlsxSheet {
  return {
    name: t('priceImport.sheet'),
    columnWidths: [65, 22, 12, 11, 24, 13, 26, 45],
    rows: [
      [
        t('budget.item'),
        t('priceImport.column.code'),
        t('budget.amount'),
        t('budget.measure'),
        t(isCompany(p) ? 'priceImport.unitPriceExcl' : 'priceImport.unitPriceIncl'),
        t('priceImport.dateColumn'),
        t('priceImport.source'),
        t('priceImport.column.key'),
      ],
      ...lines.map((l) => {
        const r = bomRow(p, l, t);
        return [
          r.name,
          priceTarget(l, '').codes[0] ?? null,
          r.qty,
          r.unit,
          r.price,
          r.info?.date ?? null,
          r.info?.source || null,
          r.key,
        ];
      }),
    ],
  };
}

/** Interní kalkulace s nákupem a marží. Není součástí výkazu pro předání. */
export function costSheet(p: Project, lines: readonly BomLine[], t: TFunction): XlsxSheet {
  const cost = projectCost(p, lines);
  const company = isCompany(p);
  const own = (key: string) => t('cost.' + key + (company ? '' : 'Self'));
  const czk = (cents: number | null) => (cents === null ? null : cents / 100);
  const parts = [cost.material, cost.work, cost.total];
  return {
    name: t(company ? 'budget.costing' : 'budget.costingSelf'),
    columnWidths: [65, 14, 12, 12, 14, 17, 17, 17, 17, 17],
    rows: [
      [
        t('budget.item'),
        t('budget.amount'),
        t('budget.measure'),
        t('cost.wastePct'),
        t('cost.packQty'),
        t('cost.buyQty'),
        t('budget.unit'),
        own('costCents'),
        ...(company ? [t('cost.salePrice'), t('cost.saleCents')] : []),
      ],
      ...cost.rows.map((r, i) => {
        const row = bomRow(p, lines[i]!, t);
        return [
          row.name,
          r.qty,
          row.unit,
          r.wastePct,
          r.packQty,
          r.buyQty,
          r.price,
          czk(r.costCents),
          ...(company ? [r.sale, czk(r.saleCents)] : []),
        ];
      }),
      [],
      [null, t('budget.materials'), t('budget.labor'), t('budget.cost')],
      ...(company
        ? ([
            'costCents',
            'saleCents',
            'marginCents',
            'reserveCents',
            'netCents',
            'vatCents',
            'grossCents',
          ] as const)
        : (['costCents', 'reserveCents', 'netCents'] as const)
      ).map((key) => [
        key === 'reserveCents' ? t('cost.reserveCents') : own(key),
        ...parts.map((v) => czk(v[key])),
      ]),
      ...(company ? [[t('cost.marginPct'), ...parts.map((v) => v.marginPct)]] : []),
      [],
      [
        t(company ? 'cost.missing' : 'cost.missingSelf', {
          unpriced: cost.unpriced.length,
          unsold: cost.unsold.length,
          incomplete: cost.incomplete.length,
        }),
      ],
      [t(company ? 'cost.note' : 'cost.noteSelf')],
      [t('bom.note')],
    ],
  };
}

export function roomSheet(p: Project, lines: readonly BomLine[], t: TFunction): XlsxSheet {
  const c = roomComparison(p, lines, t);
  const row = (label: string, ...cents: number[]) => [label, ...cents.map((v) => v / 100)];
  return {
    name: t('budget.checkSheet'),
    columnWidths: [45, 17, 17, 17],
    rows: [
      [t('budget.scope'), t('budget.materials'), t('budget.labor'), t('budget.cost')],
      ...c.rows.map((r) => row(r.name, r.material, r.work, r.total)),
      [t('budget.checkSum'), null, null, c.sumCents / 100],
      row(t('budget.checkTotal'), c.materialCents, c.workCents, c.totalCents),
      [t('budget.checkRounding'), null, null, c.roundingCents / 100],
      [],
      [t(c.mismatched.length ? 'budget.checkBad' : 'budget.checkOk')],
    ],
  };
}
