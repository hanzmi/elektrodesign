import { type Floor, setConduitLayers } from '@ed/core';
import { keyPadInput } from './keyPadInput';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { formatNumber, toNumber } from '../ui/number';
import './conduit-layers.css';

const millimeters = {
  inputMode: 'decimal',
  pattern: '[0-9]+([.,][0-9]+)?',
  required: true,
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => e.currentTarget.select(),
  onKeyDown: keyPadInput,
} as const;

export function ConduitLayers({ floor }: { floor: Floor }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const saved = floor.conduitLayers;
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="conduit-layers"
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        setError(undefined);
      }}
    >
      <summary>
        {t('layers.title')} ·{' '}
        {t('layers.info', { a: saved?.floor.depthMm ?? 0, b: saved?.ceiling.depthMm ?? 0 })}
      </summary>
      {open && (
        <form
          key={JSON.stringify(saved)}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const read = (k: string) => ({
              thicknessMm: toNumber(String(data.get(k + '-thickness'))),
              depthMm: toNumber(String(data.get(k + '-depth'))),
            });
            const lower = read('floor'),
              upper = read('ceiling');
            for (const [name, layer] of [
              ['floor', lower],
              ['ceiling', upper],
            ] as const) {
              if (Number.isFinite(layer.thicknessMm) && layer.depthMm <= layer.thicknessMm)
                continue;
              setError(name);
              e.currentTarget
                .querySelector<HTMLInputElement>(`[name="${name}-thickness"]`)
                ?.focus();
              return;
            }
            dispatch(setConduitLayers({ id: floor.id, floor: lower, ceiling: upper }));
            setError(undefined);
            setOpen(false);
          }}
        >
          {(['floor', 'ceiling'] as const).map((k) => (
            <fieldset key={k}>
              <legend>{t('layers.' + k)}</legend>
              <label>
                {t('layers.thickness')}
                <input
                  name={k + '-thickness'}
                  {...millimeters}
                  defaultValue={formatNumber(saved?.[k].thicknessMm ?? 0)}
                />
              </label>
              <label>
                {t('layers.' + k + 'Depth')}
                <input
                  name={k + '-depth'}
                  {...millimeters}
                  defaultValue={formatNumber(saved?.[k].depthMm ?? 0)}
                />
              </label>
            </fieldset>
          ))}
          <small>{t('layers.hint')}</small>
          {error && (
            <strong role="alert">
              {t('layers.' + error)} – {t('layers.error')}
            </strong>
          )}
          <button type="submit">{t('layers.save')}</button>
        </form>
      )}
    </details>
  );
}
