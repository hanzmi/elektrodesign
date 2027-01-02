import type { Id, Project } from '@ed/core';
import {
  type WalkState,
  applyPlacement,
  cameraInside,
  floorUnder,
  fromPlacement,
  roomChoices,
  roomSpot,
  safeSpot,
  startSpot,
  walkWorld,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';
import { useSimState } from './sim-state';
import { type Walker, useVisualState } from './visual-state';
import { type WalkMoveKey, walkInput } from './walk-input';

export const toggleDoor = (id: string) => {
  const { open, set } = useSimState.getState();
  set({ open: open.includes(id) ? open.filter((x) => x !== id) : [...open, id] });
};
/** Nejbližší dveře do 1,5 m od postavy. */
export function nearestDoor(p: Project, w: Walker): Id | null {
  const near = walkWorld(p)
    .doors.filter((d) => d.kind !== 'passage' && Math.abs(d.z0 - w.feetMm) < 500)
    .map((d) => ({ id: d.id, mm: Math.hypot(d.center.x - w.x, d.center.y - w.y) }))
    .sort((a, b) => a.mm - b.mm)[0];
  return near && near.mm < 1500 ? near.id : null;
}
export const openSet = () => new Set(useSimState.getState().open);
export function startWalk(p: Project, mode: 'walk' | 'fly' = 'walk') {
  const { walker, set } = useVisualState.getState();
  if (walker) return set({ camera: mode });
  const s = startSpot(p);
  const at: Walker = s
    ? {
        ...{ x: s.x, y: s.y, feetMm: s.feetMm, pitchDeg: 0 },
        yawDeg: (Math.atan2(s.look.y, s.look.x) * 180) / Math.PI,
      }
    : { x: 0, y: 0, feetMm: walkWorld(p).groundMm, yawDeg: 0, pitchDeg: 0 };
  set({ camera: mode, walker: at, walkBlock: null });
}
/** Výkres na místě, kde postava stojí; výběr zůstane. */
function showInPlan(p: Project, w: Walker) {
  const floorId = floorUnder(p, w.feetMm);
  if (!floorId) return;
  const s = useProjectStore.getState();
  s.setMainView('plan');
  s.setHome(null);
  s.setFloor(floorId);
  s.requestFocus([fromPlacement({ x: w.x, y: w.y }, p.floors[floorId]!.placement)]);
}
const PAD: [WalkMoveKey, string][] = [
  ['turnLeft', '↶'],
  ['forward', '▲'],
  ['turnRight', '↷'],
  ['left', '◀'],
  ['back', '▼'],
  ['right', '▶'],
];
/** Tlačítka pro dotyk; pohyb trvá jen, dokud je prst na tlačítku. */
export function WalkPad({ fly }: { fly: boolean }) {
  const { t } = useTranslation();
  const keys = fly ? [...PAD, ['up', '⤒'] as const, ['down', '⤓'] as const] : PAD;
  return (
    <div className="walk-pad" data-testid="walk-pad">
      {keys.map(([k, sign]) => (
        <button
          key={k}
          aria-label={t(`visual.walk.move.${k}`)}
          data-testid={`walk-${k}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            walkInput.press(k);
          }}
          onPointerUp={() => walkInput.release(k)}
          onPointerCancel={() => walkInput.release(k)}
          onLostPointerCapture={() => walkInput.release(k)}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') walkInput.press(k);
          }}
          onKeyUp={() => walkInput.release(k)}
          onBlur={() => walkInput.release(k)}
        >
          {sign}
        </button>
      ))}
    </div>
  );
}
export function WalkPanel({ project: p, onLeave }: { project: Project; onLeave: () => void }) {
  const { t } = useTranslation();
  const v = useVisualState();
  const open = useSimState((s) => s.open);
  const w = v.walker;
  const floor = w && p.floors[floorUnder(p, w.feetMm) ?? ('' as Id)];
  const go = (s: WalkState | null) => {
    if (!s) return;
    const at = v.walker ?? { yawDeg: 0, pitchDeg: 0 };
    v.set({
      ...{ camera: v.camera === 'fly' ? 'fly' : 'walk', walkBlock: null },
      walker: { ...s, yawDeg: at.yawDeg, pitchDeg: at.pitchDeg },
    });
  };
  const door = w && nearestDoor(p, w);
  const inside = w && cameraInside(p, { ...w, z: w.feetMm + v.eyeMm });
  return (
    <details open className="visual-card" data-testid="walk-panel">
      <summary>{t('visual.walk.title')}</summary>
      <div className="row" role="group" aria-label={t('visual.walk.title')}>
        {(['orbit', 'walk', 'fly'] as const).map((m) => (
          <button
            key={m}
            data-testid={`camera-${m}`}
            aria-pressed={v.camera === m}
            onClick={() => (m === 'orbit' ? v.set({ camera: m }) : startWalk(p, m))}
          >
            {t(`visual.walk.${m}`)}
          </button>
        ))}
      </div>
      {v.camera !== 'orbit' && w && (
        <>
          <p
            data-testid="walk-state"
            data-walker={JSON.stringify(w)}
            data-block={v.walkBlock?.reason ?? ''}
            aria-live="polite"
          >
            {floor?.name}
            {v.walkBlock && ` · ${t(`visual.walk.block.${v.walkBlock.reason}`)}`}
          </p>
          {inside && v.camera === 'walk' && <p role="alert">{t('visual.walk.stuck')}</p>}
          <div className="row">
            <button
              data-testid="walk-door"
              disabled={!door}
              onClick={() => door && toggleDoor(door)}
            >
              {t(door && open.includes(door) ? 'visual.walk.closeDoor' : 'visual.walk.openDoor')}
            </button>
            <button
              data-testid="walk-safe"
              onClick={() => go(safeSpot(walkWorld(p), w, w.feetMm, openSet()))}
            >
              {t('visual.walk.safe')}
            </button>
            <button onClick={() => (v.set({ walker: null }), startWalk(p))}>
              {t('visual.walk.entry')}
            </button>
            <button
              data-testid="walk-plan"
              onClick={() => {
                showInPlan(p, w);
                onLeave();
              }}
            >
              {t('visual.walk.plan')}
            </button>
          </div>
          <label>
            {t('visual.walk.room')}{' '}
            <select
              data-testid="walk-room"
              value=""
              onChange={(e) => go(roomSpot(p, e.target.value as Id))}
            >
              <option value="">{t('visual.walk.pick')}</option>
              {roomChoices(p, t('room.unnamed')).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <div className="row">
            <NumberInput
              label={t('visual.walk.eye')}
              {...{ value: v.eyeMm, min: 300, max: 2500, required: true }}
              onCommit={(n) => n !== null && v.set({ eyeMm: n })}
            />
            <NumberInput
              label={t('visual.walk.fov')}
              {...{ value: v.fovDeg, min: 30, max: 110, required: true }}
              onCommit={(n) => n !== null && v.set({ fovDeg: n })}
            />
            <NumberInput
              label={t('visual.walk.speed')}
              {...{ value: v.speedMs, min: 0.2, max: 10, required: true }}
              onCommit={(n) => n !== null && v.set({ speedMs: n })}
            />
            <NumberInput
              label={t('visual.walk.heading')}
              value={Math.round((((w.yawDeg % 360) + 360) % 360) * 10) / 10}
              {...{ min: 0, max: 360, required: true }}
              onCommit={(n) => n !== null && v.set({ walker: { ...w, yawDeg: n } })}
            />
          </div>
          <small>{t(v.camera === 'fly' ? 'visual.walk.flyHint' : 'visual.walk.hint')}</small>
        </>
      )}
    </details>
  );
}
/** Bod podlaží v souřadnicích projektu. */
export const placed = (p: Project, floorId: Id, q: { x: number; y: number }) =>
  applyPlacement(q, p.floors[floorId]!.placement);
