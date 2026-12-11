import { removeProtection, saveProtection, zoneConflicts } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField, TextField } from './fields';

export function ProtectionPanel() {
  const { t } = useTranslation();
  const { project, floorId, dispatch, requestFocus } = useProjectStore();
  const zones = Object.values(project.protectionZones).filter((z) => z.floorId === floorId);
  return (
    <section className="protection-panel">
      <p>{t('protect.hint')}</p>
      {zones.map((z) => {
        const n = zoneConflicts(project, z).count;
        return (
          <fieldset key={z.id} data-testid="protected-area">
            <legend>{z.name}</legend>
            <TextField
              label={t('protect.name')}
              value={z.name}
              onCommit={(name) => dispatch(saveProtection({ ...z, name }))}
            />
            {(['x', 'y', 'widthMm', 'heightMm'] as const).map((key) => (
              <NumberField
                key={key}
                label={t('protect.' + key)}
                value={z[key]}
                onCommit={(v) => dispatch(saveProtection({ ...z, [key]: v }))}
              />
            ))}
            {n > 0 && <p role="status">{t('protect.conflicts', { n })}</p>}
            <button
              type="button"
              onClick={() =>
                requestFocus([
                  { x: z.x, y: z.y },
                  { x: z.x + z.widthMm, y: z.y + z.heightMm },
                ])
              }
            >
              {t('protect.show')}
            </button>
            <button type="button" onClick={() => dispatch(removeProtection({ id: z.id }))}>
              {t('action.delete')}
            </button>
          </fieldset>
        );
      })}
    </section>
  );
}
