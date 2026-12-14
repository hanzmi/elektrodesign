import { type Invoice, saveInvoice, deleteInvoice } from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { keyPadInput } from './keyPadInput';
import './invoices.css';

const money = (value: number) =>
  (value / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
function parse(value: string) {
  const text = value.trim().replace(/\s/g, '');
  if (!/^\d{1,10}([,.]\d{1,2})?$/.test(text)) return NaN;
  return Math.round(Number(text.replace(',', '.')) * 100);
}
export function Invoices({ plan, partial }: { plan: number; partial: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const invoices = useProjectStore((s) => s.project.invoices) ?? [];
  const [editing, edit] = useState<Invoice | 'new' | null>(null);
  const [error, setError] = useState('');
  const current = editing === 'new' ? null : editing;
  const billed = invoices.reduce((s, v) => s + v.amount, 0);
  const paid = invoices.reduce((s, v) => s + v.paid, 0);
  const balance = plan - billed;
  function open(item: typeof editing) {
    edit(item);
    setError('');
  }
  return (
    <section className="invoices">
      <div className="invoice-summary">
        {(
          [
            ['plan', plan],
            ['billed', billed],
            ['paid', paid],
            ['outstanding', billed - paid],
            [balance < 0 ? 'over' : 'remaining', Math.abs(balance)],
          ] as const
        ).map(([key, v]) => (
          <div key={key} className={key === 'over' ? 'over' : ''}>
            {t('invoice.' + key)}
            <strong>{money(v)}</strong>
          </div>
        ))}
      </div>
      {partial && <p className="hint warn">{t('invoice.partial')}</p>}
      <p>{t('invoice.note')}</p>
      {!editing ? (
        <button className="add-invoice" onClick={() => open('new')}>
          {t('invoice.add')}
        </button>
      ) : (
        <form
          key={current?.id ?? 'new'}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const read = (k: string) => String(data.get(k) ?? '').trim();
            const supplier = read('supplier'),
              number = read('number'),
              date = read('date'),
              amount = parse(read('amount')),
              paid = parse(read('paid') || '0');
            if (
              !supplier ||
              !number ||
              !date ||
              !Number.isFinite(amount) ||
              amount <= 0 ||
              !Number.isFinite(paid) ||
              paid > amount
            ) {
              setError('invalid');
              return;
            }
            if (
              invoices.some(
                (i) =>
                  i.id !== current?.id &&
                  i.supplier.toLowerCase() === supplier.toLowerCase() &&
                  i.number.toLowerCase() === number.toLowerCase(),
              )
            ) {
              setError('duplicate');
              return;
            }
            dispatch(
              saveInvoice({
                ...(current ? { id: current.id } : {}),
                supplier,
                number,
                date,
                amount,
                paid,
              }),
            );
            open(null);
          }}
        >
          <label>
            {t('invoice.supplier')}
            <input name="supplier" maxLength={150} required defaultValue={current?.supplier} />
          </label>
          <label>
            {t('invoice.number')}
            <input name="number" maxLength={80} required defaultValue={current?.number} />
          </label>
          <label>
            {t('invoice.date')}
            <input
              type="date"
              name="date"
              max="9999-12-31"
              required
              defaultValue={current?.date ?? new Date().toLocaleDateString('sv-SE')}
            />
          </label>
          {(['amount', 'paid'] as const).map((key) => (
            <label key={key}>
              {t('invoice.' + key)} (Kč)
              <input
                name={key}
                required={key === 'amount'}
                inputMode="decimal"
                onKeyDown={keyPadInput}
                onFocus={(e) => e.currentTarget.select()}
                defaultValue={
                  current ? String(current[key] / 100).replace('.', ',') : key === 'paid' ? '0' : ''
                }
              />
            </label>
          ))}
          {error && <strong role="alert">{t('invoice.' + error)}</strong>}
          <div>
            <button className="add-invoice" type="submit">
              {t('invoice.save')}
            </button>{' '}
            <button type="button" onClick={() => open(null)}>
              {t('invoice.cancel')}
            </button>
          </div>
        </form>
      )}
      {!invoices.length ? (
        <p>{t('invoice.empty')}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                {['date', 'supplier', 'number', 'amount', 'paid', 'outstanding', 'actions'].map(
                  (k) => (
                    <th key={k}>{t('invoice.' + k)}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {[...invoices]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((i) => (
                  <tr key={i.id}>
                    <td>{i.date.split('-').reverse().join('.')}</td>
                    <td>{i.supplier}</td>
                    <td>{i.number}</td>
                    <td>{money(i.amount)}</td>
                    <td>{money(i.paid)}</td>
                    <td>{money(i.amount - i.paid)}</td>
                    <td>
                      {i.amount > i.paid && (
                        <button
                          disabled={!!editing}
                          onClick={() => dispatch(saveInvoice({ ...i, paid: i.amount }))}
                        >
                          {t('invoice.settle')}
                        </button>
                      )}
                      <button disabled={!!editing} onClick={() => open(i)}>
                        {t('invoice.edit')}
                      </button>
                      <button
                        disabled={!!editing}
                        onClick={() => {
                          if (window.confirm(t('invoice.confirm', { number: i.number })))
                            dispatch(deleteInvoice({ id: i.id }));
                        }}
                      >
                        {t('invoice.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
