import {
  CubeRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { lazy, Suspense, useRef, useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { openModel3, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { useFullView } from './useFullView';
import { Action } from '../ui/controls';
import { modalOpen } from '../shortcuts';
const Model = lazy(() => import('./Building3D'));
export function BuildingPreview({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  const open = useNavStore((s) => !!s.model3);
  return (
    <button
      type="button"
      disabled={disabled || !floorId}
      aria-pressed={open}
      onClick={() => (open ? useNavStore.setState({ model3: null }) : openModel3())}
    >
      <CubeRegular aria-hidden />
      {t('model3.open')}
    </button>
  );
}

export function ModelWorkspace() {
  const stage = useRef<HTMLDivElement>(null);
  const model = useNavStore((s) => s.model3);
  const known = useProjectStore((s) => !!model && !!s.project.floors[model.floorId]);
  const { full, enterFull, leaveFull } = useFullView(stage);
  const { t } = useTranslation();
  useLayoutEffect(() => {
    if (!known) return;
    const origin = document.activeElement;
    stage.current?.focus({ preventScroll: true });
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    };
  }, [known]);
  useEffect(() => {
    if (!known) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || modalOpen())
        return;
      event.preventDefault();
      if (full) leaveFull();
      else useNavStore.setState({ model3: null });
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [known, full, leaveFull]);
  if (!model || !known) return null;
  const close = () => {
    if (full) leaveFull();
    useNavStore.setState({ model3: null });
  };
  return (
    <section
      className={`model3 model-stage${full ? ' full' : ''}`}
      ref={stage}
      tabIndex={-1}
      aria-label={t('model3.title')}
    >
      <header className="model-head">
        <strong>{t('model3.title')}</strong>
        <Action
          data-testid="model3-full"
          aria-pressed={full}
          icon={
            full ? (
              <FullScreenMinimizeRegular aria-hidden />
            ) : (
              <FullScreenMaximizeRegular aria-hidden />
            )
          }
          onClick={full ? leaveFull : enterFull}
        >
          {t(full ? 'model3.fullExit' : 'model3.full')}
        </Action>
        <Action onClick={close}>{t('window.close')}</Action>
      </header>
      <div className="model-content">
        <Suspense fallback={<p>{t('model3.loading')}</p>}>
          <Model initial={model.floorId} target={model.focus} onLeave={close} />
        </Suspense>
      </div>
    </section>
  );
}
