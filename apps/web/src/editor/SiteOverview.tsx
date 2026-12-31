import {
  contractOverview,
  defectOverview,
  currentStage,
  stageSummaries,
  tenderOverview,
  upcoming,
} from '@ed/core';
import { siteSpending } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCanSee } from '../access';
import { type SiteTab, openArea } from '../navigate';
import { useProjectStore } from '../store';
import { today } from './DiaryForm';
import { money } from './InvoiceBudget';
import { inspectionName } from './siteText';

const WHERE = {
  document: null,
  task: 'stages',
  inspection: 'inspections',
  tender: 'tenders',
  bid: 'tenders',
  payment: 'contracts',
  contract: 'contracts',
  warranty: 'contracts',
  defect: 'defects',
  care: 'care',
} as const;

/** Úvod řízení stavby: kde stavba je, co se blíží a rychlé přidání. */
export function SiteOverview({
  onEntry,
  onTask,
  onOpen,
}: {
  onEntry: (photo: boolean) => void;
  onTask: () => void;
  onOpen: (tab: SiteTab) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const seesMoney = useCanSee('money');
  const now = currentStage(p);
  const stage = stageSummaries(p).stages.find((s) => s.stage.id === now?.id);
  const spent = siteSpending(p);
  const bids = tenderOverview(p);
  const contracts = contractOverview(p);
  const defects = defectOverview(p, today());
  const next = upcoming(p, today());
  return (
    <>
      <div className="diary-quick">
        <button className="primary" onClick={() => onEntry(false)}>
          {t('overview.addEntry')}
        </button>
        <button onClick={() => onEntry(true)}>{t('overview.addPhoto')}</button>
        {seesMoney && (
          <button onClick={() => openArea({ kind: 'budget', tab: 'invoices', scope: 'all' })}>
            {t('overview.addBill')}
          </button>
        )}
        <button onClick={onTask}>{t('overview.addTask')}</button>
      </div>
      <dl className="diary-facts">
        <div>
          <dt>{t('overview.stage')}</dt>
          <dd data-testid="overview-stage">
            {now ? now.name : '—'}
            {stage &&
              stage.total > 0 &&
              ` · ${t('stage.tasks', { done: stage.done, total: stage.total })}`}
          </dd>
        </div>
        {seesMoney && (
          <div>
            <dt>{t('siteCost.total')}</dt>
            <dd>{money(spent.totalCents)}</dd>
          </div>
        )}
        {!!p.tenders?.length && (
          <div>
            <dt>{t('tender.title')}</dt>
            <dd data-testid="overview-tenders">
              <button className="linklike" onClick={() => onOpen('tenders')}>
                {t('tender.counts', { ...bids })}
              </button>
              {bids.decided > 0 &&
                ` · ${t('tender.accepted', { amount: money(bids.acceptedCents) })}`}
              {bids.unknown > 0 && ` · ${t('tender.unknown', { n: bids.unknown })}`}
            </dd>
          </div>
        )}
        {!!p.contracts?.length && (
          <div>
            <dt>{t('manage.tab.contracts')}</dt>
            <dd data-testid="overview-contracts">
              <button className="linklike" onClick={() => onOpen('contracts')}>
                {t('contract.counts', { ...contracts })}
              </button>
              {contracts.signed > 0 &&
                ` · ${t('contract.contracted', { amount: money(contracts.contractedCents) })}`}
              {contracts.pending > 0 &&
                ` · ${t('contract.pendingCount', { n: contracts.pending })}`}
              {contracts.unknown > 0 && ` · ${t('contract.unknown', { n: contracts.unknown })}`}
            </dd>
          </div>
        )}
        {defects.total > 0 && (
          <div>
            <dt>{t('defect.title')}</dt>
            <dd data-testid="overview-defects">
              <button className="linklike" onClick={() => onOpen('defects')}>
                {t('defect.counts', { ...defects })}
              </button>
              {defects.late > 0 && ` · ${t('defect.lateCount', { n: defects.late })}`}
            </dd>
          </div>
        )}
      </dl>
      <h3>{t('overview.next')}</h3>
      {!next.length && <p>{t('overview.nothing')}</p>}
      <ul className="diary-next" data-testid="overview-next">
        {next.slice(0, 10).map((x) => {
          const where = WHERE[x.kind];
          const inspection = p.inspections?.find((i) => i.id === x.id);
          return (
            <li key={x.kind + x.id} className={x.late ? 'diary-missing' : undefined}>
              {new Date(x.date + 'T12:00').toLocaleDateString('cs-CZ')} ·{' '}
              {t(`overview.kind.${x.kind}`)}: {inspection ? inspectionName(inspection, t) : x.name}
              {x.late && ` · ${t('overview.late')}`}{' '}
              {where && <button onClick={() => onOpen(where)}>{t('overview.open')}</button>}
            </li>
          );
        })}
      </ul>
      {next.length > 10 && <small>{t('overview.more', { n: next.length - 10 })}</small>}
    </>
  );
}
