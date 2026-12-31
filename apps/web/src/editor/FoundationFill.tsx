import type { Id } from '@ed/core';
import type { BlockFill, FillGroup, FillSum } from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import type { BlockView } from './FoundationBlocksMap';
import { SelectField } from './fields';

const m3 = (litres: number) =>
  (litres / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const GROUPS = ['rows', 'walls', 'types', 'pours'] as const;

/** Výplňový beton podle položených dílů a nákup po paletách. */
export function FoundationFill({
  fill,
  view,
  setView,
  wallName,
}: {
  fill: BlockFill;
  view: BlockView;
  setView: (v: BlockView) => void;
  wallName: (id: Id) => string;
}) {
  const { t } = useTranslation();
  const types = useProjectStore((s) => s.project.foundation!.blockTypes);
  const [by, setBy] = useState<(typeof GROUPS)[number]>('rows');
  const typeName = (id: Id) => types.find((x) => x.id === id)?.name ?? '';
  const sum = (x: FillSum) =>
    x.missing === x.pieces
      ? t('foundation.blocks.pour.none')
      : t(x.missing ? 'foundation.blocks.pour.partial' : 'foundation.blocks.pour.full', {
          m3: m3(x.litres),
          n: x.missing,
        });
  const name = (g: FillGroup, i: number) =>
    by === 'rows'
      ? t('foundation.blocks.pour.row', { n: i + 1 })
      : by === 'walls'
        ? wallName(g.wallId!)
        : by === 'types'
          ? typeName(g.typeId!)
          : [
              g.stage
                ? t('foundation.orders.stage', { n: g.stage })
                : t('foundation.blocks.pour.noStage'),
              g.concrete || t('foundation.orders.noMix'),
            ].join(' · ');
  return (
    <div data-testid="block-fill-result">
      <h5>{t('foundation.blocks.pour.title')}</h5>
      <p data-testid="fill-total">
        <b>{sum(fill.total)}</b>
        {fill.fixedLitres !== 0 &&
          ` ${t('foundation.blocks.pour.fixed', { m3: m3(fill.fixedLitres) })}`}
      </p>
      {fill.purchase.map(
        (x, i) =>
          x.loose &&
          x.whole && (
            <p key={i} data-testid="fill-pallets">
              {t('foundation.blocks.pour.buy', {
                name: [
                  typeName(x.typeId),
                  x.kind !== 'normal' && t(`foundation.blocks.kind.${x.kind}`),
                  x.code,
                ]
                  .filter(Boolean)
                  .join(' '),
                n: x.buy,
                pallets: x.loose.pallets,
                pieces: x.loose.pieces,
                whole: x.whole.pallets,
                extra: x.whole.extra,
              })}
            </p>
          ),
      )}
      {fill.tooHigh.map((x, i) => (
        <p key={i} data-testid="fill-high">
          ⚠{' '}
          {t('foundation.blocks.pour.high', {
            name: wallName(x.wallId),
            mm: x.mm,
            max: x.maxMm,
          })}
        </p>
      ))}
      <SelectField
        label={t('foundation.blocks.pour.by')}
        value={by}
        options={GROUPS.map((k) => [k, t(`foundation.blocks.pour.group.${k}`)])}
        onChange={(v) => {
          setBy(v as (typeof GROUPS)[number]);
          setView({ ...view, only: null });
        }}
        testId="fill-by"
      />
      <ul className="foundation-runs">
        {fill[by].map((g, i) => {
          const on = view.only?.length === g.ids.length && view.only[0] === g.ids[0];
          return (
            <li key={g.key}>
              <button
                type="button"
                aria-pressed={on}
                data-testid="fill-group"
                onClick={() => setView({ ...view, only: on ? null : g.ids })}
              >
                <b>{name(g, i)}</b>
                <small>
                  {t('foundation.blocks.pour.pieces', { n: g.pieces })} · {sum(g)}
                </small>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="hint">{t('foundation.blocks.pour.hint')}</p>
    </div>
  );
}
