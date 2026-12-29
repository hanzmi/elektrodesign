import {
  CubeRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { lazy, Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { openModel3, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { useFullView } from './useFullView';
import { Action } from '../ui/controls';
import { Window, WindowHead } from '../ui/window';
const Model = lazy(() => import('./Building3D'));
export function BuildingPreview({ disabled }: { disabled: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const model = useNavStore((s) => s.model3);
  const known = useProjectStore((s) => !!model && !!s.project.floors[model.floorId]);
  const { full, enterFull, leaveFull } = useFullView(stage);
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  const close = () => {
    leaveFull();
    useNavStore.setState({ model3: null });
  };
  return (
    <>
      <button type="button" disabled={disabled || !floorId} onClick={openModel3}>
        <CubeRegular aria-hidden />
        {t('model3.open')}
      </button>
      {model && known && (
        <Window
          className={`elevation model3${full ? ' full' : ''}`}
          label={t('model3.title')}
          kind="live"
          frameRef={stage}
          frameClass="model-stage"
          onEscape={() => {
            // první Esc jen zmenší náhled
            if (full) leaveFull();
            return full;
          }}
          onClose={close}
        >
          <WindowHead>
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
          </WindowHead>
          <Suspense fallback={<p>{t('model3.loading')}</p>}>
            <Model initial={model.floorId} target={model.focus} onLeave={close} />
          </Suspense>
        </Window>
      )}
    </>
  );
}
