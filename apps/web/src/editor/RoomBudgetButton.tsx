import type { Id } from '@ed/core';
import { lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCanSee } from '../access';
import type { BudgetTab } from '../budgetView';
import { useEnabled } from '../professions';
import { Window } from '../ui/window';
import { LazyPart } from './LazyPart';
import './wall-elevation.css';

/** Obsah rozpočtu; načte se až při prvním otevření. */
export const Budget = lazy(() => import('./RoomBudget').then((m) => ({ default: m.Budget })));

/** Rozpočet jako okno nad výkresem. Rozepsaný doklad ani nabídku zavření bez dotazu nezahodí. */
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
        <Budget id={scope} entityId={at.entityId} {...at} modal dirty={dirty} onDirty={setDirty} />
      </LazyPart>
    </Window>
  );
}

/** Okno nad výkresem s rozpočtem místnosti (`id`), nebo s položkami jednoho prvku (`entityId`). */
export function RoomBudget({ id, entityId }: { id?: string | undefined; entityId?: Id }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const enabled = useEnabled('site');
  const visible = useCanSee('money');
  if (!enabled || !visible) return null;
  return (
    <>
      <button data-testid={entityId ? 'entity-budget' : undefined} onClick={() => setOpen(true)}>
        {t(entityId ? 'budget.entity' : 'budget.title')}
      </button>
      {open && (
        <BudgetWindow
          scope={entityId ? 'entity' : (id ?? 'all')}
          entityId={entityId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
