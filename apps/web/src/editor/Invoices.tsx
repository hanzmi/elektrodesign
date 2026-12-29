import {
  money,
  parse,
  decimal,
  Allocate,
  Comparison,
  breakdown,
  type Part,
  type BudgetLine,
} from './InvoiceBudget';
import { invoiceNet } from '@ed/electrical';
import { InvoicePicker } from './InvoicePicker';
import { loadPdfTools } from '../import/pdf-lazy';
import type { InvoiceHints } from '@ed/import';
import {
  isCompany,
  invoiceEntries,
  type Id,
  type Invoice,
  saveInvoice,
  deleteInvoice,
} from '@ed/core';
import { downloadBytes } from '../file';
import { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { keyPadInput } from './keyPadInput';
import './invoices.css';
import { Action } from '../ui/controls';
import { FilterBar, matches } from '../ui/filter';
import { openArea } from '../navigate';
import { shortDay } from './siteText';

export function Invoices({
  rows,
  rooms,
  plan,
  partial,
  focus,
  onDirty,
  onItem,
}: {
  rows: BudgetLine[];
  rooms: ReadonlyMap<Id, string>;
  plan: number;
  partial: boolean;
  /** Doklad, na který se přišlo z položky nebo z deníku. */
  focus: Id | undefined;
  onDirty: (dirty: boolean) => void;
  onItem: (key: string) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const project = useProjectStore((s) => s.project);
  const invoices = project.invoices ?? [];
  const known = new Set(rows.map((r) => r.key));
  const [editing, edit] = useState<Invoice | 'new' | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [textSource, setTextSource] = useState('');
  const [total, setTotal] = useState(NaN);
  const [vendor, setVendor] = useState('');
  function syncFields() {
    if (!form.current) return;
    const data = new FormData(form.current);
    setVendor(String(data.get('supplier') ?? ''));
    setTotal(parse(String(data.get('amount') ?? '')));
  }
  const [error, setError] = useState('');
  const assets = useProjectStore((s) => s.assets);
  const addAsset = useProjectStore((s) => s.addAsset);
  const [attachment, setAttachment] = useState<Invoice['attachment']>();
  const [reading, setReading] = useState(false);
  const pending = useRef<Uint8Array | null>(null);

  const form = useRef<HTMLFormElement>(null);
  const [hints, setHints] = useState<InvoiceHints | null>(null);
  const auto = useRef(new Map<string, string>());
  const touched = useRef(new Set<string>());
  function clearHints() {
    for (const [name, value] of auto.current) {
      const field = form.current?.elements.namedItem(name);
      if (field instanceof HTMLInputElement && field.value === value && !touched.current.has(name))
        field.value = field.defaultValue;
    }
    auto.current.clear();
    setHints(null);
    setTextSource('');
    syncFields();
  }
  async function suggest(bytes: Uint8Array) {
    setReading(true);
    try {
      const { invoiceText, invoiceHints } = await loadPdfTools();
      const text = await invoiceText(bytes);
      setTextSource(text);
      let found = invoiceHints(text);
      // Skeny mohou mít v textové vrstvě jen číslo stránky nebo vodoznak.
      if (
        !Object.keys(found).length &&
        text.trim().length < 80 &&
        !/záloh|dobropis|uhrazeno|opravný/i.test(text)
      )
        found = await (await import('../import/scan')).scanInvoice(bytes);
      for (const [name, value] of Object.entries(found)) {
        const field = form.current?.elements.namedItem(name);
        if (
          !(field instanceof HTMLInputElement) ||
          touched.current.has(name) ||
          (field.value && (name !== 'date' || editing !== 'new'))
        )
          continue;
        field.value = value;
        auto.current.set(name, value);
      }
      syncFields();
      setHints(found);
    } catch {
      setHints({});
    } finally {
      setReading(false);
    }
  }
  const [picker, showPicker] = useState<InvoiceHints>();
  const source = attachment && (pending.current ?? assets[attachment.assetId]);
  const current = editing === 'new' ? null : editing;
  const billed = invoices.reduce((s, v) => s + v.amount, 0);
  const paid = invoices.reduce((s, v) => s + v.paid, 0);
  const company = isCompany(project);
  const net = invoices.reduce((s, v) => s + invoiceNet(project, v).net, 0);
  const balance = plan - net;
  const [query, search] = useState('');
  const shown = [...invoices]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((i) =>
      matches(
        query,
        i.supplier,
        i.number,
        shortDay(i.date),
        decimal(i.amount),
        i.allocations?.map((a) => a.name).join(' '),
      ),
    );
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (focus) body.current?.querySelector('[data-shown]')?.scrollIntoView({ block: 'center' });
  }, [focus]);
  function open(item: typeof editing) {
    onDirty(false);
    pending.current = null;
    setAttachment(item && item !== 'new' ? item.attachment : undefined);
    touched.current.clear();
    auto.current.clear();
    setHints(null);
    const bill = item && item !== 'new' ? item : null;
    setParts(bill?.allocations?.map(({ cents, ...a }) => ({ ...a, value: decimal(cents) })) ?? []);
    setTextSource('');
    setTotal(bill?.amount ?? NaN);
    setVendor(bill?.supplier ?? '');
    edit(item);
    setError('');
  }
  return (
    <section className="invoices" data-mcp-private="">
      <div className="invoice-summary">
        {(
          [
            ['plan', plan],
            ['billed', billed],
            ['paid', paid],
            ['outstanding', billed - paid],
            [balance < 0 ? 'over' : 'remaining', Math.abs(balance)],
            ...(net === billed ? [] : [['billedNet', net] as const]),
          ] as const
        ).map(([key, v]) => (
          <div key={key} className={key === 'over' ? 'over' : ''}>
            {t('invoice.' + key)}
            <strong>{money(v)}</strong>
          </div>
        ))}
      </div>
      {partial && <p className="hint warn">{t('invoice.partial')}</p>}
      <p>{t(company ? 'invoice.note' : 'invoice.noteSelf')}</p>
      {!editing ? (
        <button className="add-invoice" onClick={() => open('new')}>
          {t('invoice.add')}
        </button>
      ) : (
        <form
          ref={form}
          onInput={(e) => {
            if (e.target instanceof HTMLInputElement) touched.current.add(e.target.name);
            onDirty(true);
            syncFields();
          }}
          key={current?.id ?? 'new'}
          onSubmit={(e) => {
            e.preventDefault();
            if (reading) return;
            const data = new FormData(e.currentTarget);
            const read = (k: string) => String(data.get(k) ?? '').trim();
            const supplier = read('supplier'),
              number = read('number'),
              date = read('date'),
              amount = parse(read('amount')),
              paid = parse(read('paid') || '0'),
              // při svépomoci pole chybí a dříve zadaný základ zůstane
              net = company ? (read('net') ? parse(read('net')) : null) : (current?.net ?? null);
            if (
              !supplier ||
              !number ||
              !date ||
              !Number.isFinite(amount) ||
              amount <= 0 ||
              !Number.isFinite(paid) ||
              paid > amount ||
              (net !== null && !(net > 0 && net <= amount))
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
            const split = breakdown(parts, amount);
            if (split.invalid) {
              setError('allocationError');
              return;
            }
            if (attachment && pending.current) addAsset(attachment.assetId, pending.current);
            dispatch(
              saveInvoice({
                ...(parts.length ? { allocations: split.allocations } : {}),
                ...(current ? { id: current.id } : {}),
                ...(attachment ? { attachment } : {}),
                supplier,
                number,
                date,
                amount,
                paid,
                ...(net === null ? {} : { net }),
              }),
            );
            open(null);
          }}
        >
          <div className="invoice-file">
            <label>
              {t('invoice.pdf')}
              <input
                type="file"
                accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png"
                disabled={reading}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  if (!file) return;
                  e.currentTarget.value = '';
                  setError('');
                  if (file.size > 10 * 1024 * 1024) {
                    setError('large');
                    return;
                  }
                  if (
                    !/^[^/\\\p{Cc}]+\.(pdf|jpe?g|png)$/iu.test(file.name) ||
                    file.name.length > 255
                  ) {
                    setError('badPdf');
                    return;
                  }
                  setReading(true);
                  try {
                    const photo = !/\.pdf$/i.test(file.name);
                    const bytes = photo
                      ? await (await import('../import/photo')).photoPdf(file)
                      : new Uint8Array(await file.arrayBuffer());
                    if (bytes.length > 10 * 1024 * 1024) {
                      setError('large');
                      return;
                    }
                    const decoder = new TextDecoder();
                    if (
                      !decoder.decode(bytes.subarray(0, 5)).startsWith('%PDF-') ||
                      !decoder.decode(bytes.slice(-2048)).includes('%%EOF')
                    ) {
                      setError('badPdf');
                      return;
                    }
                    clearHints();
                    onDirty(true);
                    pending.current = bytes;
                    setAttachment({
                      name: photo ? file.name.replace(/\.[^.]+$/, '.pdf') : file.name,
                      assetId: 'invoices/' + crypto.randomUUID() + '.pdf',
                    });
                    await suggest(bytes);
                  } catch {
                    setError('badPdf');
                  } finally {
                    setReading(false);
                  }
                }}
              />
            </label>
            {attachment && (
              <p>
                {attachment.name}{' '}
                <button
                  type="button"
                  disabled={reading}
                  onClick={() => {
                    pending.current = null;
                    onDirty(true);
                    clearHints();
                    setAttachment(undefined);
                    setError('');
                  }}
                >
                  {t('invoice.detach')}
                </button>
              </p>
            )}
            {attachment && !reading && !hints && assets[attachment.assetId] && (
              <button type="button" onClick={() => void suggest(assets[attachment.assetId]!)}>
                {t('invoice.read')}
              </button>
            )}
            {source && !reading && (
              <button
                type="button"
                className="add-invoice"
                onClick={() => {
                  const values: InvoiceHints = {};
                  for (const k of ['supplier', 'number', 'date', 'amount'] as const) {
                    const field = form.current?.elements.namedItem(k);
                    if (field instanceof HTMLInputElement) values[k] = field.value;
                  }
                  showPicker(values);
                }}
              >
                {t('invoice.pick')}
              </button>
            )}
            {source && picker && (
              <InvoicePicker
                initial={picker}
                bytes={source}
                close={(changes) => {
                  for (const [name, value] of Object.entries(changes ?? {})) {
                    const field = form.current?.elements.namedItem(name);
                    if (field instanceof HTMLInputElement) {
                      field.value = value;
                      touched.current.add(name);
                      syncFields();
                    }
                  }
                  showPicker(undefined);
                }}
              />
            )}
            {reading && <p role="status">{t('invoice.reading')}</p>}
            {hints && !reading && (
              <div className="invoice-hints" role="status">
                {Object.keys(hints).length ? (
                  <>
                    <strong>{t('invoice.checkPdf')}</strong>
                    <div>
                      {Object.entries(hints).map(([name, value]) => (
                        <button
                          type="button"
                          key={name}
                          onClick={() => {
                            const field = form.current?.elements.namedItem(name);
                            if (field instanceof HTMLInputElement) {
                              field.value = value;
                              touched.current.add(name);
                              syncFields();
                              field.focus();
                            }
                          }}
                        >
                          {t('invoice.' + name)} ·{' '}
                          {name === 'date' ? value.split('-').reverse().join('.') : value}
                          {name === 'amount' ? ' Kč' : ''}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  t('invoice.manual')
                )}
              </div>
            )}
            <small>{t('invoice.privacy')}</small>
          </div>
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
                onKeyDown={(e) => {
                  if (keyPadInput(e) !== undefined) {
                    touched.current.add(key);
                    syncFields();
                  }
                }}
                onFocus={(e) => e.currentTarget.select()}
                defaultValue={
                  current ? String(current[key] / 100).replace('.', ',') : key === 'paid' ? '0' : ''
                }
              />
            </label>
          ))}
          {company && (
            <label>
              {t('invoice.net')}
              <input
                name="net"
                inputMode="decimal"
                defaultValue={current?.net === undefined ? '' : decimal(current.net)}
              />
            </label>
          )}
          <Allocate
            rooms={rooms}
            rows={rows}
            invoices={invoices.filter((i) => i.id !== current?.id)}
            parts={parts}
            setParts={(v) => {
              onDirty(true);
              setParts(v);
              setError('');
            }}
            amount={total}
            supplier={vendor}
            text={textSource}
          />
          {error && <strong role="alert">{t('invoice.' + error)}</strong>}
          <div>
            <button className="add-invoice" type="submit" disabled={reading}>
              {t('invoice.save')}
            </button>{' '}
            <button type="button" disabled={reading} onClick={() => open(null)}>
              {t('invoice.cancel')}
            </button>
          </div>
        </form>
      )}
      {!editing && <Comparison project={project} rows={rows} invoices={invoices} />}
      {!invoices.length ? (
        <p>{t('invoice.empty')}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <FilterBar
            label={t('invoice.search')}
            hint={t('invoice.searchHint')}
            testId="invoice-search"
            query={query}
            onQuery={search}
            shown={shown.length}
            total={invoices.length}
          />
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
            <tbody ref={body}>
              {shown.map((i) => (
                <tr key={i.id} data-shown={i.id === focus ? '' : undefined}>
                  <td>{i.date.split('-').reverse().join('.')}</td>
                  <td>
                    {i.supplier}
                    {i.allocations?.map((a) => (
                      <div key={a.key + (a.roomId ?? '')}>
                        <small>
                          <button
                            type="button"
                            className="linklike"
                            data-testid="invoice-item"
                            disabled={!!editing || !known.has(a.key)}
                            title={known.has(a.key) ? undefined : t('procurement.removed')}
                            onClick={() => onItem(a.key)}
                          >
                            {a.name}
                          </button>{' '}
                          · {money(a.cents)}
                          {a.roomId &&
                            ' · ' +
                              (a.roomId === 'none'
                                ? t('budget.none')
                                : (rooms.get(a.roomId) ?? t('invoice.removedRoom')))}
                        </small>
                      </div>
                    ))}
                  </td>
                  <td>
                    <span>{i.number}</span>
                    {invoiceEntries(project, i.id).map((e) => (
                      <div key={e.id}>
                        <button
                          type="button"
                          className="linklike"
                          data-testid="invoice-entry"
                          disabled={!!editing}
                          onClick={() => openArea({ kind: 'site', entryId: e.id })}
                        >
                          {t('budget.entry', { date: shortDay(e.date) })}
                        </button>
                      </div>
                    ))}
                    {i.attachment && (
                      <div>
                        {assets[i.attachment.assetId] ? (
                          <button
                            type="button"
                            title={i.attachment.name}
                            onClick={() => {
                              const file = i.attachment;
                              if (file && assets[file.assetId])
                                downloadBytes(assets[file.assetId]!, file.name, 'application/pdf');
                            }}
                          >
                            {t('invoice.download')}
                          </button>
                        ) : (
                          <small role="alert">{t('invoice.missing')}</small>
                        )}
                      </div>
                    )}
                  </td>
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
                    <Action
                      kind="danger"
                      disabled={!!editing}
                      onClick={() => {
                        if (window.confirm(t('invoice.confirm', { number: i.number })))
                          dispatch(deleteInvoice({ id: i.id }));
                      }}
                    >
                      {t('invoice.delete')}
                    </Action>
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
