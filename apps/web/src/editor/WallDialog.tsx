import type { Wall } from '@ed/core';
import { lazy, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switcher } from '../ui/controls';
import { Window } from '../ui/window';
import { LazyPart } from './LazyPart';
import { useFullView } from './useFullView';
import './masonry.css';
import './wall-elevation.css';

const Layout = lazy(() => import('./MasonryDialog').then((m) => ({ default: m.Layout })));
const WallElevation = lazy(() =>
  import('./WallElevation').then((m) => ({ default: m.WallElevation })),
);

export function WallDialog({ wall }: { wall: Wall }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-testid="wall-detail-open" onClick={() => setOpen(true)}>
        Zdivo a elektroinstalace
      </button>
      {open && <WallWindow wall={wall} close={() => setOpen(false)} />}
    </>
  );
}

/** Kladečský plán je návrh, který čeká na uložení. Řez a kóty zapisují změny hned. */
function WallWindow({ wall, close }: { wall: Wall; close: () => void }) {
  const { t } = useTranslation();
  const [dirty, setDirty] = useState(false);
  const [planning, setPlanning] = useState(true);
  const [reason, setReason] = useState<string>();
  const saver = useRef<() => string | null>(() => null);
  const body = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const fullView = useFullView(stage);
  const drawing = useRef<HTMLDivElement>(null);
  const section = useFullView(drawing);
  return (
    <Window
      className={planning ? 'masonry wall-detail' : 'elevation wall-detail'}
      label={planning ? 'Kladečský plán' : t('elevation.title')}
      heading={
        <Switcher
          label="Zobrazení stěny"
          value={planning ? 'masonry' : 'section'}
          options={[
            ['masonry', 'Kladečský plán s elektroinstalací' + (dirty ? ' •' : '')],
            ['section', 'Řez a kóty'],
          ]}
          testId="wall-view-"
          onChange={(v) => {
            setPlanning(v === 'masonry');
            body.current?.scrollTo(0, 0);
          }}
        />
      }
      kind={planning ? 'draft' : 'live'}
      dirty={dirty}
      ask="Uložit změny kladečského plánu?"
      save={
        planning || dirty
          ? { label: 'Uložit ke stěně', run: () => saver.current(), reason }
          : undefined
      }
      bodyRef={body}
      onAsk={() => setPlanning(true)}
      onEscape={() => {
        // první Esc jen zmenší plán
        const open = [fullView, section].find((v) => v.full);
        open?.leaveFull();
        return !!open;
      }}
      onClose={() => {
        fullView.leaveFull();
        section.leaveFull();
        close();
      }}
    >
      <div hidden={!planning}>
        <LazyPart>
          <Layout
            stage={stage}
            fullView={fullView}
            wall={wall}
            shown={planning}
            markDirty={() => setDirty(true)}
            saver={saver}
            onReason={setReason}
          />
        </LazyPart>
      </div>
      <div ref={drawing} className={`wall-drawing${section.full ? ' full' : ''}`} hidden={planning}>
        <LazyPart>
          <WallElevation
            wall={wall}
            shown={!planning}
            full={section.full}
            toggleFull={section.full ? section.leaveFull : section.enterFull}
          />
        </LazyPart>
      </div>
    </Window>
  );
}
