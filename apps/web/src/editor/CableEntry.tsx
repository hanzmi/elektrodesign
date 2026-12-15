import type { CableKind, Device, Id } from '@ed/core';
import { cableOf, setCableEntry } from '@ed/electrical';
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

/** Vedení jednoho kabelu (stropem / podlahou), nezávisle na ostatních kabelech prvku. */
export function CableEntrySelect(props: { deviceId: Id; kind: CableKind }) {
  const { t } = useTranslation();
  const { project, dispatch } = useProjectStore();
  const cable = cableOf(project, props.deviceId, props.kind);
  return (
    <select
      aria-label={t('entry.cable')}
      title={t('entry.cableHint')}
      data-testid={`cable-entry-${props.kind}`}
      value={cable?.entry ?? 'auto'}
      disabled={cable?.locked ?? false}
      onChange={(e) => {
        const v = e.target.value;
        dispatch(
          setCableEntry({
            deviceId: props.deviceId,
            kind: props.kind,
            entry: v === 'floorConduit' || v === 'ceilingConduit' ? v : null,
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
