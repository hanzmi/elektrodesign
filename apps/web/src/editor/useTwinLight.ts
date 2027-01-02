import type { Id, Project } from '@ed/core';
import { type KnxSimState, type KnxSimulator, knxSimulator } from '@ed/electrical';
import { useEffect, useMemo, useState } from 'react';
import { useCatalog } from '../catalog';
import { type RoomBake, type RoomScene, controlledRoom, knxControl, litRooms } from '../twinLight';
import { useSimState } from './sim-state';

/** Simulátor nad současným návrhem a jeho stav; po změně návrhu začíná znovu. */
export function useKnxRun(p: Project) {
  const { byCode } = useCatalog();
  const { knx, mute, set } = useSimState();
  const sim: KnxSimulator = useMemo(
    () => knxSimulator(p, { itemOf: (c) => byCode.get(c) ?? null, withoutStatus: mute }),
    [p, byCode, mute],
  );
  const running = knx?.project === p;
  const live = running ? knx : { project: p, state: sim.start(), log: [] };
  return { sim, live, running, set };
}
export type KnxRun = ReturnType<typeof useKnxRun>;

export interface LitRoom {
  id: Id;
  scene: RoomScene;
  result: ReturnType<typeof controlledRoom>;
}
/** Místnosti podlaží se světly při současném řízení. */
export function useLitRooms(
  p: Project,
  floorId: Id | null,
  sim: KnxSimulator,
  state: KnxSimState | null,
): LitRoom[] {
  const { byCode } = useCatalog();
  const { levels, mix } = useSimState();
  const rooms = useMemo(
    () => (floorId ? litRooms(p, floorId, (c) => byCode.get(c) ?? null) : []),
    [p, floorId, byCode],
  );
  return useMemo(
    () =>
      rooms.map(({ id, scene }) => {
        const own = { levels, mix };
        const control = state ? knxControl(sim, state, scene, own) : own;
        return { id, scene, result: controlledRoom(scene, control) };
      }),
    [rooms, levels, mix, sim, state],
  );
}
/** Osvětlenost ploch počítaná na pozadí. Výsledek jiné podoby projektu se zahodí. */
export function useLightBakes(p: Project, roomIds: readonly Id[], active: boolean) {
  const { byCode } = useCatalog();
  const key = active ? roomIds.join() : '';
  const [state, setState] = useState<{
    project: Project | null;
    rooms: ReadonlyMap<Id, RoomBake>;
    busy: boolean;
    error: string | null;
  }>({ project: null, rooms: new Map(), busy: false, error: null });
  useEffect(() => {
    if (!key) return;
    setState({ project: p, rooms: new Map(), busy: true, error: null });
    const worker = new Worker(new URL('../compute/light.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (
      e: MessageEvent<{ roomId?: Id; bake?: RoomBake | null; error?: string; done?: true }>,
    ) => {
      const { roomId, bake, error, done } = e.data;
      setState((s) => ({
        ...s,
        rooms: roomId && bake ? new Map([...s.rooms, [roomId, bake]]) : s.rooms,
        busy: !done,
        error: error ?? s.error,
      }));
    };
    worker.onerror = (e) => setState((s) => ({ ...s, busy: false, error: e.message }));
    const codes = new Set(Object.values(p.devices).map((d) => d.catalogCode));
    worker.postMessage({
      project: p,
      roomIds: key.split(','),
      items: [...codes].flatMap((c) => byCode.get(c) ?? []),
    });
    return () => worker.terminate();
  }, [p, key, byCode]);
  return state.project === p && key ? state : { ...state, rooms: NONE, busy: false };
}
const NONE: ReadonlyMap<Id, RoomBake> = new Map();
