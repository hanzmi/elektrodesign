import { ZONE_TARGETS } from '@ed/core';
import { useRoutingOptions } from './routing';
import { OptionalNumberField } from './fields';
import { removeProtection, saveProtection, zoneConflicts } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField, TextField } from './fields';
import { Action } from '../ui/controls';

export function ProtectionPanel() {
  const { t } = useTranslation();
  const { itemOf } = useRoutingOptions();
  const { zoneShape, setZoneShape, project, floorId, dispatch, requestFocus } = useProjectStore();
  const zones = Object.values(project.protectionZones).filter((z) => z.floorId === floorId);
  return (
    <section className="protection-panel">
      <label>
        {t('protect.shape')}{' '}
        <select
          data-testid="zone-shape"
          value={zoneShape}
          onChange={(e) => setZoneShape(e.target.value as typeof zoneShape)}
        >
          {(['rect', 'circle', 'polygon'] as const).map((v) => (
            <option key={v} value={v}>
              {t('protect.' + v)}
            </option>
          ))}
        </select>
      </label>
      <p>
        {t('protect.draw.' + zoneShape)} {t('protect.hint')}
      </p>
      {zones.map((z) => {
        const n = zoneConflicts(project, z, (c) => itemOf(c)?.category ?? '').count;
        return (
          <fieldset key={z.id} data-testid="protected-area">
            <legend>
              {z.name} · {t('protect.' + (z.shape ?? 'rect'))}
            </legend>
            <TextField
              label={t('protect.name')}
              value={z.name}
              onCommit={(name) => dispatch(saveProtection({ ...z, name }))}
            />
            {z.link ? (
              <>
                <p>
                  {t('equipment.linked')} · {z.widthMm} × {z.heightMm} mm
                </p>
                <NumberField
                  label={t('equipment.gap')}
                  value={z.link.gapMm}
                  onCommit={(gapMm) =>
                    dispatch(
                      saveProtection({ ...z, link: { equipmentId: z.link!.equipmentId, gapMm } }),
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...z };
                    delete next.link;
                    dispatch(saveProtection(next));
                  }}
                >
                  {t('equipment.detach')}
                </button>
              </>
            ) : (
              (['x', 'y', 'widthMm', 'heightMm'] as const)
                .filter((key) => z.shape !== 'circle' || key !== 'heightMm')
                .map((key) => (
                  <NumberField
                    key={key}
                    label={t(
                      'protect.' + (key === 'widthMm' && z.shape === 'circle' ? 'diameter' : key),
                    )}
                    value={z[key]}
                    onCommit={(v) =>
                      dispatch(
                        saveProtection({
                          ...z,
                          [key]: v,
                          ...(key === 'widthMm' && z.shape === 'circle'
                            ? {
                                heightMm: v,
                                x: z.x + (z.widthMm - v) / 2,
                                y: z.y + (z.heightMm - v) / 2,
                              }
                            : {}),
                        }),
                      )
                    }
                  />
                ))
            )}
            {(['fromMm', 'toMm'] as const).map((key) => (
              <OptionalNumberField
                key={key}
                label={t('protect.' + key)}
                value={z[key] ?? null}
                onCommit={(v) => {
                  const next = { ...z };
                  if (v === null) delete next[key];
                  else next[key] = v;
                  dispatch(saveProtection(next));
                }}
              />
            ))}
            <p>{t('protect.targets')}</p>
            {ZONE_TARGETS.map((k) => {
              const targets = z.targets ?? [...ZONE_TARGETS];
              const active = targets.includes(k);
              return (
                <label key={k} style={{ display: 'block' }}>
                  <input
                    type="checkbox"
                    checked={active}
                    disabled={active && targets.length === 1}
                    onChange={() =>
                      dispatch(
                        saveProtection({
                          ...z,
                          targets: active ? targets.filter((t) => t !== k) : [...targets, k],
                        }),
                      )
                    }
                  />
                  {t('protect.' + k)}
                </label>
              );
            })}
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
            <Action kind="danger" onClick={() => dispatch(removeProtection({ id: z.id }))}>
              {t('action.delete')}
            </Action>
          </fieldset>
        );
      })}
    </section>
  );
}
