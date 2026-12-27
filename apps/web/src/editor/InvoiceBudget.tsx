import { keyPadInput } from './keyPadInput';
import { useTranslation } from 'react-i18next';
import type { CostPlace, Id, Invoice, Project } from '@ed/core';
import { invoiceNet } from '@ed/electrical';
export type BudgetLine = { key: string; name: string; cents: number | null; missing: number };
export type Part = { key: string; name: string; value: string; roomId?: CostPlace };
export const money = (value: number) =>
  (value / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
export function parse(value: string) {
  const text = value.trim().replace(/\s/g, '');
  if (!/^\d{1,10}([,.]\d{1,2})?$/.test(text)) return NaN;
  return Math.round(Number(text.replace(',', '.')) * 100);
}
export const decimal = (n: number) => (n / 100).toFixed(2).replace('.', ',');
export function breakdown(parts: Part[], amount: number) {
  const allocations = parts.map(({ value, ...part }) => ({ ...part, cents: parse(value) }));
  const left = amount - allocations.reduce((s, a) => s + a.cents, 0);
  return {
    allocations,
    left,
    invalid:
      allocations.some((a) => !(a.cents > 0)) ||
      left < 0 ||
      new Set(parts.map((p) => JSON.stringify([p.key, p.roomId]))).size !== parts.length,
  };
}

export function Allocate({
  rows,
  invoices,
  parts,
  setParts,
  amount,
  supplier,
  text,
  rooms,
}: {
  rooms: ReadonlyMap<Id, string>;
  rows: BudgetLine[];
  invoices: Invoice[];
  parts: Part[];
  setParts: (parts: Part[]) => void;
  amount: number;
  supplier: string;
  text: string;
}) {
  const { t } = useTranslation();
  const { left, invalid } = breakdown(parts, amount);
  const available = rows.filter((r) => !parts.some((p) => p.key === r.key && !p.roomId));
  const previous = new Set(
    invoices
      .filter((i) => i.supplier.toLowerCase() === supplier.trim().toLowerCase())
      .flatMap((i) => i.allocations?.map((a) => a.key) ?? []),
  );
  const codes = new Set(text.toUpperCase().split(/[^\p{L}\d_.-]+/u));
  const matches = available.filter(
    (r) => r.key.startsWith('device:') && codes.has(r.key.slice(7).toUpperCase()),
  );
  const suggestions = matches.length ? matches : available.filter((r) => previous.has(r.key));
  function add(key: string) {
    const row = available.find((r) => r.key === key);
    if (row) setParts([...parts, { key, name: row.name, value: left > 0 ? decimal(left) : '' }]);
  }
  if (!rows.length && !parts.length) return null;
  return (
    <div className="bill-split">
      <strong>Přiřazení k rozpočtu</strong>
      <p>
        Vyberte položku pro celou fakturu. Pro rozdělení upravte částku a přidejte další položku.
      </p>
      {suggestions.length > 0 && (
        <div>
          {matches.length ? 'Podle kódu v dokladu' : 'Dříve u stejného dodavatele'}{' '}
          {suggestions.slice(0, 4).map((r) => (
            <button type="button" key={r.key} onClick={() => add(r.key)}>
              + {r.name}
            </button>
          ))}
        </div>
      )}
      {parts.map((p, index) => (
        <div className="bill-part" key={index}>
          <span>
            {rows.find((r) => r.key === p.key)?.name ?? p.name + ' (mimo aktuální rozpočet)'}
          </span>
          <input
            aria-label={'Přiřazená částka v Kč · ' + p.name}
            inputMode="decimal"
            onKeyDown={(e) => {
              const value = keyPadInput(e);
              if (value !== undefined) setParts(parts.map((a) => (a === p ? { ...a, value } : a)));
            }}
            value={p.value}
            onChange={(e) =>
              setParts(parts.map((a) => (a === p ? { ...a, value: e.target.value } : a)))
            }
          />
          <select
            aria-label={t('invoice.room') + ' · ' + p.name}
            value={p.roomId ?? ''}
            onChange={(e) => {
              const rest = { key: p.key, name: p.name, value: p.value };
              const roomId = e.target.value as CostPlace | '';
              setParts(
                parts.map((a) => (a === p ? { ...rest, ...(roomId ? { roomId } : {}) } : a)),
              );
            }}
          >
            <option value="">{t('invoice.wholeSite')}</option>
            {[...rooms].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="none">{t('budget.none')}</option>
            {p.roomId && p.roomId !== 'none' && !rooms.has(p.roomId) && (
              <option value={p.roomId}>{t('invoice.removedRoom')}</option>
            )}
          </select>
          <button type="button" onClick={() => setParts(parts.filter((_, i) => i !== index))}>
            Odebrat
          </button>
        </div>
      ))}
      {!!available.length && (
        <select aria-label="Přidat položku rozpočtu" value="" onChange={(e) => add(e.target.value)}>
          <option value="">+ Přidat položku rozpočtu</option>
          {available.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name} · {r.cents === null ? 'bez ceny' : money(r.cents)}
            </option>
          ))}
        </select>
      )}
      <div aria-live="polite">
        {invalid ? (
          <strong className="warn">
            Zkontrolujte rozdělení. Částky musí být kladné a součet nesmí překročit fakturu.
          </strong>
        ) : Number.isFinite(left) ? (
          left ? (
            'Zbývá přiřadit ' + money(left)
          ) : (
            'Celá částka je přiřazena'
          )
        ) : (
          'Zadejte částku faktury.'
        )}
      </div>
    </div>
  );
}

export function Comparison({
  project,
  rows,
  invoices,
}: {
  project: Pick<Project, 'costSettings'>;
  rows: BudgetLine[];
  invoices: Invoice[];
}) {
  const amounts = new Map<string, number>();
  const names = new Map(rows.map((r) => [r.key, r.name]));
  let rest = 0;
  for (const i of invoices) {
    const bill = invoiceNet(project, i);
    rest += bill.rest;
    for (const a of bill.allocations) {
      amounts.set(a.key, (amounts.get(a.key) ?? 0) + a.cents);
      if (!names.has(a.key)) names.set(a.key, a.name);
    }
  }
  if (!invoices.length) return null;
  return (
    <details className="bill-split" open={amounts.size > 0}>
      <summary>
        <b>Plán a fakturace podle položek</b> · Nepřiřazeno {money(rest)}
      </summary>
      <p>
        Nepřiřazené částky jsou zahrnuté v celkové fakturaci stavby. U položek bez úplné ceny se
        rozdíl nepočítá.
      </p>
      {!!names.size && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Položka</th>
                <th>Plán</th>
                <th>Fakturováno</th>
                <th>Zbývá z plánu</th>
              </tr>
            </thead>
            <tbody>
              {Array.from(names, ([key, name]) => {
                const row = rows.find((r) => r.key === key);
                const plan = row?.missing ? null : row?.cents;
                const spent = amounts.get(key) ?? 0;
                return (
                  <tr key={key}>
                    <td>
                      {name}
                      {!row && ' (mimo aktuální rozpočet)'}
                    </td>
                    <td>{plan == null ? '—' : money(plan)}</td>
                    <td>{money(spent)}</td>
                    <td>
                      {plan == null ? (
                        '—'
                      ) : spent > plan ? (
                        <strong className="warn">Překročeno o {money(spent - plan)}</strong>
                      ) : (
                        money(plan - spent)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
