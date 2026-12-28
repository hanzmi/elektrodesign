import { LightbulbRegular } from '@fluentui/react-icons';
import { roomFinder, wallRoomIds } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';

/** Model osvětlení z lišty: místnost podle výběru, bez výběru první na podlaží. */
export function Lighting({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  const open = () => {
    const { project: p, selection: s } = useProjectStore.getState();
    if (!floorId) return;
    const find = roomFinder(p);
    const device = s?.kind === 'device' || s?.kind === 'cable' ? s.id : null;
    const roomId =
      s?.kind === 'room'
        ? s.id
        : device
          ? find(device)
          : s?.kind === 'assembly'
            ? ((p.assemblies[s.id]?.members ?? []).map(find).find((id) => id) ?? null)
            : s?.kind === 'opening'
              ? (wallRoomIds(p, p.openings[s.id]!.wallId, p.openings[s.id]!.offsetMm)[0] ?? null)
              : s?.kind === 'wall'
                ? (wallRoomIds(p, s.id)[0] ?? null)
                : null;
    useNavStore.getState().setLighting({ kind: 'lighting', floorId, roomId, deviceId: device });
  };
  return (
    <button type="button" disabled={disabled || !floorId} onClick={open}>
      <LightbulbRegular />
      {t('related.lightingButton')}
    </button>
  );
}
