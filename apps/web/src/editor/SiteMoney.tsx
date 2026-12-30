import { isCompany, paymentOutlook } from '@ed/core';
import { stageMoney } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { today } from './DiaryForm';
import { money } from './InvoiceBudget';
import { shortDay } from './siteText';

/** Plán, smlouvy, faktury a placení po etapách. */
export function StageMoneyTable() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { rows, unknown } = stageMoney(p);
  const used = rows.filter((r) => r.planCents || r.contractedCents || r.billedCents || r.paidCents);
  // samotné faktury mimo etapy už ukazuje souhrn výdajů
  if (!used.some((r) => r.stage || r.contractedCents)) return null;
  const sum = (k: 'planCents' | 'contractedCents' | 'billedCents' | 'paidCents') =>
    used.reduce((n, r) => n + (r[k] ?? 0), 0);
  return (
    <>
      <h3>{t('siteMoney.stages')}</h3>
      <div className="tender-scroll">
        <table className="diary-table" data-testid="stage-money">
          <thead>
            <tr>
              <th>{t('tender.stage')}</th>
              {(['plan', 'contracted', 'billed', 'paid'] as const).map((k) => (
                <th key={k}>{t(`siteMoney.${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {used.map((r) => {
              const over = r.planCents
                ? Math.max(r.contractedCents, r.billedCents) - r.planCents
                : 0;
              return (
                <tr key={r.stage?.id ?? ''}>
                  <th scope="row">
                    {r.stage?.name ?? t('tender.noStage')}
                    {over > 0 && (
                      <small className="diary-missing">
                        {t('siteMoney.over', { amount: money(over) })}
                      </small>
                    )}
                  </th>
                  <td>{r.planCents === null ? '—' : money(r.planCents)}</td>
                  <td>{money(r.contractedCents)}</td>
                  <td>{money(r.billedCents)}</td>
                  <td>{money(r.paidCents)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('siteMoney.total')}</th>
              <td>{sum('planCents') ? money(sum('planCents')) : '—'}</td>
              <td>{money(sum('contractedCents'))}</td>
              <td>{money(sum('billedCents'))}</td>
              <td>{money(sum('paidCents'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <small>{t(`siteMoney.basis.${isCompany(p) ? 'net' : 'gross'}`)}</small>
      {unknown > 0 && <p className="diary-missing">{t('siteMoney.unknown', { n: unknown })}</p>}
    </>
  );
}

/** Kolik a kdy zbývá zaplatit podle smluv. */
export function PaymentOutlook() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  if (!p.contracts?.length) return null;
  const out = paymentOutlook(p, today());
  const name = (when: string) =>
    when === 'late' || when === 'undated'
      ? t(`siteMoney.when.${when}`)
      : new Date(when + '-01T12:00').toLocaleDateString('cs-CZ', {
          month: 'long',
          year: 'numeric',
        });
  return (
    <>
      <h3>{t('siteMoney.outlook')}</h3>
      {!out.groups.length ? (
        <p>{t('siteMoney.nothing')}</p>
      ) : (
        <table className="diary-table" data-testid="payment-outlook">
          <tbody>
            {out.groups.map((g) => (
              <tr key={g.when}>
                <th scope="row" className={g.when === 'late' ? 'diary-missing' : undefined}>
                  {name(g.when)}
                  {g.items.map(({ contract: c, view: x }) => (
                    <small key={x.payment.id}>
                      {[
                        x.due && shortDay(x.due),
                        `${c.name}: ${x.payment.name}`,
                        c.supplier,
                        x.leftCents === null ? t('bid.noRate') : money(x.leftCents),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  ))}
                </th>
                <td>{money(g.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <small>{t('siteMoney.outlookNote')}</small>
      {out.otherBillsCents > 0 && (
        <p>{t('siteMoney.otherBills', { amount: money(out.otherBillsCents) })}</p>
      )}
      {out.unknown > 0 && (
        <p className="diary-missing">{t('siteMoney.unknown', { n: out.unknown })}</p>
      )}
      {out.unplanned > 0 && (
        <p className="diary-missing">{t('siteMoney.unplanned', { n: out.unplanned })}</p>
      )}
    </>
  );
}
