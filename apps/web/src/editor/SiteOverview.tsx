import { currentStage, diaryHours, stageSummaries, upcoming } from '@ed/core';
import { siteSpending } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { today } from './DiaryForm';
import { money } from './InvoiceBudget';
import { RoomBudget } from './RoomBudgetButton';
import { inspectionName } from './siteText';

/** Úvod deníku: kde stavba je, co se blíží a rychlé přidání. */
export function SiteOverview({
  onEntry,
  onTask,
  onStages,
  onInspections,
}: {
  onEntry: (photo: boolean) => void;
  onTask: () => void;
  onStages: () => void;
  onInspections: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const now = currentStage(p);
  const stage = stageSummaries(p).stages.find((s) => s.stage.id === now?.id);
  const spent = siteSpending(p);
  const { own, paid } = diaryHours(p.diary ?? []);
  const next = upcoming(p, today());
  return (
    <>
      <div className="diary-quick">
        <button className="primary" onClick={() => onEntry(false)}>
          {t('overview.addEntry')}
        </button>
        <button onClick={() => onEntry(true)}>{t('overview.addPhoto')}</button>
        <RoomBudget tab="invoices" label={t('overview.addBill')} />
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
        <div>
          <dt>{t('siteCost.total')}</dt>
          <dd>{money(spent.totalCents)}</dd>
        </div>
      </dl>
      {own + paid > 0 && (
        <p>
          {t('diary.sum', {
            own: own.toLocaleString('cs-CZ'),
            paid: paid.toLocaleString('cs-CZ'),
          })}
        </p>
      )}
      <h3>{t('overview.next')}</h3>
      {!next.length && <p>{t('overview.nothing')}</p>}
      <ul className="diary-next" data-testid="overview-next">
        {next.slice(0, 10).map((x) => {
          const inspection = p.inspections?.find((i) => i.id === x.id);
          return (
            <li key={x.kind + x.id} className={x.late ? 'diary-missing' : undefined}>
              {new Date(x.date + 'T12:00').toLocaleDateString('cs-CZ')} ·{' '}
              {t(`overview.kind.${x.kind}`)}: {inspection ? inspectionName(inspection, t) : x.name}
              {x.late && ` · ${t('overview.late')}`}{' '}
              {x.kind !== 'document' && (
                <button onClick={x.kind === 'task' ? onStages : onInspections}>
                  {t('overview.open')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {next.length > 10 && <small>{t('overview.more', { n: next.length - 10 })}</small>}
    </>
  );
}
