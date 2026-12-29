import { type ReactNode, Suspense, lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Action, Notice } from '../ui/controls';
import { ViewBoundary } from './LazyPart';
import type { ProductPickerProps } from './ProductPicker';

const load = () =>
  lazy(() => import('./ProductPicker').then((m) => ({ default: m.ProductPicker })));
/** Po nezdařeném stažení si nové načtení vyžádá nová komponenta. */
let Picker = load();

/** Tlačítko, které otevře výběr výrobku. Okno se stahuje až při otevření. */
export function ProductPickerButton({
  children,
  icon,
  disabled,
  testId,
  ...props
}: Omit<ProductPickerProps, 'onClose'> & {
  children: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  testId: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return (
    <>
      <Action
        icon={icon}
        disabled={disabled}
        aria-haspopup="dialog"
        data-testid={testId}
        onClick={() => setOpen(true)}
      >
        {children}
      </Action>
      {open && (
        <ViewBoundary
          key={attempt}
          fallback={
            <Notice kind="error">
              {t('picker.loadFailed')}{' '}
              <Action
                small
                data-testid="picker-retry"
                onClick={() => {
                  Picker = load();
                  setAttempt(attempt + 1);
                }}
              >
                {t('picker.retry')}
              </Action>
            </Notice>
          }
        >
          <Suspense fallback={<p role="status">{t('picker.loading')}</p>}>
            {createPortal(
              <Picker {...props} onClose={() => setOpen(false)} />,
              // panel, ze kterého se okno otevřelo, může úzká obrazovka skrýt
              document.querySelector('.app') ?? document.body,
            )}
          </Suspense>
        </ViewBoundary>
      )}
    </>
  );
}
