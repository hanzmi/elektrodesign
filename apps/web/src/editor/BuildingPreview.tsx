import {
  CubeRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
const Model = lazy(() => import('./Building3D'));
export function BuildingPreview({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [open, set] = useState(false);
  /** Náhled přes celé okno; kde to prohlížeč dovolí, i přes celou obrazovku. */
  const [full, setFull] = useState(false);
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  useEffect(() => {
    // Esc ukončí celou obrazovku v prohlížeči mimo naše tlačítko
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const leaveFull = () => {
    setFull(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };
  const enterFull = () => {
    setFull(true);
    // zakázaná celá obrazovka (vložené okno) nevadí, náhled vyplní okno aplikace
    void stage.current?.requestFullscreen?.().catch(() => undefined);
  };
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
              <Model initial={floorId} />
            </Suspense>
          )}
        </div>
      </dialog>
    </>
  );
}
