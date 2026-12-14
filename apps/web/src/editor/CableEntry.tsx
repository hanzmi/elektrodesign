import type { Device } from '@ed/core';
import { frameFeed, updateDevice } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

export function CableEntry({ device }: { device: Device }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const entry = useProjectStore((s) => frameFeed(s.project, device.id).entry);
  return (
    <select
      aria-label={t('entry.title')}
      title={t('entry.info')}
      value={entry ?? 'auto'}
      onChange={(e) => {
        const v = e.target.value;
        dispatch(
          updateDevice({
            id: device.id,
            cableEntry: v === 'floorConduit' || v === 'ceilingConduit' ? v : null,
          }),
        );
      }}
    >
      {(['auto', 'ceilingConduit', 'floorConduit'] as const).map((v) => (
        <option key={v} value={v}>
          {t(`entry.${v}`)}
        </option>
      ))}
    </select>
  );
}
