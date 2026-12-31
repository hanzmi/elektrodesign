import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  removeOffer,
  saveOffer,
  setOfferLocked,
  updateCostItem,
  useOffer as chooseOffer,
  type Offer,
} from '@ed/core';
import { compareOffers, type BomLine } from '@ed/electrical';
import { bomRow } from '../bomView';
import { useProjectStore } from '../store';
import { NameOptions } from './Contacts';
import { Decimal } from './CostViews';
import { money } from './InvoiceBudget';
import { Action } from '../ui/controls';

const day = (date: string) => date.split('-').reverse().join('.');
type Prices = Record<string, { priceCzk: number | null; packQty: number | null }>;
type Editing = { offer: Offer | null; newVersion: boolean };

/** Nabídky dodavatelů, jejich verze a porovnání nad stejným výkazem. */
export function Offers({
  lines,
  onDirty,
}: {
  lines: readonly BomLine[];
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const [editing, edit] = useState<Editing | null>(null);
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const all = compareOffers(project, lines);
  const shown = all.offers.flatMap(({ offer }) => (hidden.includes(offer.id) ? [] : [offer.id]));
  const compared = shown.length === all.offers.length ? all : compareOffers(project, lines, shown);
  const title = (o: Offer) => t('offer.title', { ...o });
  const today = new Date().toLocaleDateString('sv-SE');
  if (editing)
    return (
      <OfferForm
        key={editing.offer?.id ?? 'new'}
        {...editing}
        lines={lines}
        close={() => {
          onDirty(false);
          edit(null);
        }}
        onDirty={onDirty}
      />
    );
  return (
    <section className="costing">
      <p>{t('offer.note')}</p>
      <button className="add-invoice" onClick={() => edit({ offer: null, newVersion: false })}>
        {t('offer.add')}
      </button>
      {!all.offers.length ? (
        <p>{t('offer.empty')}</p>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table data-testid="offer-list">
              <thead>
                <tr>
                  {['compare', 'offer', 'valid', 'total', 'common', 'actions'].map((k) => (
                    <th key={k}>{t('offer.' + k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {all.offers.map(({ offer: o, totalCents, missing, extra }) => {
                  const common = compared.offers.find((v) => v.offer.id === o.id);
                  return (
                    <tr key={o.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={t('offer.compare') + ' · ' + title(o)}
                          checked={!hidden.includes(o.id)}
                          onChange={(e) =>
                            setHidden(
                              e.target.checked
                                ? hidden.filter((v) => v !== o.id)
                                : [...hidden, o.id],
                            )
                          }
                        />
                      </td>
                      <td>
                        {title(o)} {o.locked && <b>{t('offer.locked')}</b>}
                        <small>{day(o.date)}</small>
                        {missing.length > 0 && (
                          <div>{t('offer.missing', { n: missing.length })}</div>
                        )}
                        {extra.length > 0 && <div>{t('offer.extra', { n: extra.length })}</div>}
                      </td>
                      <td>
                        {o.validUntil ? day(o.validUntil) : '—'}
                        {o.validUntil && o.validUntil < today && <div>{t('offer.expired')}</div>}
                      </td>
                      <td>{money(totalCents)}</td>
                      <td>{common && compared.common ? money(common.commonCents) : '—'}</td>
                      <td>
                        <button onClick={() => dispatch(chooseOffer({ offerId: o.id }))}>
                          {t('offer.useAll')}
                        </button>
                        <button onClick={() => edit({ offer: o, newVersion: true })}>
                          {t('offer.newVersion')}
                        </button>
                        <button
                          onClick={() => dispatch(setOfferLocked({ id: o.id, locked: !o.locked }))}
                        >
                          {t(o.locked ? 'offer.unlock' : 'offer.lock')}
                        </button>
                        <button
                          disabled={o.locked}
                          onClick={() => edit({ offer: o, newVersion: false })}
                        >
                          {t('invoice.edit')}
                        </button>
                        <Action
                          kind="danger"
                          disabled={o.locked}
                          onClick={() => {
                            if (window.confirm(t('offer.confirm', { name: title(o) })))
                              dispatch(removeOffer({ id: o.id }));
                          }}
                        >
                          {t('invoice.delete')}
                        </Action>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p>{t('offer.commonNote', { n: compared.common })}</p>
          <div style={{ overflowX: 'auto' }}>
            <table data-testid="offer-comparison">
              <thead>
                <tr>
                  <th>{t('budget.item')}</th>
                  <th>{t('cost.buyQty')}</th>
                  {compared.offers.map(({ offer }) => (
                    <th key={offer.id}>{title(offer)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {compared.rows.map(({ key, line, current, cells }) => {
                  const row = bomRow(project, line, t);
                  return (
                    <tr key={key}>
                      <td>
                        {row.name}
                        {current.source === 'own' && <small>{t('offer.ownWins')}</small>}
                      </td>
                      <td>
                        {current.buyQty.toLocaleString('cs-CZ')} {row.unit}
                      </td>
                      {cells.map((cell, i) => {
                        const { offer } = compared.offers[i]!;
                        if (!cell) return <td key={offer.id}>{t('offer.none')}</td>;
                        const chosen = project.costItems?.[key]?.offerId === offer.id;
                        return (
                          <td key={offer.id} className={cell.best ? 'best' : undefined}>
                            <strong>{money(cell.cents)}</strong>
                            <small>
                              {t('offer.perUnit', {
                                price: money(Math.round(cell.priceCzk * 100)),
                                unit: row.unit,
                              })}
                              {cell.best && ' · ' + t('offer.best')}
                            </small>
                            {!!cell.changeCzk && (
                              <small>
                                {t('offer.change', {
                                  amount:
                                    (cell.changeCzk > 0 ? '+' : '') +
                                    money(Math.round(cell.changeCzk * 100)),
                                })}
                              </small>
                            )}
                            <button
                              aria-pressed={chosen}
                              onClick={() =>
                                dispatch(updateCostItem({ key, offerId: chosen ? null : offer.id }))
                              }
                            >
                              {t(chosen ? 'offer.chosen' : 'offer.choose')}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function OfferForm({
  offer,
  newVersion,
  lines,
  close,
  onDirty,
}: Editing & {
  lines: readonly BomLine[];
  close: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const [prices, setPrices] = useState<Prices>(() =>
    Object.fromEntries(
      (offer?.items ?? []).map((i) => [
        i.key,
        { priceCzk: i.priceCzk, packQty: i.packQty ?? null },
      ]),
    ),
  );
  const [error, setError] = useState('');
  const rows = lines.map((l) => bomRow(project, l, t));
  const known = new Set(rows.map((r) => r.key));
  const names = new Map([
    ...(offer?.items ?? []).map((i) => [i.key, i.name] as const),
    ...rows.map((r) => [r.key, r.name] as const),
  ]);
  const today = new Date().toLocaleDateString('sv-SE');
  const fresh = !offer || newVersion;
  return (
    <form
      className="costing"
      onInput={() => onDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const read = (k: string) => String(data.get(k) ?? '').trim();
        const items = Object.entries(prices).flatMap(([key, v]) =>
          v.priceCzk === null
            ? []
            : [
                {
                  key,
                  name: names.get(key)!,
                  priceCzk: v.priceCzk,
                  ...(v.packQty ? { packQty: v.packQty } : {}),
                },
              ],
        );
        const date = read('date'),
          validUntil = read('validUntil') || null;
        if (!items.length) return setError('offer.noItems');
        if (validUntil && validUntil < date) return setError('offer.badDate');
        dispatch(
          saveOffer({
            ...(fresh ? {} : { id: offer.id }),
            supplier: read('supplier'),
            number: read('number'),
            date,
            validUntil,
            items,
          }),
        );
        const failed = useProjectStore.getState().commandError;
        if (failed) return setError(failed);
        close();
      }}
    >
      <h3>{t(!offer ? 'offer.add' : newVersion ? 'offer.newVersion' : 'invoice.edit')}</h3>
      <div className="cost-fields">
        <label>
          {t('invoice.supplier')}
          <input
            name="supplier"
            required
            maxLength={150}
            readOnly={newVersion}
            list="offer-names"
            defaultValue={offer?.supplier}
          />
          <NameOptions id="offer-names" />
        </label>
        <label>
          {t('offer.number')}
          <input
            name="number"
            required
            maxLength={80}
            readOnly={newVersion}
            defaultValue={offer?.number}
          />
        </label>
        <label>
          {t('offer.date')}
          <input
            name="date"
            type="date"
            required
            max="9999-12-31"
            defaultValue={fresh ? today : offer.date}
          />
        </label>
        <label>
          {t('offer.valid')}
          <input
            name="validUntil"
            type="date"
            max="9999-12-31"
            defaultValue={fresh ? '' : (offer.validUntil ?? '')}
          />
        </label>
      </div>
      <p>{t('offer.formNote')}</p>
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t('budget.item')}</th>
              <th>{t('budget.amount')}</th>
              <th>{t('cost.packQty')}</th>
              <th>{t('offer.price')}</th>
            </tr>
          </thead>
          <tbody>
            {[
              ...rows,
              // položky, které mezitím z výkresu zmizely, se při úpravě neztratí
              ...(offer?.items ?? []).filter((i) => !known.has(i.key)),
            ].map((r) => {
              const value = prices[r.key] ?? { priceCzk: null, packQty: null };
              const set = (changes: Partial<typeof value>) => {
                setError('');
                setPrices((all) => ({ ...all, [r.key]: { ...value, ...changes } }));
              };
              return (
                <tr key={r.key}>
                  <td>
                    {r.name}
                    {!('qty' in r) && <div>{t('procurement.removed')}</div>}
                  </td>
                  <td>{'qty' in r && r.qty.toLocaleString('cs-CZ') + ' ' + r.unit}</td>
                  <td>
                    {!r.key.startsWith('work:') && (
                      <Decimal
                        label={t('cost.packQty') + ' · ' + r.name}
                        value={value.packQty}
                        commit={(packQty) => set({ packQty: packQty || null })}
                      />
                    )}
                  </td>
                  <td>
                    <Decimal
                      label={t('offer.price') + ' · ' + r.name}
                      value={value.priceCzk}
                      commit={(priceCzk) => set({ priceCzk })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <strong role="alert">{error.startsWith('offer.') ? t(error) : error}</strong>}
      <div>
        <button className="add-invoice" type="submit">
          {t('offer.save')}
        </button>{' '}
        <button type="button" onClick={close}>
          {t('invoice.cancel')}
        </button>
      </div>
    </form>
  );
}
