import type { FoundationShape } from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import type { SlabTool } from './FoundationSlab';
import { NumberField, SelectField, TextField } from './fields';

export interface PlaceRow {
  name: string;
  shape: FoundationShape;
  value: number;
}
interface Props {
  /** Pojmenuje seznam a rozliší, který z nich právě kreslí. */
  id: string;
  title: string;
  rows: PlaceRow[];
  /** Popisek hodnoty; null = místo nemá hodnotu ani název. */
  valueLabel: string | null;
  min?: number;
  tool: SlabTool | null;
  setTool: (v: SlabTool | null) => void;
  onChange: (rows: PlaceRow[]) => void;
}

/** Místa v základech s jednou hodnotou: nakreslí se v plánu a upraví čísly. */
export function FoundationPlaces(props: Props) {
  const { id, title, rows, valueLabel, min = -50_000, tool, setTool, onChange } = props;
  const { t } = useTranslation();
  const [kind, setKind] = useState<'rect' | 'polygon'>('rect');
  const [d, set] = useState<Record<string, string>>({});
  const number = (k: string) => toNumber(d[k]?.trim() || 'x');
  const sizes = kind === 'rect' ? (['widthMm', 'lengthMm'] as const) : [];
  const ready =
    sizes.every((k) => number(k) > 0) &&
    (!valueLabel || (Number.isFinite(number('value')) && number('value') >= min));
  const active = tool?.list === id;
  const change = (i: number, c: Partial<PlaceRow>) =>
    onChange(rows.map((x, k) => (k === i ? { ...x, ...c } : x)));
  return (
    <details open={rows.length > 0 || active || undefined} data-testid={`places-${id}`}>
      <summary>
        {title}
        {rows.length > 0 && ` · ${rows.length}`}
      </summary>
      {rows.map((x, i) => (
        <div key={i} className="heat-fields" data-testid={`place-${id}`}>
          {valueLabel && (
            <TextField
              label={t('foundation.feature.name')}
              value={x.name}
              onCommit={(v) => change(i, { name: v.trim() })}
            />
          )}
          {valueLabel && (
            <NumberField
              label={valueLabel}
              min={min}
              value={x.value}
              testId={`place-${id}-value`}
              onCommit={(value) => change(i, { value })}
            />
          )}
          {x.shape.kind === 'rect' &&
            (['widthMm', 'lengthMm', 'x', 'y', 'rotationDeg'] as const).map((k) => (
              <NumberField
                key={k}
                label={t(`foundation.feature.${k}`)}
                min={k === 'x' || k === 'y' ? -1e6 : k === 'rotationDeg' ? -360 : 1}
                value={Math.round((x.shape as unknown as Record<string, number>)[k]! * 10) / 10}
                testId={`place-${id}-${k}`}
                onCommit={(v) => change(i, { shape: { ...x.shape, [k]: v } as FoundationShape })}
              />
            ))}
          <Action
            small
            kind="danger"
            data-testid={`place-${id}-remove`}
            onClick={() => onChange(rows.filter((_, k) => k !== i))}
          >
            {t('foundation.feature.remove')}
          </Action>
        </div>
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (active) return setTool(null);
          if (!ready) return;
          const row = {
            name: d['name']?.trim() ?? '',
            value: valueLabel ? number('value') : 0,
          };
          const [widthMm, lengthMm] = [number('widthMm'), number('lengthMm')];
          setTool({
            kind: kind === 'rect' ? 'point' : 'polygon',
            what: 'place',
            list: id,
            onDone: (points) => {
              const shape: FoundationShape =
                kind === 'rect'
                  ? { kind, ...points[0]!, widthMm, lengthMm, rotationDeg: 0 }
                  : { kind, points };
              onChange([...rows, { ...row, shape }]);
              set({});
            },
          });
        }}
      >
        <SelectField
          label={t('foundation.feature.shape')}
          value={kind}
          testId={`place-${id}-shape`}
          options={(['rect', 'polygon'] as const).map((k) => [k, t(`foundation.feature.${k}`)])}
          onChange={(v) => {
            setTool(null);
            setKind(v as 'rect' | 'polygon');
          }}
        />
        {[...(valueLabel ? ['name'] : []), ...sizes, ...(valueLabel ? ['value'] : [])].map((k) => (
          <label key={k}>
            {k === 'value' ? valueLabel : t(`foundation.feature.${k}`)}
            <input
              {...(k !== 'name' && { inputMode: 'decimal' as const })}
              value={d[k] ?? ''}
              data-testid={`place-${id}-new-${k}`}
              onChange={(e) => {
                if (active) setTool(null);
                set({ ...d, [k]: e.target.value });
              }}
            />
          </label>
        ))}
        <button disabled={!ready} aria-pressed={active} data-testid={`place-${id}-add`}>
          {t(active ? 'foundation.draw.stop' : 'foundation.feature.place')}
        </button>
        {active && (
          <p role="status" className="foundation-wide">
            {t(kind === 'rect' ? 'foundation.feature.placing' : 'foundation.outline.drawing')}
          </p>
        )}
      </form>
    </details>
  );
}
