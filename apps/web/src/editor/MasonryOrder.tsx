import type { Masonry, MasonrySpec } from '@ed/core';
import {
  blockKey,
  masonryQuantities,
  type masonryPlan,
  rowBalance,
  setMasonrySpec,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField } from './fields';

const num = (v: number, digits = 1) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
export const GROUPS = {
  block: ['kerfMm', 'reservePct', 'palletPcs'],
  binder: ['glueKgPerM3', 'glueBagKg', 'mortarKgPerM3', 'mortarBagKg'],
  ring: [
    'ringFaces',
    'ringBlockMm',
    'ringBlockDepthMm',
    'ringInsulationMm',
    'uProfileMm',
    'uCoreCm2',
    'ringBars',
    'cornerBars',
    'cornerLengthMm',
    'cornerDiameterMm',
    'ringBarMm',
    'barStockM',
    'barLapMm',
    'stirrupStepMm',
    'stirrupLengthMm',
    'stirrupMm',
  ],
  ties: ['tieRows', 'tieScrews', 'insulationAnchorsPerM2'],
} as const satisfies Record<string, (keyof MasonrySpec)[]>;

/** Objednávka tvárnice pro celou stavbu, údaje výrobce a bilance této stěny po řadách. */
export function MasonryOrder(props: { draft: Masonry; plan: ReturnType<typeof masonryPlan> }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const key = blockKey(props.draft);
  const spec = p.masonrySpecs?.[key] ?? {};
  const order = masonryQuantities(p).orders.find((o) => o.key === key);
  const rows = rowBalance(props.plan, props.draft);
  const save = (next: MasonrySpec) =>
    dispatch(setMasonrySpec({ block: key, spec: Object.keys(next).length ? next : null }));
  const set = (name: keyof MasonrySpec, value: number | boolean | null) => {
    const next = { ...spec };
    delete next[name];
    save(value === null || value === false ? next : { ...next, [name]: value });
  };
  const check = (name: 'shareCuts' | 'profiled') => (
    <label>
      <input
        type="checkbox"
        checked={spec[name] === true}
        data-testid={`masonry-${name}`}
        onChange={(e) => set(name, e.target.checked)}
      />{' '}
      {t(`masonryOrder.${name}`)}
    </label>
  );
  return (
    <section data-testid="masonry-order">
      <h3>{t('masonryOrder.title', { name: props.draft.name })}</h3>
      {order ? (
        <>
          <p data-testid="masonry-total">
            {t('masonryOrder.total', { n: order.total })}
            {order.pallets &&
              ` · ${t('masonryOrder.pallets', { n: order.pallets.count, last: order.pallets.lastPcs })}`}
          </p>
          <p>
            {t('masonryOrder.detail', {
              full: order.full,
              cuts: order.cuts,
              blocks: order.cutBlocks,
              reserve: order.reserve,
              net: num(order.netM3, 2),
              waste: num(order.wasteM3, 2),
            })}
          </p>
          {order.saved > 0 && (
            <p data-testid="masonry-saved">
              {t(spec.shareCuts ? 'masonryOrder.saves' : 'masonryOrder.couldSave', {
                n: order.saved,
              })}
            </p>
          )}
          {order.packs.length > 0 && (
            <ul data-testid="masonry-packs">
              {order.packs.map((x) => (
                <li key={x.item + x.size}>
                  {t(`masonryOrder.item.${x.item}`)}
                  {x.size !== null && ` ${num(x.size)} mm`}: {num(x.qty, 2)}{' '}
                  {t(`masonryOrder.unit.${x.item}`)}
                  {x.kg !== null && ` (${num(x.kg)} kg)`}
                  {x.packs !== null && ` · ${t(`masonryOrder.pack.${x.item}`, { n: x.packs })}`}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p>{t('masonryOrder.unsaved')}</p>
      )}
      {check('shareCuts')}
      {check('profiled')}
      <details>
        <summary data-testid="masonry-spec">{t('masonryOrder.spec')}</summary>
        <p>{t('masonryOrder.specHint')}</p>
        {Object.entries(GROUPS).map(([group, names]) => (
          <fieldset key={group} className="order-group">
            <legend>{t(`masonryOrder.group.${group}`)}</legend>
            {names.map((name) => (
              <OptionalNumberField
                key={name}
                label={t(`masonryOrder.${name}`)}
                value={spec[name] ?? null}
                testId={`masonry-${name}`}
                onCommit={(v) => set(name, v)}
              />
            ))}
          </fieldset>
        ))}
      </details>
      <details>
        <summary data-testid="masonry-rows">{t('masonryOrder.rows')}</summary>
        <div className="brick-table">
          <table>
            <thead>
              <tr>
                {(['row', 'full', 'cuts', 'net', 'waste'] as const).map((k) => (
                  <th key={k}>{t(`masonryOrder.col.${k}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.row}>
                  <td>{r.row}</td>
                  <td>{r.full}</td>
                  <td>{r.cuts}</td>
                  <td>{num(r.netM3, 3)}</td>
                  <td>{num(r.wasteM3, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
