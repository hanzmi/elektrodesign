import { CubeRegular } from '@fluentui/react-icons';
import { lazy, Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
const Model = lazy(() => import('./Building3D'));
export function BuildingPreview({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, set] = useState(false);
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  return (
    <>
      <button
        className="buildings-link"
        disabled={disabled || !floorId}
        onClick={() => {
          ref.current?.showModal();
          set(true);
        }}
      >
        <CubeRegular aria-hidden />
        {t('model3.open')}
      </button>
      <dialog
        ref={ref}
        className="elevation model3"
        aria-label={t('model3.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => set(false)}
      >
        <div className="elev-head">
          <strong>{t('model3.title')}</strong>
          <button onClick={() => ref.current?.close()}>{t('link.close')}</button>
        </div>
        {open && floorId && (
          <Suspense fallback={<p>{t('model3.loading')}</p>}>
            <Model initial={floorId} />
          </Suspense>
        )}
      </dialog>
    </>
  );
}
