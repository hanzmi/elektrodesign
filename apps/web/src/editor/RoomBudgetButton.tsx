import type { Id } from '@ed/core';
import { CalculatorRegular } from '@fluentui/react-icons';
import { lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyPart } from './LazyPart';
import type { BudgetTab } from './RoomBudget';
import './wall-elevation.css';
import { Window } from '../ui/window';

const Budget = lazy(() => import('./RoomBudget').then((m) => ({ default: m.Budget })));

/** Rozpočet celé stavby, místnosti (`id`), nebo položky jednoho prvku výkresu (`entityId`). */
export function RoomBudget({
  id,
  entityId,
  disabled,
  tab,
  label,
}: {
  id?: Id;
  entityId?: Id;
  disabled?: boolean;
  tab?: BudgetTab;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <>
      <button
        disabled={disabled}
        className={id || entityId || label ? undefined : 'buildings-link'}
        data-testid={entityId ? 'entity-budget' : undefined}
        onClick={() => setOpen(true)}
      >
        {!id && !entityId && !label && <CalculatorRegular aria-hidden />}
        {label ?? t(entityId ? 'budget.entity' : id ? 'budget.title' : 'budget.project')}
      </button>
      {open && (
        <Window
          className="elevation budget"
          label={t('budget.title')}
          kind="live"
          onClose={() => setOpen(false)}
        >
          <LazyPart>
            <Budget
              id={entityId ? 'entity' : (id ?? 'all')}
              entityId={entityId}
              tab={tab}
              close={() => setOpen(false)}
            />
          </LazyPart>
        </Window>
      )}
    </>
  );
}
