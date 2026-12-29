import { LightbulbRegular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { openLighting } from '../navigate';
import { useProjectStore } from '../store';

export function Lighting({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  return (
    <button type="button" disabled={disabled || !floorId} onClick={openLighting}>
      <LightbulbRegular />
      {t('related.lightingButton')}
    </button>
  );
}
