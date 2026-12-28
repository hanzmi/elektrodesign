import { LightbulbRegular } from '@fluentui/react-icons';
import { lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProjectStore } from '../store';
import { LazyPart } from './LazyPart';
import './lighting.css';
import { Window } from '../ui/window';

const Rooms = lazy(() => import('./Lighting').then((m) => ({ default: m.Rooms })));

export function Lighting({ disabled }: { disabled: boolean }) {
  const [open, set] = useState(false);
  const floor = useProjectStore((s) => s.floorId);
  return (
    <>
      <button
        className="buildings-link"
        data-mcp-open=""
        disabled={disabled || !floor}
        onClick={() => set(true)}
      >
        <LightbulbRegular />
        Osvětlení
      </button>
      {open &&
        floor &&
        createPortal(
          <Window className="lux" label="Model osvětlení" kind="live" onClose={() => set(false)}>
            <LazyPart>
              <Rooms floor={floor} />
            </LazyPart>
          </Window>,
          document.body,
        )}
    </>
  );
}
