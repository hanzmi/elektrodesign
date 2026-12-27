import type { Wall } from '@ed/core';
import { lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyPart } from './LazyPart';
import { useFullView } from './useFullView';
import './masonry.css';
import './wall-elevation.css';

const Layout = lazy(() => import('./MasonryDialog').then((m) => ({ default: m.Layout })));
const WallElevation = lazy(() =>
  import('./WallElevation').then((m) => ({ default: m.WallElevation })),
);

export function WallDialog({ wall }: { wall: Wall }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmClose, askClose] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [planning, setPlanning] = useState(true);
  const stage = useRef<HTMLDivElement>(null);
  const fullView = useFullView(stage);
  function switchView(plan: boolean) {
    setPlanning(plan);
    ref.current?.scrollTo(0, 0);
  }
  function requestClose() {
    if (dirty) {
      switchView(true);
      askClose(true);
    } else ref.current?.close();
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return (
    <>
      <button
        data-testid="wall-detail-open"
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        Zdivo a elektroinstalace
      </button>
      <dialog
        ref={ref}
        className={planning ? 'masonry wall-detail' : 'elevation wall-detail'}
        aria-label={planning ? 'Kladečský plán' : t('elevation.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          e.preventDefault();
          // první Esc jen zmenší plán
          if (fullView.full) fullView.leaveFull();
          else if (confirmClose) askClose(false);
          else requestClose();
        }}
        onClose={() => {
          fullView.leaveFull();
          setOpen(false);
          setPlanning(true);
          setDirty(false);
          askClose(false);
        }}
      >
        <div className="wall-switch">
          <div role="group" aria-label="Zobrazení stěny">
            <button
              disabled={confirmClose}
              data-testid="masonry-open"
              aria-pressed={planning}
              onClick={() => switchView(true)}
            >
              Kladečský plán s elektroinstalací{dirty ? ' •' : ''}
            </button>
            <button
              data-testid="section-open"
              disabled={confirmClose}
              aria-pressed={!planning}
              onClick={() => switchView(false)}
            >
              Řez a kóty
            </button>
          </div>
          <div className="wall-actions" hidden={!planning} ref={setActions} />
          {!confirmClose && <button onClick={requestClose}>{t('elevation.close')}</button>}
        </div>
        {open && (
          <div hidden={!planning}>
            <LazyPart>
              <Layout
                actions={actions}
                stage={stage}
                fullView={fullView}
                wall={wall}
                close={() => ref.current?.close()}
                dirty={dirty}
                markDirty={() => {
                  setDirty(true);
                  askClose(false);
                }}
                confirmClose={confirmClose}
                resume={() => askClose(false)}
              />
            </LazyPart>
          </div>
        )}
        {open && (
          <div className="wall-drawing" hidden={planning}>
            <LazyPart>
              <WallElevation wall={wall} />
            </LazyPart>
          </div>
        )}
      </dialog>
    </>
  );
}
