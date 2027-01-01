import { DXF_UNITS, type DxfDrawing, type DxfUnit } from '@ed/import';
import { useTranslation } from 'react-i18next';

/** Jednotky výkresu DXF; undefined = měřítko podle naměřené čáry. */
export function DxfUnitSelect(props: {
  value: DxfUnit | undefined;
  onChange: (unit: DxfUnit) => void;
}) {
  const { t } = useTranslation();
  return (
    <label>
      {t('import.dxf.unit')}{' '}
      <select
        data-testid="import-dxf-unit"
        value={props.value ?? ''}
        onChange={(e) => props.onChange(e.target.value as DxfUnit)}
      >
        {!props.value && <option value="">{t('import.dxf.measured')}</option>}
        {(Object.keys(DXF_UNITS) as DxfUnit[]).map((u) => (
          <option key={u} value={u}>
            {t(`import.dxf.units.${u}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Co se z DXF nenačetlo nebo je odhad; uživatel to má vědět před převzetím. */
export function DxfNotes({ dxf }: { dxf: DxfDrawing }) {
  const { t } = useTranslation();
  const notes = [
    ...(dxf.unitGuessed ? [t('import.dxf.guessed')] : []),
    ...(dxf.external.length ? [t('import.dxf.external', { names: dxf.external.join(', ') })] : []),
    ...(dxf.farAway ? [t('import.dxf.farAway', { n: dxf.farAway })] : []),
    ...(dxf.unread.length
      ? [
          t('import.dxf.unread', {
            list: dxf.unread
              .slice(0, 6)
              .map((u) => `${u.type} ${u.count}×`)
              .join(', '),
          }),
        ]
      : []),
  ];
  if (notes.length === 0) return null;
  return (
    <ul className="import-warnings" data-testid="import-dxf-notes">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}
