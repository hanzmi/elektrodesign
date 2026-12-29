import { dinProducts } from '@ed/catalog';
import type { PanelDevice } from '@ed/core';
import { modelEffect, setPanelDeviceModel } from '@ed/electrical';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { ProductPickerButton } from './ProductPickerButton';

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
  const loss = model?.technical?.powerLossW;
  const text = (v: string | number) => (typeof v === 'number' ? v.toLocaleString('cs-CZ') : v);
  return (
    <div className="field product-field" role="group" aria-label={t('dinProduct.label')}>
      <span className="product-label">{t('dinProduct.label')}</span>
      <strong data-testid="pd-product-name">
        {model
          ? [model.manufacturer, model.name].filter(Boolean).join(' ')
          : (pd.modelCode ?? t('dinProduct.none'))}
      </strong>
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
      <div className="row">
        <ProductPickerButton
          key={pd.id}
          place={`din/${pd.kind}`}
          testId="pd-product"
          title={t('picker.titleReplace', { label: pd.label || t(`panelDevice.kind.${pd.kind}`) })}
          limit={t('picker.limitKind', { kind: t(`panelDevice.kind.${pd.kind}`) })}
          disabled={pd.locked}
          current={pd.modelCode ?? null}
          accept={(r) => models.some((m) => m.code === r.code)}
          action={(r) => {
            const m = models.find((v) => v.code === r.code);
            if (!m) return null;
            const { changed, kept } = modelEffect(pd, m);
            const lines = [
              ...changed.map(({ key, from, to }) =>
                t(from === null ? 'picker.fill' : 'picker.change', {
                  name: t(`picker.fact.${key}`),
                  from: from === null ? '' : text(from),
                  to: text(to),
                }),
              ),
              ...kept.map(({ key, value }) =>
                t('picker.keep', { name: t(`picker.fact.${key}`), value: text(value) }),
              ),
            ];
            return {
              label: t(pd.modelCode ? 'picker.replace' : 'picker.assign', { label: pd.label }),
              reason: m.code === pd.modelCode ? t('picker.already') : undefined,
              effect: (
                <ul className="picker-effect" data-testid="picker-effect">
                  {lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  <li>{t('picker.linksKept')}</li>
                </ul>
              ),
              run: () => dispatch(setPanelDeviceModel({ id: pd.id, modelCode: m.code })),
            };
          }}
        >
          {t(pd.modelCode ? 'dinProduct.replace' : 'dinProduct.choose')}
        </ProductPickerButton>
        {pd.modelCode && (
          <Action
            small
            kind="quiet"
            disabled={pd.locked}
            data-testid="pd-product-clear"
            onClick={() => dispatch(setPanelDeviceModel({ id: pd.id, modelCode: null }))}
          >
            {t('dinProduct.clear')}
          </Action>
        )}
      </div>
    </div>
  );
}
