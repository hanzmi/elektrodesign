import { type DinProduct, dinProducts } from '@ed/catalog';
import type { PanelDevice } from '@ed/core';
import { setPanelDeviceModel } from '@ed/electrical';
import { Field, Select } from '@fluentui/react-components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

/** Výrobek nemění žádnou už zadanou hodnotu přístroje. */
const keeps = (pd: PanelDevice, m: DinProduct) =>
  Object.entries(m.parameters).every(([k, v]) => {
    const own = pd[k as keyof typeof m.parameters];
    return v == null || own == null || own === v;
  });

/** Konkrétní výrobek přístroje v rozvaděči: výběr, objednací číslo a údaje z technického listu. */
export function ProductField({ pd }: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const catalogItems = useProjectStore((s) => s.project.catalogItems);
  const models = useMemo(
    () => dinProducts({ catalogItems }).filter((m) => m.kind === pd.kind),
    [catalogItems, pd.kind],
  );
  const model = models.find((m) => m.code === pd.modelCode);
  if (!models.length && !pd.modelCode) return null;
  const groups = [
    ['match', models.filter((m) => m === model || keeps(pd, m))],
    ['other', models.filter((m) => m !== model && !keeps(pd, m))],
  ] as const;
  const loss = model?.technical?.powerLossW;
  return (
    <>
      <Field label={t('dinProduct.label')} size="small" className="field">
        <Select
          size="small"
          value={pd.modelCode ?? ''}
          disabled={pd.locked}
          data-testid="pd-product"
          onChange={(_, d) =>
            dispatch(setPanelDeviceModel({ id: pd.id, modelCode: d.value || null }))
          }
        >
          <option value="">{t('dinProduct.none')}</option>
          {pd.modelCode && !model && <option value={pd.modelCode}>{pd.modelCode}</option>}
          {groups.map(
            ([key, list]) =>
              list.length > 0 && (
                <optgroup key={key} label={t(`dinProduct.${key}`)}>
                  {list.map((m) => (
                    <option key={m.code} value={m.code}>
                      {[m.manufacturer, m.name].filter(Boolean).join(' ')}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </Select>
      </Field>
      {pd.modelCode && (
        <p className="meta" data-testid="pd-product-info">
          {t('dinProduct.model', { code: model?.orderCode ?? pd.modelCode })}
          {model &&
            ' · ' +
              (loss == null
                ? t('dinProduct.lossUnknown')
                : t('dinProduct.loss', { w: loss.toLocaleString('cs-CZ') }))}{' '}
          {model?.datasheetUrl && (
            <a href={model.datasheetUrl} target="_blank" rel="noreferrer">
              {t('dinProduct.datasheet')}
            </a>
          )}
        </p>
      )}
    </>
  );
}
