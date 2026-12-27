import type { Id } from '@ed/core';
import { CalculatorRegular } from '@fluentui/react-icons';
import { lazy, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyPart } from './LazyPart';
import './wall-elevation.css';

const Budget = lazy(() => import('./RoomBudget').then((m) => ({ default: m.Budget })));

/** Rozpočet celé stavby, místnosti (`id`), nebo položky jednoho prvku výkresu (`entityId`). */
export function RoomBudget({
  id,
  entityId,
  disabled,
}: {
  id?: Id;
  entityId?: Id;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <>
      <button
        disabled={disabled}
        className={id || entityId ? undefined : 'buildings-link'}
        data-testid={entityId ? 'entity-budget' : undefined}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        {!id && !entityId && <CalculatorRegular aria-hidden />}
        {t(entityId ? 'budget.entity' : id ? 'budget.title' : 'budget.project')}
      </button>
      <dialog
        className="elevation budget"
        ref={ref}
        aria-label={t('budget.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => setOpen(false)}
      >
        {open && (
          <LazyPart>
            <Budget
              id={entityId ? 'entity' : (id ?? 'all')}
              entityId={entityId}
              close={() => ref.current?.close()}
            />
          </LazyPart>
        )}
      </dialog>
    </>
  );
}
