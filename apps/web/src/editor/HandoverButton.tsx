import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';

const HandoverDialog = lazy(() =>
  import('./HandoverDialog').then((m) => ({ default: m.HandoverDialog })),
);
export function HandoverButton() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-testid="handover-open" onClick={() => setOpen(true)}>
        {t('houseModel.open')}
      </button>
      {open && (
        <Suspense>
          <HandoverDialog onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
