import {
  FOUNDATION_SUPPLY_BASES,
  type FoundationLayer,
  type FoundationOrder,
  type FoundationSupply,
  removeFoundationOrder,
  saveFoundationOrder,
} from '@ed/core';
import { type OrderResult, type PourPart, foundationOrders, supplyOf } from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number, digits = 3) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Vlastní přesah vrstvy a dovoz podle údajů dodavatele. */
export function LayerSupply({
  layer,
  volumeM3,
  save,
}: {
  layer: FoundationLayer;
  volumeM3: number;
  save: (v: FoundationLayer) => void;
}) {
  const { t } = useTranslation();
  // pole starého rozměru se do příkazu neposílá, chybí = jako deska
  const { supply, overhangMm, ...base } = layer;
  const write = (c: { supply?: FoundationSupply | undefined; overhangMm?: number | undefined }) => {
    const next = { supply, overhangMm, ...c };
    save({
      ...base,
      ...(next.supply && { supply: next.supply }),
      ...(next.overhangMm !== undefined && { overhangMm: next.overhangMm }),
    });
  };
  const set = (c: Partial<FoundationSupply>) => supply && write({ supply: { ...supply, ...c } });
  const x = supply && supplyOf(volumeM3, supply);
  const both = (tons: number, m3: number) => `${fmt(tons)} t (${fmt(m3)} m³)`;
  return (
    <details open={supply ? true : undefined}>
      <summary data-testid="layer-supply">{t('foundation.supply.title')}</summary>
      <p className="hint">{t('foundation.supply.hint')}</p>
      <div className="heat-fields">
        <OptionalNumberField
          label={t('foundation.supply.overhangMm')}
          min={-2000}
          value={overhangMm ?? null}
          placeholder={t('foundation.supply.inherit')}
          testId="layer-overhang"
          onCommit={(v) => write({ overhangMm: v ?? undefined })}
        />
        <SelectField
          label={t('foundation.supply.basis')}
          value={supply?.basis ?? ''}
          testId="supply-basis"
          options={[
            ['', t('foundation.supply.none')],
            ...FOUNDATION_SUPPLY_BASES.map((k): [string, string] => [
              k,
              t(`foundation.supply.${k}`),
            ]),
          ]}
          onChange={(v) =>
            write({
              supply: v
                ? {
                    densityTm3: null,
                    note: '',
                    reservePct: 0,
                    stepT: null,
                    truckM3: null,
                    truckT: null,
                    ...supply,
                    basis: v as FoundationSupply['basis'],
                    // jiný způsob má jinou jednotku, hodnota se zadá znovu
                    value: null,
                  }
                : undefined,
            })
          }
        />
        {supply && (
          <>
            <OptionalNumberField
              label={t(`foundation.supply.value.${supply.basis}`)}
              min={supply.basis === 'factor' || supply.basis === 'direct' ? 0.01 : 0}
              value={supply.value}
              placeholder={t('foundation.unset')}
              testId="supply-value"
              onCommit={(value) => set({ value })}
            />
            {(['densityTm3', 'truckM3', 'truckT', 'stepT', 'stepM3'] as const).map((k) => (
              <OptionalNumberField
                key={k}
                label={t(`foundation.supply.${k}`)}
                min={0.01}
                value={supply[k] ?? null}
                placeholder={t('foundation.unset')}
                testId={`supply-${k}`}
                // zaokrouhluje se jen v jedné jednotce
                onCommit={(v) =>
                  set({
                    [k]: v,
                    ...(v && k === 'stepT' && { stepM3: null }),
                    ...(v && k === 'stepM3' && { stepT: null }),
                  })
                }
              />
            ))}
            <NumberField
              label={t('foundation.supply.reservePct')}
              min={0}
              value={supply.reservePct}
              testId="supply-reserve"
              onCommit={(reservePct) => set({ reservePct })}
            />
            <TextField
              label={t('foundation.supply.note')}
              value={supply.note}
              onCommit={(v) => set({ note: v.trim() })}
            />
          </>
        )}
      </div>
      {x && supply.value !== null && (
        <p data-testid="supply-result">
          {[
            x.looseM3 !== null && t('foundation.supply.loose', { v: fmt(x.looseM3) }),
            (x.orderT !== null || x.orderM3 !== null) &&
              t('foundation.supply.order', {
                v:
                  x.orderT !== null && x.orderM3 !== null
                    ? both(x.orderT, x.orderM3)
                    : x.orderT !== null
                      ? `${fmt(x.orderT)} t`
                      : `${fmt(x.orderM3!)} m³`,
              }),
            x.trips &&
              t('foundation.supply.trips', {
                n: x.trips.count,
                full: both(x.trips.fullT, x.trips.fullM3),
                last: both(x.trips.lastT, x.trips.lastM3),
              }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {x?.missing.map((k) => (
        <p key={k} className="hint">
          {t(`foundation.supply.missing.${k}`)}
        </p>
      ))}
    </details>
  );
}

/** Objednávky betonu po betonážích. */
export function FoundationOrders() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [name, setName] = useState('');
  const { parts, free, orders } = foundationOrders(p);
  if (!parts.length && !orders.length) return null;
  const label = (x: PourPart) =>
    [
      t(`foundation.orders.${x.kind}`, { name: x.name }),
      x.stage !== null && t('foundation.orders.stage', { n: x.stage }),
      x.concrete || t('foundation.orders.noMix'),
      x.volumeM3 === null ? '?' : `${fmt(x.volumeM3)} m³`,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div data-testid="foundation-orders">
      <h4>{t('foundation.orders.title')}</h4>
      <p className="hint">{t('foundation.orders.hint')}</p>
      {orders.map((x) => (
        <Order key={x.order.id} value={x} parts={parts} label={label} />
      ))}
      {free.length > 0 && (
        <p data-testid="orders-free">
          {t('foundation.orders.free', { list: free.map(label).join('; ') })}
        </p>
      )}
      <form
        className="foundation-split"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          dispatch(saveFoundationOrder({ name: name.trim() }));
          setName('');
        }}
      >
        <label>
          {t('foundation.orders.new')}
          <input value={name} data-testid="order-new" onChange={(e) => setName(e.target.value)} />
        </label>
        <button disabled={!name.trim()} data-testid="order-add">
          {t('foundation.orders.add')}
        </button>
      </form>
    </div>
  );
}

function Order({
  value: x,
  parts,
  label,
}: {
  value: OrderResult;
  parts: PourPart[];
  label: (x: PourPart) => string;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { order } = x;
  const save = (c: Partial<Omit<FoundationOrder, 'id'>>) =>
    dispatch(saveFoundationOrder({ id: order.id, ...c }));
  return (
    <fieldset data-testid="foundation-order">
      <legend>{order.name}</legend>
      <div className="foundation-parts">
        {parts.map((k) => (
          <label key={k.key} className="foundation-check">
            <input
              type="checkbox"
              checked={order.parts.includes(k.key)}
              onChange={(e) =>
                save({
                  parts: e.target.checked
                    ? [...order.parts, k.key]
                    : order.parts.filter((v) => v !== k.key),
                })
              }
            />
            {label(k)}
          </label>
        ))}
      </div>
      <div className="heat-fields">
        <TextField
          label={t('foundation.orders.name')}
          value={order.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <label>
          {t('foundation.orders.date')}
          <input type="date" value={order.date} onChange={(e) => save({ date: e.target.value })} />
        </label>
        {(['reservePct', 'extraM3'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.orders.${k}`)}
            min={0}
            value={order[k]}
            testId={`order-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {(['stepM3', 'truckM3'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.orders.${k}`)}
            min={0.01}
            value={order[k]}
            placeholder={t('foundation.unset')}
            testId={`order-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <TextField
          label={t('foundation.orders.reason')}
          value={order.reason}
          testId="order-reason"
          onCommit={(v) => save({ reason: v.trim(), ...(!v.trim() && { overrideM3: null }) })}
        />
        {order.reason ? (
          <OptionalNumberField
            label={t('foundation.orders.overrideM3')}
            min={0.01}
            value={order.overrideM3}
            placeholder={t('foundation.orders.computed', { v: fmt(x.roundedM3) })}
            testId="order-overrideM3"
            onCommit={(overrideM3) => save({ overrideM3 })}
          />
        ) : (
          <p className="hint">{t('foundation.orders.needReason')}</p>
        )}
      </div>
      {x.issues.length > 0 && (
        <ul data-testid="order-issues">
          {x.issues.map((k) => (
            <li key={k}>
              {t(`foundation.orders.issue.${k}`)}{' '}
              {k === 'lost' && (
                <Action
                  small
                  onClick={() => save({ parts: order.parts.filter((v) => !x.lost.includes(v)) })}
                >
                  {t('foundation.orders.clean')}
                </Action>
              )}
            </li>
          ))}
        </ul>
      )}
      <p data-testid="order-result">
        <b>{t('foundation.orders.result', { v: fmt(x.orderM3) })}</b>
        {x.trips &&
          x.trips.count > 0 &&
          ` · ${t('foundation.orders.trips', {
            n: x.trips.count,
            full: fmt(x.trips.full),
            last: fmt(x.trips.last),
          })}`}
        <br />
        <small>
          {t('foundation.orders.how', {
            base: fmt(x.baseM3),
            reserve: fmt(x.reserveM3),
            extra: fmt(order.extraM3),
            needed: fmt(x.neededM3, 4),
          })}
        </small>
      </p>
      <Action kind="danger" small onClick={() => dispatch(removeFoundationOrder({ id: order.id }))}>
        {t('foundation.orders.remove')}
      </Action>
    </fieldset>
  );
}
