import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROCUREMENT_STEPS as STEPS,
  costStatuses,
  isCompany,
  setGroupWaste,
  setProcurement,
  updateCostItem,
  updateCostSettings,
  type CostSettings,
} from '@ed/core';
import { actualCosts, projectCost, type BomLine, type CostPart } from '@ed/electrical';
import { bomRow, statusName } from '../bomView';
import { useProjectStore } from '../store';
import { money } from './InvoiceBudget';
import { StatusEditor, StatusSelect } from './StatusViews';

const text = (value: number | null | undefined) =>
  value == null ? '' : String(value).replace('.', ',');
export const amount = (value: number) =>
  value.toLocaleString('cs-CZ', { maximumFractionDigits: 3 });
const cash = (cents: number | null) => (cents === null ? '—' : money(cents));

/** Desetinné číslo uložené při opuštění pole. Prázdné = nezadáno. */
export function Decimal({
  label,
  value,
  max = 1e6,
  placeholder = '—',
  required,
  disabled,
  commit,
}: {
  label: string;
  value: number | null | undefined;
  max?: number;
  placeholder?: string;
  /** Prázdné pole se uloží jako nula. */
  required?: boolean;
  disabled?: boolean;
  commit: (value: number | null) => void;
}) {
  const { t } = useTranslation();
  const initial = text(value);
  const [draft, setDraft] = useState(initial);
  const [shown, setShown] = useState(initial);
  // hodnotu mohl změnit krok Zpět nebo MCP
  if (shown !== initial) {
    setShown(initial);
    setDraft(initial);
  }
  const parsed = Number(draft.replace(',', '.'));
  const valid = draft === '' || (/^\d+([,.]\d{1,3})?$/.test(draft) && parsed <= max);
  return (
    <>
      <input
        aria-label={label}
        aria-invalid={!valid}
        inputMode="decimal"
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value.trim())}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          if (!valid || draft === initial) return;
          commit(draft === '' ? (required ? 0 : null) : parsed);
        }}
      />
      {!valid && <div role="alert">{t('cost.bad', { max: max.toLocaleString('cs-CZ') })}</div>}
    </>
  );
}

const RATES = [
  ['materialMarkupPct', 1000],
  ['workMarkupPct', 1000],
  ['materialVatPct', 100],
  ['workVatPct', 100],
  ['reservePct', 100],
] as const satisfies readonly (readonly [keyof CostSettings, number])[];

const SUMMARY = [
  'costCents',
  'saleCents',
  'marginCents',
  'marginPct',
  'reserveCents',
  'netCents',
  'vatCents',
  'grossCents',
] as const satisfies readonly (keyof CostPart)[];

const SELF_SUMMARY = ['costCents', 'reserveCents', 'netCents'] as const;

/** Firma: náklad, přirážka, marže, rezerva a DPH. Svépomoc: náklad s DPH a rezerva. */
export function Costing({ lines }: { lines: readonly BomLine[] }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const cost = projectCost(project, lines);
  const settings = project.costSettings;
  const company = isCompany(project);
  const summaryLabel = (key: (typeof SUMMARY)[number]) =>
    t('cost.' + key + (!company && key !== 'reserveCents' ? 'Self' : ''));
  const groups = [
    ...new Set(lines.flatMap((l) => (l.spec.group === 'work' ? [] : [l.key.split(':', 1)[0]!]))),
  ];
  const show = (part: CostPart, key: (typeof SUMMARY)[number]) =>
    key === 'marginPct'
      ? part.marginPct === null
        ? '—'
        : part.marginPct.toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' %'
      : cash(part[key]);
  return (
    <section className="costing">
      <p>{t(company ? 'cost.note' : 'cost.noteSelf')}</p>
      <div className="cost-fields">
        {RATES.filter(([key]) => company || key === 'reservePct').map(([key, max]) => (
          <label key={key}>
            {t('cost.' + key)}
            <Decimal
              label={t('cost.' + key)}
              value={settings?.[key]}
              max={max}
              commit={(v) => dispatch(updateCostSettings({ [key]: v }))}
            />
          </label>
        ))}
      </div>
      <details>
        <summary>{t('cost.waste')}</summary>
        <p>{t('cost.wasteNote')}</p>
        <div className="cost-fields">
          {groups.map((group) => {
            const label = t('cost.wasteGroup', { name: t('cost.group.' + group) });
            return (
              <label key={group}>
                {t('cost.group.' + group)} (%)
                <Decimal
                  label={label}
                  value={settings?.wastePct?.[group]}
                  max={100}
                  commit={(pct) => dispatch(setGroupWaste({ group, pct }))}
                />
              </label>
            );
          })}
        </div>
      </details>
      <div style={{ overflowX: 'auto' }}>
        <table data-testid="cost-summary">
          <thead>
            <tr>
              <th />
              <th>{t('budget.materials')}</th>
              <th>{t('budget.labor')}</th>
              <th>{t('budget.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {(company ? SUMMARY : SELF_SUMMARY).map((key) => (
              <tr key={key}>
                <td>{summaryLabel(key)}</td>
                <td>{show(cost.material, key)}</td>
                <td>{show(cost.work, key)}</td>
                <td>{show(cost.total, key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(cost.unpriced.length > 0 || cost.unsold.length > 0 || cost.incomplete.length > 0) && (
        <p className="hint warn" data-testid="cost-missing">
          {t(company ? 'cost.missing' : 'cost.missingSelf', {
            unpriced: cost.unpriced.length,
            unsold: cost.unsold.length,
            incomplete: cost.incomplete.length,
          })}
        </p>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t('budget.item')}</th>
              <th>{t('budget.amount')}</th>
              <th>{t('cost.wastePct')}</th>
              <th>{t('cost.packQty')}</th>
              <th>{t('cost.buyQty')}</th>
              <th>{summaryLabel('costCents')}</th>
              {company && (
                <>
                  <th>{t('cost.salePrice')}</th>
                  <th>{t('cost.saleCents')}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {cost.rows.map((r, i) => {
              const row = bomRow(project, lines[i]!, t);
              const item = project.costItems?.[r.key];
              const markup = r.work ? settings?.workMarkupPct : settings?.materialMarkupPct;
              const save = (changes: object) =>
                dispatch(updateCostItem({ key: r.key, ...changes }));
              return (
                <tr key={r.key} className={r.price === null ? 'unpriced' : undefined}>
                  <td>
                    {row.name}
                    {r.price === null && <div>{t('cost.unpriced')}</div>}
                  </td>
                  <td>
                    {amount(r.qty)} {row.unit}
                  </td>
                  <td>
                    {!r.work && (
                      <Decimal
                        label={t('cost.wastePct') + ' · ' + row.name}
                        value={item?.wastePct}
                        max={100}
                        placeholder={text(r.wastePct) || '—'}
                        commit={(wastePct) => save({ wastePct })}
                      />
                    )}
                  </td>
                  <td>
                    {!r.work && (
                      <Decimal
                        label={t('cost.packQty') + ' · ' + row.name}
                        value={item?.packQty}
                        placeholder={text(r.packQty) || '—'}
                        commit={(packQty) => save({ packQty: packQty || null })}
                      />
                    )}
                  </td>
                  <td>
                    {amount(r.buyQty)} {row.unit}
                  </td>
                  <td>{cash(r.costCents)}</td>
                  {company && (
                    <>
                      <td>
                        <Decimal
                          label={t('cost.salePrice') + ' · ' + row.name}
                          value={item?.salePriceCzk}
                          placeholder={text(r.sale) || '—'}
                          commit={(salePriceCzk) => save({ salePriceCzk })}
                        />
                        <small>
                          {r.ownSale
                            ? t('cost.ownSale')
                            : r.sale !== null && t('cost.byMarkup', { pct: text(markup) })}
                        </small>
                      </td>
                      <td>{cash(r.saleCents)}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Objednáno, dodáno, namontováno a faktury proti plánu ve zvoleném rozsahu.
 * Částky z faktur jsou pro MCP soukromé (`data-mcp-private`), stejně jako v procurement_report.
 */
export function Procurement({
  lines,
  roomId,
}: {
  lines: readonly BomLine[];
  /** Místnost, `none` = společné položky, null = celá stavba. */
  roomId: string | null;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const actual = actualCosts(project, lines, roomId, project.invoices ?? []);
  const billed = actual.billedCents + actual.sharedCents;
  const left = actual.planCents - billed;
  const suffix = isCompany(project) ? '' : 'Self';
  const [filter, setFilter] = useState('');
  const statuses = costStatuses(project);
  const matches = (id: string) =>
    actual.rows.filter((r) => (id === 'none' ? !r.statusId && !r.mixedStatus : r.statusId === id));
  // smazaný štítek filtr zruší
  const active = filter === 'none' || statuses.some((s) => s.id === filter) ? filter : '';
  const visible = active ? matches(active) : actual.rows;
  return (
    <section className="costing">
      <p>{t(roomId === null ? 'procurement.pickRoom' : 'procurement.note')}</p>
      <div className="invoice-summary" data-testid="procurement-summary">
        {(
          [
            ['plan' + suffix, actual.planCents],
            ['billed' + suffix, billed],
            [left < 0 ? 'over' : 'remaining', Math.abs(left)],
            ...(roomId === null ? [['unassigned', actual.unassignedCents] as const] : []),
          ] as const
        ).map(([key, cents]) => (
          <div
            key={key}
            className={key === 'over' ? 'over' : ''}
            data-mcp-private={key === 'plan' + suffix ? undefined : ''}
          >
            {t('procurement.' + key)}
            <strong>{money(cents)}</strong>
          </div>
        ))}
      </div>
      {actual.unpriced > 0 && (
        <p className="hint warn">{t('procurement.unpriced', { n: actual.unpriced })}</p>
      )}
      <StatusEditor />
      <label>
        {t('status.filter')}{' '}
        <select value={active} onChange={(e) => setFilter(e.target.value)}>
          <option value="">{t('status.all', { n: actual.rows.length })}</option>
          {statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {statusName(s, t)} ({matches(s.id).length})
            </option>
          ))}
          <option value="none">
            {t('status.none')} ({matches('none').length})
          </option>
        </select>
      </label>
      {!actual.rows.length ? (
        <p>{t('budget.empty')}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>{t('budget.item')}</th>
                <th>{t('status.title')}</th>
                <th>{t('procurement.planQty')}</th>
                {STEPS.map((k) => (
                  <th key={k}>{t('procurement.' + k)}</th>
                ))}
                <th>{t('procurement.plan' + suffix)}</th>
                <th data-mcp-private="">{t('procurement.billed' + suffix)}</th>
                <th data-mcp-private="">{t('procurement.left')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const row = r.line && bomRow(project, r.line, t);
                const name = row?.name ?? r.name ?? r.key;
                return (
                  <tr
                    key={r.key}
                    // smazaná položka bez plnění je v tabulce jen kvůli faktuře
                    data-mcp-private={r.line || STEPS.some((k) => r[k]) ? undefined : ''}
                  >
                    <td>
                      {name}
                      {!row && <div>{t('procurement.removed')}</div>}
                      {r.delivered > r.ordered && <div>{t('procurement.overDelivered')}</div>}
                      {r.installed > r.delivered && <div>{t('procurement.overInstalled')}</div>}
                    </td>
                    <td>
                      <StatusSelect row={r} name={name} />
                    </td>
                    <td>
                      {amount(r.planQty)} {row?.unit}
                    </td>
                    {STEPS.map((k) => (
                      <td key={k}>
                        {roomId === null ? (
                          amount(r[k])
                        ) : (
                          <Decimal
                            label={t('procurement.' + k) + ' · ' + name}
                            value={r[k]}
                            max={1e7}
                            required
                            commit={(v) =>
                              dispatch(setProcurement({ key: r.key, roomId, [k]: v ?? 0 }))
                            }
                          />
                        )}
                      </td>
                    ))}
                    <td>{cash(r.planCents)}</td>
                    <td data-mcp-private="">
                      {money(r.billedCents + r.sharedCents)}
                      {r.sharedCents !== 0 && (
                        <small>{t('procurement.shared', { amount: money(r.sharedCents) })}</small>
                      )}
                    </td>
                    <td data-mcp-private="">
                      {r.leftCents !== null && r.leftCents < 0 ? (
                        <strong className="warn">
                          {t('procurement.exceeded', { amount: money(-r.leftCents) })}
                        </strong>
                      ) : (
                        cash(r.leftCents)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
