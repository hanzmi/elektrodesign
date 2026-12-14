import { type Floor, setConduitLayers } from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

export function ConduitLayers({ floor }: { floor: Floor }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const saved = floor.conduitLayers;
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <details className="conduit-layers" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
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
              thicknessMm: Number(data.get(k + '-thickness')),
              depthMm: Number(data.get(k + '-depth')),
            });
            const lower = read('floor'),
              upper = read('ceiling');
            if (lower.depthMm > lower.thicknessMm || upper.depthMm > upper.thicknessMm) {
              setError(true);
              return;
            }
            dispatch(setConduitLayers({ id: floor.id, floor: lower, ceiling: upper }));
            setError(false);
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
                  type="number"
                  min="0"
                  required
                  defaultValue={saved?.[k].thicknessMm ?? 0}
                />
              </label>
              <label>
                {t('layers.' + k + 'Depth')}
                <input
                  name={k + '-depth'}
                  type="number"
                  min="0"
                  required
                  defaultValue={saved?.[k].depthMm ?? 0}
                />
              </label>
            </fieldset>
          ))}
          <small>{t('layers.hint')}</small>
          {error && <strong role="alert">{t('layers.error')}</strong>}
          <button type="submit">{t('layers.save')}</button>
        </form>
      )}
    </details>
  );
}
