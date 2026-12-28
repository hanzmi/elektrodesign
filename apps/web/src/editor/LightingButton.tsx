import { LightbulbRegular } from '@fluentui/react-icons';
import { lazy, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProjectStore } from '../store';
import { LazyPart } from './LazyPart';
import './lighting.css';

const Rooms = lazy(() => import('./Lighting').then((m) => ({ default: m.Rooms })));

export function Lighting({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, set] = useState(false);
  const floor = useProjectStore((s) => s.floorId);
  return (
    <>
      <button
        className="buildings-link"
        data-mcp-open=""
        disabled={disabled || !floor}
        onClick={() => {
          set(true);
          ref.current?.showModal();
        }}
      >
        <LightbulbRegular />
        Osvětlení
      </button>
      {createPortal(
        <dialog
          className="lux"
          ref={ref}
          aria-label="Model osvětlení"
          onClose={() => set(false)}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {open && floor && (
            <LazyPart>
              <Rooms floor={floor} close={() => ref.current?.close()} />
            </LazyPart>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
