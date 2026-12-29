import { panelAccessories } from '@ed/catalog';
import type { Id } from '@ed/core';
import { setPanelAccessory } from '@ed/electrical';
import { Button } from '@fluentui/react-components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField } from './fields';
import { ProductPickerButton } from './ProductPickerButton';

/** Příslušenství rozvaděče s počty kusů: hřebeny, bloky, svorky, záslepky, kanály a dutinky. */
export function PanelAccessories({ panelId }: { panelId: Id }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const panel = useProjectStore((s) => s.project.panels[panelId]);
  const catalogItems = useProjectStore((s) => s.project.catalogItems);
  const products = useMemo(() => panelAccessories({ catalogItems }), [catalogItems]);
  if (!panel) return null;
  const used = panel.accessories ?? {};
  const set = (code: string, qty: number | null) =>
    dispatch(setPanelAccessory({ panelId, code, qty }));
  return (
    <fieldset data-testid="panel-accessories" disabled={panel.locked}>
      <legend>{t('accessory.title')}</legend>
      {Object.entries(used).map(([code, qty]) => {
        const v = products.get(code);
        return (
          <div key={code} data-testid="panel-accessory">
            <OptionalNumberField
              label={v ? `${v.manufacturer ?? ''} ${v.name}`.trim() : code}
              value={qty}
              testId={`accessory-qty-${code}`}
              onCommit={(n) => set(code, n)}
            />
            <p className="meta">
              {t('accessory.info', { code: v?.orderCode ?? code })}
              {v?.packQty ? ' · ' + t('accessory.pack', { n: v.packQty }) : ''}{' '}
              {v?.datasheetUrl && (
                <a href={v.datasheetUrl} target="_blank" rel="noreferrer">
                  {t('dinProduct.datasheet')}
                </a>
              )}{' '}
              <Button
                size="small"
                appearance="subtle"
                aria-label={t('accessory.remove', { name: v?.name ?? code })}
                onClick={() => set(code, null)}
              >
                {t('action.delete')}
              </Button>
            </p>
          </div>
        );
      })}
      <ProductPickerButton
        place="accessory"
        testId="accessory-add"
        title={t('accessory.add')}
        limit={t('picker.limitAccessory')}
        disabled={panel.locked}
        accept={(r) => r.catalog === 'accessory'}
        action={(r) => ({
          label: t('picker.insertDin', { panel: panel.label || '?' }),
          reason: Object.hasOwn(used, r.code) ? t('picker.accessoryUsed') : undefined,
          effect: <p className="hint">{t('picker.accessoryEffect')}</p>,
          run: () => set(r.code, 1),
        })}
      >
        {t('accessory.open')}
      </ProductPickerButton>
    </fieldset>
  );
}
