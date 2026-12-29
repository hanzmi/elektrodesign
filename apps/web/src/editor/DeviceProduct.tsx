import type { Id } from '@ed/core';
import { isSwappable, planDeviceSwap, sameUse } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { ProductChange } from './ProductChange';
import { ProductPickerButton } from './ProductPickerButton';

/** Výměna výrobku použitého prvku; poloha, zapojení a vlastní hodnoty zůstanou. */
export function DeviceProduct({ deviceId }: { deviceId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { catalog, byCode } = useCatalog();
  const itemOf = (code: string) => byCode.get(code) ?? null;
  const d = p.devices[deviceId];
  const own = d ? itemOf(d.catalogCode) : null;
  if (!d || !own || !isSwappable(own)) return null;
  const items = new Map(catalog.items.map((i) => [i.code, i]));
  return (
    <ProductPickerButton
      key={d.id}
      place={`device/${own.category}/${own.led?.role ?? ''}`}
      testId="device-product"
      title={t('picker.titleReplace', { label: d.label || own.name })}
      limit={t('picker.limitKind', { kind: t(`catalog.category.${own.category}`) })}
      disabled={d.locked}
      current={d.catalogCode}
      accept={(r) => {
        const item = items.get(r.code);
        return r.code === own.code || (!!item && sameUse(own, item));
      }}
      action={(r) => {
        const { refusal, command, kept } = planDeviceSwap(p, itemOf, d.id, r.code);
        return {
          label: t('picker.replaceDevice'),
          reason: refusal ? t(`picker.refusal.${refusal}`) : undefined,
          effect: !refusal && (
            <ProductChange
              code={d.catalogCode}
              next={r}
              kept={[
                t('picker.deviceKept'),
                ...(kept.length
                  ? [
                      t('picker.ownKept', {
                        list: kept.map((k) => t(`picker.own.${k}`)).join(', '),
                      }),
                    ]
                  : []),
              ]}
            />
          ),
          run: () => command && dispatch(command),
        };
      }}
    >
      {t('picker.openDevice')}
    </ProductPickerButton>
  );
}
