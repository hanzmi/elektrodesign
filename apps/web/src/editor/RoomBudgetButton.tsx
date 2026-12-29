import type { Id } from '@ed/core';
import { lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BudgetTab } from '../budgetView';
import { useEnabled } from '../professions';
import { Window } from '../ui/window';
import { LazyPart } from './LazyPart';
import './wall-elevation.css';

const Budget = lazy(() => import('./RoomBudget').then((m) => ({ default: m.Budget })));

/** Okno rozpočtu. Rozepsaný doklad, nabídku ani výdaj zavření bez dotazu nezahodí. */
export function BudgetWindow({
  scope,
  onClose,
  ...at
}: {
  scope: string;
  entityId?: Id | undefined;
  tab?: BudgetTab | undefined;
  item?: string | undefined;
  invoiceId?: Id | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [dirty, setDirty] = useState(false);
  return (
    <Window
      className="elevation budget"
      label={t('budget.title')}
      kind="live"
      dirty={dirty}
      ask={t('budget.unsaved')}
      onClose={onClose}
    >
      <LazyPart>
        <Budget id={scope} entityId={at.entityId} {...at} dirty={dirty} onDirty={setDirty} />
      </LazyPart>
    </Window>
  );
}

/** Rozpočet celé stavby, místnosti (`id`), nebo položky jednoho prvku výkresu (`entityId`). */
export function RoomBudget({
  id,
  entityId,
  disabled,
  tab,
  label,
  area,
}: {
  /** Místnost, `none` = společné položky; bez ní celá stavba. */
  id?: string | undefined;
  entityId?: Id;
  disabled?: boolean;
  tab?: BudgetTab;
  label?: string;
  /** Volba oblasti Rozpočet v horní liště. */
  area?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (!useEnabled('budget')) return null;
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
        <BudgetWindow
          scope={entityId ? 'entity' : (id ?? 'all')}
          entityId={entityId}
          tab={tab}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
