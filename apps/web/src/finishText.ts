import type { Id, Project } from '@ed/core';
import {
  FINISH_KINDS,
  type BomLine,
  type FinishKind,
  finishLines,
  lineCost,
  type LineCost,
} from '@ed/electrical';
import { finishQuantities } from '@ed/geometry';
import type { XlsxSheet } from '@ed/io';
import type { TFunction } from 'i18next';
import { bomRow, roomLabels } from './bomView';

/** Co jde vložit do poptávky: jeden druh povrchu, sádrokartonové příčky, nebo všechno. */
export const FINISH_SCOPES = ['all', ...FINISH_KINDS, 'drywall'] as const;
export type FinishScope = (typeof FINISH_SCOPES)[number];

const num = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Řádky materiálu povrchů. Vrstvy příček zůstávají jen v rozpočtu, sčítají se tam s ostatními. */
export const finishMaterials = (p: Project) =>
  finishLines(p).filter((l) => l.spec.group === 'finish' || l.spec.group === 'drywall');

const scopeOf = ({ spec }: BomLine): FinishKind | 'drywall' | null =>
  spec.group === 'finish' ? spec.kind : spec.group === 'drywall' ? 'drywall' : null;

/** Kolik balení je potřeba; null = balení není zadané. */
export const packsOf = (c: LineCost) =>
  c.packQty ? Math.round((c.buyQty / c.packQty) * 1000) / 1000 : null;

/**
 * Výměry jako text do poptávky, po položkách s rozpisem místností. Bez prořezu, ten si dodavatel
 * počítá sám. Když se rozpis do `max` znaků nevejde, zůstanou jen součty.
 */
export function finishScopeText(p: Project, scope: FinishScope, t: TFunction, max = Infinity) {
  const rooms = roomLabels(p, t);
  const lines = finishMaterials(p).filter((l) => scope === 'all' || scopeOf(l) === scope);
  const text = (detailed: boolean) =>
    lines
      .map((l) => {
        const { name, unit } = bomRow(p, l, t);
        const parts = l.sources.flatMap((s) =>
          s.roomId ? [`${rooms.get(s.roomId)}: ${num(s.qty)} ${unit}`] : [],
        );
        return [
          `${name}: ${num(l.qty)} ${unit}`,
          ...(detailed ? parts.map((x) => `  – ${x}`) : []),
        ].join('\n');
      })
      .join('\n');
  const full = text(true);
  return full.length <= max ? full : text(false);
}

/** Materiál s prořezem a balením a druhý list s výměrami po místnostech. */
export function finishSheets(p: Project, t: TFunction): XlsxSheet[] {
  const names = roomLabels(p, t);
  const { rooms } = finishQuantities(p);
  const byId = new Map<Id, (typeof rooms)[number]>(rooms.map((r) => [r.roomId, r]));
  const round = (n: number) => Math.round(n * 100) / 100;
  return [
    {
      name: t('finish.sheet.materials'),
      columnWidths: [55, 12, 10, 12, 14, 14, 12],
      rows: [
        [
          t('budget.item'),
          t('finish.qty'),
          t('budget.measure'),
          t('cost.wastePct'),
          t('cost.packQty'),
          t('cost.buyQty'),
          t('finish.packs'),
        ],
        ...finishMaterials(p).map((l) => {
          const c = lineCost(p, l);
          const row = bomRow(p, l, t);
          return [row.name, round(c.qty), row.unit, c.wastePct, c.packQty, c.buyQty, packsOf(c)];
        }),
        [],
        [t('finish.note')],
      ],
    },
    {
      name: t('finish.sheet.rooms'),
      columnWidths: [40, 13, 13, 13, 13, 13, 13, 60],
      rows: [
        [
          t('finish.room'),
          t('finish.floorM2'),
          t('finish.wallM2'),
          t('finish.wallBaseM2'),
          t('finish.tileM2'),
          t('finish.wallPaintM2'),
          t('finish.skirtingM'),
          t('finish.surfaces'),
        ],
        ...[...names].flatMap(([id, name]) => {
          const r = byId.get(id);
          return r
            ? [
                [
                  name,
                  round(r.floorM2),
                  round(r.wallM2),
                  round(r.wallBaseM2),
                  round(r.tileM2),
                  round(r.wallPaintM2),
                  round(r.skirtingM),
                  finishSummary(p, id, t),
                ],
              ]
            : [];
        }),
      ],
    },
  ];
}

/** Zadané povrchy místnosti na jeden řádek. */
export function finishSummary(p: Project, id: Id, t: TFunction): string {
  const f = p.rooms[id]?.finish;
  if (!f) return '';
  const mm = (n: number) => `${n.toLocaleString('cs-CZ')} mm`;
  const tile =
    f.tile &&
    [
      f.tile,
      t('finish.tileUp', { h: f.tileHeightMm ? mm(f.tileHeightMm) : t('finish.fullHeight') }),
      f.tileLengthMm && t('finish.tileLong', { l: mm(f.tileLengthMm) }),
    ]
      .filter(Boolean)
      .join(' ');
  return (
    [
      ['floor', f.floor],
      ['skirting', f.skirting],
      ['walls', [f.wallBase, tile, f.wallPaint].filter(Boolean).join(', ')],
      ['ceiling', [f.ceilingBase, f.ceilingPaint].filter(Boolean).join(', ')],
    ] as const
  )
    .flatMap(([k, v]) => (v ? [`${t(`finish.part.${k}`)}: ${v}`] : []))
    .join(' · ');
}
