import {
  CubeRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { lazy, Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { useFullView } from './useFullView';
const Model = lazy(() => import('./Building3D'));
export function BuildingPreview({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [open, set] = useState(false);
  const { full, enterFull, leaveFull } = useFullView(stage);
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  return (
    <>
      <button
        className="buildings-link"
        data-mcp-open=""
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
        className={`elevation model3${full ? ' full' : ''}`}
        aria-label={t('model3.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          if (!full) return;
          // první Esc jen zmenší náhled
          e.preventDefault();
          leaveFull();
        }}
        onClose={() => {
          leaveFull();
          set(false);
        }}
      >
        <div className="model-stage" ref={stage}>
          <div className="elev-head">
            <strong>{t('model3.title')}</strong>
            <span className="model-head-actions">
              <button
                data-testid="model3-full"
                aria-pressed={full}
                onClick={full ? leaveFull : enterFull}
              >
                {full ? (
                  <FullScreenMinimizeRegular aria-hidden />
                ) : (
                  <FullScreenMaximizeRegular aria-hidden />
                )}
                {t(full ? 'model3.fullExit' : 'model3.full')}
              </button>
              <button onClick={() => ref.current?.close()}>{t('link.close')}</button>
            </span>
          </div>
          {open && floorId && (
            <Suspense fallback={<p>{t('model3.loading')}</p>}>
              <Model initial={floorId} onLeave={() => ref.current?.close()} />
            </Suspense>
          )}
        </div>
      </dialog>
    </>
  );
}
