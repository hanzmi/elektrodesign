import {
  type Id,
  SITE_COST_KINDS,
  type SiteCostInput,
  removeSiteCost,
  saveSiteCost,
  setOwnRate,
} from '@ed/core';
import { costToFinish, materialBalance, siteSpending } from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomFor } from '../bomView';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { today } from './DiaryForm';
import { attempt } from './attempt';
import { money } from './InvoiceBudget';
import { Choice, Num, Text } from './diaryRows';
import { useCableTable } from './routing';
import { Action } from '../ui/controls';
import { openArea } from '../navigate';
import './diary.css';

const qty = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 3 });

/** Skutečné výdaje proti plánu; doklad se počítá jednou, i když je ve více zápisech. */
function Spending() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const { catalog } = useCatalog();
  const table = useCableTable();
  const { lines } = bomFor(project, catalog, table);
  const spent = useMemo(() => siteSpending(project), [project]);
  const plan = useMemo(() => costToFinish(project, lines), [project, lines]);
  const rows: [string, string][] = [
    [t('siteCost.invoices'), money(spent.invoiceCents)],
    [t('siteCost.cash'), money(spent.cashCents)],
    [t('siteCost.total'), money(spent.totalCents)],
    [t('siteCost.paid'), money(spent.paidCents)],
    [t('siteCost.left'), money(plan.leftCents)],
    [t('siteCost.forecast'), money(plan.forecastCents)],
  ];
  return (
    <>
      <table className="diary-table" data-testid="site-spending">
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th>{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>{t('siteCost.basis')}</small>
      {plan.unpriced.length > 0 && (
        <p className="diary-missing">{t('siteCost.unpriced', { n: plan.unpriced.length })}</p>
      )}
      {plan.overrun.length > 0 && (
        <p className="diary-missing">{t('siteCost.overrun', { n: plan.overrun.length })}</p>
      )}
      {plan.unassignedCents > 0 && plan.leftCents > 0 && (
        <p className="diary-missing">
          {t('siteCost.unassigned', { sum: money(plan.unassignedCents) })}
        </p>
      )}
    </>
  );
}

/** Zkratka v Realizaci: stav nákladů a materiálu bez úprav. Upravují se v Rozpočtu. */
export function SiteCostsSummary() {
  const { t } = useTranslation();
  return (
    <>
      <div className="diary-quick">
        <button
          data-testid="open-costs"
          onClick={() => openArea({ kind: 'budget', tab: 'actual', scope: 'all' })}
        >
          {t('siteCost.edit')}
        </button>
      </div>
      <Spending />
      <MaterialBalance />
    </>
  );
}

/** Skutečné výdaje, vlastní práce, odhad dokončení a zůstatek materiálu. */
export function SiteCosts({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const spent = useMemo(() => siteSpending(project), [project]);
  const [editing, setEditing] = useState<SiteCostInput | null>(null);
  const [error, setError] = useState('');
  const rate = project.siteCosts?.ownRateCents ?? null;
  /** Rozepsaný výdaj; otevření ani uložení změnou není. */
  const edit = (
    next: SiteCostInput | null | ((old: SiteCostInput | null) => SiteCostInput | null),
    changed = false,
  ) => {
    setEditing(next);
    onDirty(changed);
  };
  return (
    <section className="site-costs" data-mcp-private="">
      <Spending />
      <h3>{t('siteCost.own')}</h3>
      <div className="diary-line">
        <Num
          label={t('siteCost.rate')}
          value={rate === null ? null : rate / 100}
          onChange={(v) => {
            const cents = v === null ? null : Math.round(v * 100);
            if (cents !== rate) setError(attempt(setOwnRate({ cents: cents || null })) ?? '');
          }}
        />
        <span data-testid="own-work">
          {qty(spent.ownHours)} h{spent.ownWorkCents !== null && ` · ${money(spent.ownWorkCents)}`}
        </span>
      </div>
      <small>{t('siteCost.ownNote')}</small>
      <h3>{t('siteCost.items')}</h3>
      {spent.kinds.length > 0 && (
        <p>
          {spent.kinds.map((k) => `${t(`siteCost.kind.${k.kind}`)} ${money(k.cents)}`).join(' · ')}
        </p>
      )}
      {(project.siteCosts?.items ?? []).map((c) => {
        const bill = project.invoices?.find((i) => i.id === c.invoiceId);
        return (
          <div key={c.id} className="diary-bar diary-cost">
            <span>
              {new Date(c.date + 'T12:00').toLocaleDateString('cs-CZ')} · {c.name} ·{' '}
              {t(`siteCost.kind.${c.kind}`)} · {money(c.cents)}
              {bill && ` · ${t('siteCost.fromBill', { n: bill.number })}`}
            </span>
            <span>
              <button onClick={() => edit(c)}>{t('inspection.edit')}</button>{' '}
              <Action kind="danger" onClick={() => attempt(removeSiteCost({ id: c.id }))}>
                {t('action.delete')}
              </Action>
            </span>
          </div>
        );
      })}
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const problem = attempt(saveSiteCost(editing));
            setError(problem ?? '');
            if (!problem) edit(null);
          }}
        >
          <div className="diary-line">
            <Text
              label={t('diary.date')}
              type="date"
              required
              value={editing.date}
              onChange={(date) => edit({ ...editing, date }, true)}
            />
            <Choice
              label={t('siteCost.kindLabel')}
              value={editing.kind}
              options={SITE_COST_KINDS.map((k) => [k, t(`siteCost.kind.${k}`)])}
              onChange={(kind) => edit({ ...editing, kind }, true)}
            />
            <Text
              label={t('siteCost.name')}
              required
              value={editing.name}
              onChange={(name) => edit({ ...editing, name }, true)}
            />
            <Num
              label={t('siteCost.amount')}
              value={editing.cents ? editing.cents / 100 : null}
              onChange={(v) =>
                edit((old) => old && { ...old, cents: Math.round((v ?? 0) * 100) }, true)
              }
            />
            <Choice<string>
              label={t('siteCost.bill')}
              value={editing.invoiceId ?? ''}
              options={[
                ['', t('siteCost.noBill')],
                ...(project.invoices ?? []).map(
                  (i) => [i.id, `${i.supplier} · ${i.number}`] as const,
                ),
              ]}
              onChange={(v) => edit({ ...editing, invoiceId: (v || null) as Id | null }, true)}
            />
          </div>
          <div className="diary-quick">
            <button type="submit" className="primary">
              {t('siteCost.save')}
            </button>
            <button type="button" onClick={() => edit(null)}>
              {t('inspection.back')}
            </button>
          </div>
        </form>
      ) : (
        <button
          onClick={() =>
            edit({ date: today(), kind: 'labour', name: '', cents: 0, invoiceId: null })
          }
        >
          {t('siteCost.add')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <MaterialBalance />
    </section>
  );
}

/** Dodáno, spotřebováno a zbývá. */
function MaterialBalance() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const material = useMemo(() => materialBalance(project), [project]);
  return (
    <>
      <h3>{t('siteCost.material')}</h3>
      {material.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="diary-table" data-testid="material-balance">
            <thead>
              <tr>
                <th>{t('diary.goodsName')}</th>
                <th>{t('diary.goodsKind.delivered')}</th>
                <th>{t('diary.goodsKind.used')}</th>
                <th>{t('siteCost.stock')}</th>
              </tr>
            </thead>
            <tbody>
              {material.map((m) => (
                <tr key={m.key}>
                  <th>
                    {m.name}
                    {(m.stored || m.incomplete || m.repeated || m.left < 0) && (
                      <small>
                        {[
                          m.stored,
                          m.incomplete && t('siteCost.incomplete'),
                          m.repeated && t('siteCost.repeated'),
                          m.left < 0 && t('siteCost.negative'),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    )}
                  </th>
                  <td>{qty(m.delivered)}</td>
                  <td>{qty(m.used)}</td>
                  <td>
                    {qty(m.left)} {m.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t('siteCost.noMaterial')}</p>
      )}
    </>
  );
}
