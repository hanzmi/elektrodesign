import { type Id, placeIfcModel } from '@ed/core';
import {
  BUILDING_TABLES,
  diffBuilding,
  mergeBuilding,
  pickBuilding,
  placeIfc,
  withoutShape,
} from '@ed/geometry';
import { IfcError, type IfcImport, lostInIfc, readIfc } from '@ed/io';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { IfcExport } from './IfcExport';
import { IfcModelPanel } from './IfcModelPanel';
import './services.css';
import { Window } from '../ui/window';

/** Výměna stavby s jinými programy přes IFC: export, náhled rozdílů a převzetí vybraných. */
export function IfcDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const { project: p, dispatch, batch } = useProjectStore();
  const [file, setFile] = useState<(IfcImport & { name: string; bytes: Uint8Array }) | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<Id>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const diff = useMemo(() => file && diffBuilding(p, file.data), [p, file]);
  const lost = useMemo(() => lostInIfc(p), [p]);
  const chosen =
    diff?.changes.filter((c) => c.state !== 'locked' && !skipped.has(c.id)).map((c) => c.id) ?? [];

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setFile(null);
    setSkipped(new Set());
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setFile({ ...readIfc(new TextDecoder().decode(bytes)), name: f.name, bytes });
    } catch (e) {
      setError(t(`ifc.error.${e instanceof IfcError ? e.code : 'format'}`));
    }
  };
  const toggle = (ids: Id[], on: boolean) => {
    const next = new Set(skipped);
    for (const id of ids)
      if (on) next.delete(id);
      else next.add(id);
    setSkipped(next);
  };
  const apply = () => {
    if (!file) return;
    const merge = mergeBuilding(pickBuilding(file.data, new Set(chosen), p));
    // model vložený dřív než podlaží měl polohu jen odhadnutou, podlaží ji určí přesně
    const fits = p.ifcModel?.name === file.name && !file.data.floors.some((f) => p.floors[f.id]);
    const floors = file.data.floors.filter((f) => chosen.includes(f.id));
    if (!fits || !floors.length) return dispatch(merge);
    const next = { ...p, floors: Object.fromEntries(floors.map((f) => [f.id, f])) };
    const box = { min: [0, 0, 0], max: [0, 0, 0] };
    const { xMm, yMm, zMm, rotationDeg } = placeIfc(next, floors, box);
    batch([merge, placeIfcModel({ xMm, yMm, zMm, rotationDeg })], t('ifc.title'));
  };
  return (
    <Window className="services" label={t('ifc.title')} kind="live" onClose={onClose}>
      <h4>{t('ifc.export')}</h4>
      <p>{t('ifc.carried')}</p>
      {lost.length > 0 && (
        <p data-testid="ifc-lost-export">
          {t('ifc.notCarried', {
            list: lost.map((l) => `${t('ifc.group.' + l.group)} (${l.count})`).join(', '),
          })}
        </p>
      )}
      {p.plot && <p>{t('houseModel.omitted.plot')}</p>}
      {withoutShape(p).map((x) => (
        <p key={x.kind} data-testid="ifc-no-shape">
          {t('houseModel.omitted.shape.' + x.kind, { n: x.n })}
        </p>
      ))}
      <IfcExport />

      <h4>{t('ifc.import')}</h4>
      <button data-testid="ifc-open" onClick={() => input.current?.click()}>
        {t('ifc.choose')}
      </button>
      <input
        ref={input}
        type="file"
        accept=".ifc"
        hidden
        data-testid="ifc-input"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && (
        <p className="error" role="alert" data-testid="ifc-error">
          {error}
        </p>
      )}
      {file && diff && (
        <>
          <p data-testid="ifc-summary">
            {t('ifc.summary', {
              name: file.name,
              schema: file.schema,
              changes: diff.changes.length,
              same: diff.same,
            })}
          </p>
          {BUILDING_TABLES.map((table) => {
            const rows = diff.changes.filter((c) => c.table === table);
            const free = rows.filter((c) => c.state !== 'locked').map((c) => c.id);
            if (!rows.length) return null;
            return (
              <details key={table} data-testid={`ifc-${table}`}>
                <summary>
                  <input
                    type="checkbox"
                    aria-label={t('ifc.table.' + table)}
                    disabled={!free.length}
                    checked={free.length > 0 && free.every((id) => !skipped.has(id))}
                    onChange={(e) => toggle(free, e.target.checked)}
                  />{' '}
                  {t('ifc.table.' + table)}:{' '}
                  {(['new', 'changed', 'locked'] as const)
                    .map((s) => [s, rows.filter((c) => c.state === s).length] as const)
                    .filter(([, n]) => n)
                    .map(([s, n]) => t('ifc.state.' + s, { n }))
                    .join(', ')}
                </summary>
                <ul className="ifc-rows">
                  {rows.map((c) => (
                    <li key={c.id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          disabled={c.state === 'locked'}
                          checked={c.state !== 'locked' && !skipped.has(c.id)}
                          onChange={(e) => toggle([c.id], e.target.checked)}
                        />
                        {c.name || t('ifc.unnamed')} – {t('ifc.one.' + c.state)}
                      </label>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
          {diff.missing.length > 0 && (
            <p data-testid="ifc-missing">{t('ifc.missing', { n: diff.missing.length })}</p>
          )}
          {file.lost.length > 0 && (
            <>
              <h4>{t('ifc.lost')}</h4>
              <ul data-testid="ifc-lost">
                {file.lost.map((l) => (
                  <li key={l.type + l.reason}>
                    {l.type} × {l.count}: {t('ifc.reason.' + l.reason)}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            className="primary"
            data-testid="ifc-apply"
            disabled={!chosen.length}
            onClick={apply}
          >
            {t('ifc.apply', { n: chosen.length })}
          </button>
        </>
      )}
      <IfcModelPanel
        key={file?.name ?? ''}
        file={file && { name: file.name, bytes: file.bytes, floors: file.data.floors }}
      />
      <p className="hint">{t('ifc.scope')}</p>
    </Window>
  );
}
