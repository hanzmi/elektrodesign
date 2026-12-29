import type { Id } from '@ed/core';
import { levelsAt, updateRoom } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useFindingNav } from '../findingNav';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { NumberField } from './fields';
import { Section, roomName } from './SelectionCard';

/** Výšky a skladby u vybraného objektu a přechod tam, kde se nastavují. */
export function Levels({ floorId, roomIds }: { floorId: Id; roomIds: Id[] }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const select = useProjectStore((s) => s.select);
  const { floor, rooms } = levelsAt(p, floorId, roomIds);
  return (
    <Section id="levels">
      <p className="meta" data-testid="levels-floor">
        {t('levels.floor', {
          floor: p.floors[floorId]?.name,
          height: floor.clearHeightMm ?? '?',
          a: floor.floorMm,
          b: floor.ceilingMm,
        })}
      </p>
      <Action
        small
        kind="quiet"
        data-testid="levels-open-floor"
        onClick={() => useNavStore.setState({ floorSettings: true })}
      >
        {t('levels.openFloor')}
      </Action>
      {rooms.map((r) => {
        const name = roomName(t, p, p.rooms[r.id]!);
        const own = r.ownFloor || r.ownCeiling;
        return (
          <div key={r.id} className="levels-room" data-testid="levels-room">
            <p className="meta">
              {t(own ? 'levels.roomOwn' : 'levels.roomSame', {
                room: name,
                a: r.floorMm,
                b: r.ceilingMm,
              })}
            </p>
            <Action
              small
              kind="quiet"
              onClick={() => {
                select({ kind: 'room', id: r.id });
                useFindingNav.setState({ section: 'levels' });
              }}
            >
              {t('levels.openRoom', { room: name })}
            </Action>
          </div>
        );
      })}
    </Section>
  );
}

/** Vlastní skladba podlahy a stropu místnosti; bez ní platí skladba podlaží. */
export function RoomLevels({ id }: { id: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const r = p.rooms[id]!;
  const { floor } = levelsAt(p, r.floorId, []);
  return (
    <Section id="levels">
      {(['floor', 'ceiling'] as const).map((layer) => {
        const key = layer === 'floor' ? 'floorBuildUpMm' : 'ceilingBuildUpMm';
        const fallback = layer === 'floor' ? floor.floorMm : floor.ceilingMm;
        const value = r[key];
        const commit = (mm: number | null) => dispatch(updateRoom({ id, [key]: mm }));
        return (
          <div key={layer}>
            <label className="check">
              <input
                type="checkbox"
                checked={value != null}
                onChange={(e) => commit(e.target.checked ? fallback : null)}
              />
              {t(`levels.own.${layer}`)}
            </label>
            {value != null ? (
              <NumberField label={t(`levels.thickness.${layer}`)} value={value} onCommit={commit} />
            ) : (
              <p className="meta">{t('levels.byFloor', { mm: fallback })}</p>
            )}
          </div>
        );
      })}
      <Action
        small
        kind="quiet"
        data-testid="levels-open-floor"
        onClick={() => useNavStore.setState({ floorSettings: true })}
      >
        {t('levels.openFloor')}
      </Action>
    </Section>
  );
}
