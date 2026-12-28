import type { Id } from '@ed/core';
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
  area,
}: {
  id?: Id;
  entityId?: Id;
  disabled?: boolean;
  tab?: BudgetTab;
  label?: string;
  /** Volba oblasti Rozpočet v horní liště. */
  area?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <>
      <button
        disabled={disabled}
        data-mcp-skip={area ? '' : undefined}
        data-testid={area ? 'area-budget' : entityId ? 'entity-budget' : undefined}
        onClick={() => setOpen(true)}
      >
        {label ?? t(area ? 'area.budget' : entityId ? 'budget.entity' : 'budget.title')}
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
