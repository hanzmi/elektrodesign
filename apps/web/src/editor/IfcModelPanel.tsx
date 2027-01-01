import { type Floor, placeIfcModel, removeIfcModel, setIfcModel } from '@ed/core';
import { placeIfc } from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { meshFromIfc } from '../import/ifc-mesh';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';

const FIELDS = ['xMm', 'yMm', 'zMm', 'rotationDeg'] as const;

/** Celý model z IFC jako podklad ve 3D: vložení z otevřeného souboru, poloha a odebrání. */
export function IfcModelPanel({
  file,
}: {
  file: { name: string; bytes: Uint8Array; floors: readonly Floor[] } | null;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch, addAsset } = useProjectStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guessed, setGuessed] = useState(false);
  const model = p.ifcModel;
  if (!file && !model) return null;

  const insert = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const r = await meshFromIfc(file.bytes);
    setBusy(false);
    if ('error' in r) return setError(t(`ifc.model.error.${r.error}`));
    const assetId = `ifc/${crypto.randomUUID()}.mesh`;
    // projekt se za dobu převodu mohl změnit
    const { exact, ...place } = placeIfc(useProjectStore.getState().project, file.floors, r);
    addAsset(assetId, r.bytes);
    dispatch(setIfcModel({ name: file.name, assetId, ...place }));
    setGuessed(!exact);
  };
  return (
    <section data-testid="ifc-model">
      <h4>{t('ifc.model.title')}</h4>
      <p>{t('ifc.model.about')}</p>
      {file && (
        <button data-testid="ifc-model-insert" disabled={busy} onClick={() => void insert()}>
          {t(busy ? 'ifc.model.busy' : model ? 'ifc.model.replace' : 'ifc.model.insert')}
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {model && (
        <>
          <p data-testid="ifc-model-name">{t('ifc.model.inserted', { name: model.name })}</p>
          {guessed && <p>{t('ifc.model.guessed')}</p>}
          <div className="row">
            {FIELDS.map((f) => (
              <label key={f}>
                {t(`ifc.model.${f}`)}{' '}
                <NumberInput
                  required
                  label=""
                  ariaLabel={t(`ifc.model.${f}`)}
                  testId={`ifc-model-${f}`}
                  value={Math.round(model[f] * 100) / 100}
                  onCommit={(v) => v !== null && dispatch(placeIfcModel({ [f]: v }))}
                />
              </label>
            ))}
            <button data-testid="ifc-model-remove" onClick={() => dispatch(removeIfcModel({}))}>
              {t('ifc.model.remove')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
