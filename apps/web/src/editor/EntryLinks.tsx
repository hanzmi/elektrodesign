import type { DiaryEntry, Id, Project } from '@ed/core';
import { resolveFloorRooms } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { openArea, showFromArea } from '../navigate';
import { type Selection, useProjectStore } from '../store';
import { placeText } from './siteText';

/** Stěna nebo místnost ve výkresu; null = místo už v projektu není. */
function placeOf(p: Project, x: { roomId?: Id | null; wallId?: Id | null }) {
  const wall = x.wallId ? p.walls[x.wallId] : undefined;
  if (wall) {
    const ends = [p.wallNodes[wall.startNode], p.wallNodes[wall.endNode]];
    return {
      selection: { kind: 'wall', id: wall.id } satisfies Selection,
      floorId: wall.floorId,
      points: ends.flatMap((n) => (n ? [n] : [])),
    };
  }
  const room = x.roomId ? p.rooms[x.roomId] : undefined;
  if (!room) return null;
  return {
    selection: { kind: 'room', id: room.id } satisfies Selection,
    floorId: room.floorId,
    points: resolveFloorRooms(p, room.floorId).rooms.find((r) => r.id === room.id)?.polygon ?? [],
  };
}

/** Ze zápisu k položkám rozpočtu a k místům ve výkresu. */
export function EntryLinks({ entry }: { entry: DiaryEntry }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const items = new Map<string, string>();
  for (const j of entry.jobs ?? []) if (j.itemKey) items.set(j.itemKey, j.text);
  for (const g of entry.goods ?? []) if (g.itemKey) items.set(g.itemKey, g.name);
  const places = new Map<string, { roomId?: Id | null; wallId?: Id | null }>();
  for (const x of [...(entry.photoInfo ?? []), ...(entry.jobs ?? [])]) {
    const at = 'wallId' in x && x.wallId ? { wallId: x.wallId } : { roomId: x.roomId };
    if (placeOf(p, at)) places.set(at.wallId ?? at.roomId!, at);
  }
  if (!items.size && !places.size) return null;
  return (
    <div className="entry-links">
      {[...items].map(([key, name]) => (
        <button
          key={key}
          className="linklike"
          data-testid="entry-item"
          onClick={() => openArea({ kind: 'budget', tab: 'summary', scope: 'all', item: key })}
        >
          {t('diary.inBudget', { name })}
        </button>
      ))}
      {[...places].map(([id, at]) => {
        const found = placeOf(p, at)!;
        return (
          <button
            key={id}
            className="linklike"
            data-testid="entry-place"
            onClick={() =>
              showFromArea(found.selection, found.floorId, found.points, {
                kind: 'site',
                entryId: entry.id,
              })
            }
          >
            {t('diary.inPlan', { place: placeText(p, at, t) })}
          </button>
        );
      })}
    </div>
  );
}
