import { roomChoices } from '@ed/geometry';
import type { Id } from '@ed/core';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Choice } from './diaryRows';
import { MiniPlan } from './MiniPlan';
import { placeText } from './siteText';

export interface Place {
  floorId: Id | null;
  roomId: Id | null;
  wallId: Id | null;
  point: { x: number; y: number } | null;
}
export const noPlace: Place = { floorId: null, roomId: null, wallId: null, point: null };

/** Podlaží a místnost z nabídky, stěna a bod klepnutím do půdorysu. */
export function PlaceFields({
  value,
  onChange,
}: {
  value: Omit<Place, 'point'> & { point?: Place['point'] };
  onChange: (v: Place) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const rooms = value.floorId ? roomChoices(p, t('room.unnamed'), value.floorId) : [];
  return (
    <>
      <Choice<string>
        label={t('photo.floor')}
        value={value.floorId ?? ''}
        options={[['', '—'], ...p.floorOrder.map((id) => [id, p.floors[id]!.name] as const)]}
        onChange={(id) => onChange({ ...noPlace, floorId: (id || null) as Id | null })}
      />
      <Choice<string>
        label={t('diary.room')}
        value={value.roomId ?? ''}
        options={[['', '—'], ...rooms.map((r) => [r.id, r.label] as const)]}
        onChange={(id) =>
          onChange({ ...noPlace, floorId: value.floorId, roomId: (id || null) as Id | null })
        }
      />
      {value.floorId && p.floors[value.floorId] && (
        <div className="wide">
          <small>{t('photo.pick')}</small>
          <MiniPlan floorId={value.floorId} place={value} onPick={onChange} />
          <small data-testid="place-text">{placeText(p, value, t)}</small>
        </div>
      )}
    </>
  );
}
