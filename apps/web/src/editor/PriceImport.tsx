import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isCompany, setPrices } from '@ed/core';
import {
  PRICE_COLUMNS,
  checkPriceUnit,
  convertVat,
  matchPrices,
  priceTarget,
  readPriceRows,
  searchPrices,
  type BomLine,
  type PriceMatch,
  type PriceRow,
} from '@ed/electrical';
import { bomName, bomRow } from '../bomView';
import { formatCzk } from '../budgetView';
import { columnChoices, readPriceSheets, type PriceFileError, type PriceSheet } from '../priceFile';
import { useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { matches } from '../ui/filter';
import { NumberInput } from '../ui/number-field';
import { today } from './DiaryForm';
import './price-import.css';

const SHOW = ['found', 'missing', 'all'] as const;
type Vat = 'incl' | 'excl';

/** Načtení cen ze souboru: sloupce, nalezené položky a výběr, co se uloží. */
export function PriceImport({
  lines,
  onDirty,
  onDone,
}: {
  lines: readonly BomLine[];
  onDirty: (dirty: boolean) => void;
  /** Počet uložených cen; 0 = návrat bez uložení. */
  onDone: (saved: number) => void;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const base: Vat = isCompany(project) ? 'excl' : 'incl';
  const [sheets, setSheets] = useState<PriceSheet[]>([]);
  const [sheetAt, setSheetAt] = useState(0);
  const [error, setError] = useState<PriceFileError | null>(null);
  const [reading, setReading] = useState(false);
  const [vat, setVat] = useState<Vat>(base);
  const [vatPct, setVatPct] = useState<number | null>(project.costSettings?.materialVatPct ?? null);
  const [source, setSource] = useState('');
  const [date, setDate] = useState(today);
  /** Ruční přiřazení a zaškrtnutí; ostatní platí podle shody. */
  const [picks, setPicks] = useState<Record<string, number | null>>({});
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [show, setShow] = useState<(typeof SHOW)[number]>('found');
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<string | null>(null);

  const sheet = sheets[sheetAt];
  const items = useMemo(
    () =>
      lines.map((l) => ({
        row: bomRow(project, l, t),
        target: priceTarget(l, bomName(l, t)),
      })),
    [lines, project, t],
  );
  const list = useMemo(
    () => (sheet ? readPriceRows(sheet.rows, sheet.header, sheet.columns) : null),
    [sheet],
  );
  const found = useMemo(
    () =>
      matchPrices(
        items.map((i) => i.target),
        list?.rows ?? [],
      ),
    [items, list],
  );
  const reset = () => {
    setPicks({});
    setChecks({});
    setPicking(null);
  };
  const open = (all: PriceSheet[], at: number) => {
    setSheets(all);
    setSheetAt(at);
    setVat(all[at]?.vat ?? base);
    reset();
  };
  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const read = readPriceSheets(new Uint8Array(await file.arrayBuffer()));
      if (typeof read === 'string') {
        setSheets([]);
        setError(read);
        return;
      }
      open(
        read,
        Math.max(
          0,
          read.findIndex((s) => s.header >= 0),
        ),
      );
      setSource(file.name.replace(/\.\w+$/, '').slice(0, 150));
      onDirty(true);
    } catch {
      setSheets([]);
      setError('not-xlsx');
    } finally {
      setReading(false);
    }
  }

  const needsRate = vat !== base;
  const rows = items.map(({ row, target }, i) => {
    const picked = picks[row.key];
    const match: PriceMatch | { row: number | null; by: 'manual' } =
      picked === undefined ? found[i]! : { row: picked, by: 'manual' };
    const price = match.row === null ? undefined : list?.rows[match.row];
    const unit = price && checkPriceUnit(price, target.unit);
    const value =
      price && (!needsRate || vatPct !== null)
        ? convertVat(price.price, vat, base, vatPct ?? 0)
        : null;
    const sure =
      !!price &&
      unit !== 'other' &&
      match.by !== 'similar' &&
      (match.by === 'manual' || match.by === 'key' || !row.own) &&
      value !== row.price;
    return {
      ...row,
      by: match.by,
      found: price,
      unitCheck: unit,
      value,
      checked: !!price && (checks[row.key] ?? sure),
      hint: target.names.at(-1)!.split(' ')[0]!,
    };
  });
  const chosen = rows.filter((r) => r.checked && r.value !== null);
  const total = { found: rows.filter((r) => r.found).length, all: rows.length };
  const shown = rows.filter(
    (r) =>
      r.key === picking ||
      ((show === 'all' || (show === 'found') === !!r.found) && matches(query, r.name)),
  );
  const columns = sheet ? columnChoices(sheet) : [];
  const ready =
    !!sheet &&
    sheet.columns.price !== null &&
    (sheet.columns.name !== null || sheet.columns.code !== null || sheet.columns.key !== null);
  const save = () => {
    dispatch(
      setPrices({ date, source, rows: chosen.map((r) => ({ key: r.key, price: r.value })) }),
    );
    onDirty(false);
    onDone(chosen.length);
  };
  return (
    <section className="price-import" data-testid="price-import">
      <h3>{t('priceImport.title')}</h3>
      <p>{t('priceImport.note')}</p>
      <div className="price-import-form">
        <label>
          {t('priceImport.file')}
          <input
            type="file"
            accept=".xlsx,.csv,.txt,.xls"
            disabled={reading}
            data-testid="price-file"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {sheets.length > 1 && (
          <label>
            {t('priceImport.sheetPick')}
            <select value={sheetAt} onChange={(e) => open(sheets, Number(e.target.value))}>
              {sheets.map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert">{t('priceImport.error.' + error)}</p>}
      {sheet && list && (
        <>
          <fieldset className="price-import-form">
            <legend>{t('priceImport.columns')}</legend>
            {PRICE_COLUMNS.map((c) => (
              <label key={c}>
                {t('priceImport.column.' + c)}
                <select
                  data-testid={'price-column-' + c}
                  value={sheet.columns[c] ?? ''}
                  onChange={(e) => {
                    const at = e.target.value === '' ? null : Number(e.target.value);
                    setSheets(
                      sheets.map((s) =>
                        s === sheet ? { ...s, columns: { ...s.columns, [c]: at } } : s,
                      ),
                    );
                    reset();
                  }}
                >
                  <option value="">{t('priceImport.noColumn')}</option>
                  {columns.map((name, i) => (
                    <option key={i} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
          <div className="price-import-form">
            <label>
              {t('priceImport.vat')}
              <select
                data-testid="price-vat"
                value={vat}
                onChange={(e) => setVat(e.target.value as Vat)}
              >
                <option value="incl">{t('priceImport.incl')}</option>
                <option value="excl">{t('priceImport.excl')}</option>
              </select>
            </label>
            {needsRate && (
              <NumberInput
                label={t('priceImport.vatPct')}
                min={0}
                max={100}
                value={vatPct}
                onCommit={setVatPct}
              />
            )}
            <label>
              {t('priceImport.source')}
              <input value={source} maxLength={150} onChange={(e) => setSource(e.target.value)} />
            </label>
            <label>
              {t('priceImport.date')}
              <input
                type="date"
                value={date}
                max={today()}
                onChange={(e) => setDate(e.target.value || today())}
              />
            </label>
          </div>
          {needsRate && (
            <p className={vatPct === null ? 'hint warn' : 'hint'}>
              {t(`priceImport.convert.${base}`)}
            </p>
          )}
          {!ready ? (
            <p role="alert">{t('priceImport.needColumns')}</p>
          ) : (
            <>
              <p role="status" data-testid="price-found">
                {t('priceImport.found', { n: total.found, total: total.all })}{' '}
                {t('priceImport.read', { n: list.rows.length })}{' '}
                {list.skipped > 0 && t('priceImport.skipped', { n: list.skipped })}
              </p>
              <div className="price-import-filter">
                <Switcher
                  label={t('priceImport.show')}
                  testId="price-show-"
                  value={show}
                  options={SHOW.map((x) => [x, t('priceImport.shown.' + x)] as const)}
                  onChange={setShow}
                />
                <label>
                  {t('budget.search')}
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
              </div>
              {shown.length === 0 ? (
                <p>{t('priceImport.none')}</p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('priceImport.use')}</th>
                        <th>{t('budget.item')}</th>
                        <th>{t('priceImport.inFile')}</th>
                        <th>{t('priceImport.newPrice')}</th>
                        <th>{t('priceImport.current')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.key} data-item={r.key}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={t('priceImport.useItem', { name: r.name })}
                              disabled={!r.found}
                              checked={r.checked}
                              onChange={(e) => setChecks({ ...checks, [r.key]: e.target.checked })}
                            />
                          </td>
                          <td>
                            {r.name}
                            <small>
                              {r.qty.toLocaleString('cs-CZ')} {r.unit}
                            </small>
                          </td>
                          <td>
                            {r.found && (
                              <>
                                {[r.found.name, r.found.code].filter(Boolean).join(' · ') ||
                                  t('priceImport.line', { n: r.found.line })}
                                <small>{t('priceImport.by.' + r.by)}</small>
                                {r.unitCheck === 'other' && (
                                  <small className="warn">
                                    {t('priceImport.otherUnit', {
                                      file: r.found.unit,
                                      item: r.unit,
                                    })}
                                  </small>
                                )}
                                {r.unitCheck === 'missing' && (
                                  <small>{t('priceImport.noUnit', { item: r.unit })}</small>
                                )}
                              </>
                            )}
                            {picking === r.key ? (
                              <Picker
                                name={r.name}
                                start={r.hint}
                                rows={list.rows}
                                current={!!r.found}
                                onPick={(at) => {
                                  setPicks({ ...picks, [r.key]: at });
                                  // jinou jednotku potvrzuje uživatel zaškrtnutím
                                  const rest = { ...checks };
                                  delete rest[r.key];
                                  setChecks(rest);
                                  setPicking(null);
                                }}
                                onClose={() => setPicking(null)}
                              />
                            ) : (
                              <button className="linklike" onClick={() => setPicking(r.key)}>
                                {t(r.found ? 'priceImport.change' : 'priceImport.pick')}
                              </button>
                            )}
                          </td>
                          <td>{r.value === null ? '—' : formatCzk(r.value * 100)}</td>
                          <td>
                            {r.price === null ? '—' : formatCzk(r.price * 100)}
                            {r.source && <small>{t('budget.' + r.source)}</small>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
      <div className="price-import-end">
        {sheet && (
          <Action
            kind="primary"
            data-testid="price-save"
            {...(!chosen.length && {
              reason: t(
                needsRate && vatPct === null
                  ? `priceImport.convert.${base}`
                  : 'priceImport.nothing',
              ),
            })}
            onClick={save}
          >
            {t('priceImport.save', { n: chosen.length })}
          </Action>
        )}
        <Action
          onClick={() => {
            onDirty(false);
            onDone(0);
          }}
        >
          {t('inspection.back')}
        </Action>
      </div>
    </section>
  );
}

/** Ruční výběr řádku ceníku, když se položka sama nenašla. */
function Picker({
  name,
  start,
  rows,
  current,
  onPick,
  onClose,
}: {
  name: string;
  start: string;
  rows: readonly PriceRow[];
  current: boolean;
  onPick: (at: number | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(start);
  const hits = useMemo(() => searchPrices(rows, query), [rows, query]);
  return (
    <div className="price-picker">
      <input
        type="search"
        autoFocus
        aria-label={t('priceImport.searchFor', { name })}
        placeholder={t('priceImport.search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {hits.map((at) => {
        const r = rows[at]!;
        return (
          <button key={at} onClick={() => onPick(at)}>
            {[r.name, r.code].filter(Boolean).join(' · ')}
            <small>
              {formatCzk(r.price * 100)}
              {r.unit && ' / ' + r.unit}
            </small>
          </button>
        );
      })}
      {!hits.length && <small>{t('priceImport.noHit')}</small>}
      {current && (
        <button className="linklike" onClick={() => onPick(null)}>
          {t('priceImport.drop')}
        </button>
      )}
      <button className="linklike" onClick={onClose}>
        {t('priceImport.close')}
      </button>
    </div>
  );
}
