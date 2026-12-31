import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { NumberField, TextField } from './fields';

/** Krátká tabulka hodnot z podkladů: úprava v buňkách, smazání a řádek pro přidání. */
export function EditTable<T extends object>(props: {
  columns: readonly { key: keyof T & string; label: string; text?: true }[];
  rows: readonly T[];
  testId: string;
  addLabel: string;
  onChange: (rows: T[]) => void;
}) {
  const { t } = useTranslation();
  const { columns, rows, testId } = props;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const values = columns.map((c) => {
    const raw = (draft[c.key] ?? '').trim();
    return c.text ? raw : raw ? toNumber(raw) : NaN;
  });
  const ready = values.every((v) => (typeof v === 'string' ? v !== '' : Number.isFinite(v)));
  return (
    <>
      {rows.length > 0 && (
        <table className="ui-table" data-testid={testId}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const change = (key: string, v: unknown) =>
                props.onChange(rows.map((x, k) => (k === i ? { ...x, [key]: v } : x)));
              return (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.text ? 'wide' : ''}>
                      {c.text ? (
                        <TextField
                          label=""
                          ariaLabel={`${c.label} ${i + 1}`}
                          value={String(row[c.key])}
                          onCommit={(v) => v.trim() && change(c.key, v.trim())}
                        />
                      ) : (
                        <NumberField
                          label=""
                          ariaLabel={`${c.label} ${i + 1}`}
                          value={Number(row[c.key])}
                          onCommit={(v) => change(c.key, v)}
                        />
                      )}
                    </td>
                  ))}
                  <td>
                    <Action
                      kind="danger"
                      small
                      onClick={() => props.onChange(rows.filter((_, k) => k !== i))}
                    >
                      {t('action.delete')}
                    </Action>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          props.onChange([
            ...rows,
            Object.fromEntries(columns.map((c, i) => [c.key, values[i]])) as T,
          ]);
          setDraft({});
        }}
      >
        {columns.map((c) => (
          <label key={c.key}>
            {c.label}
            <input
              {...(c.text ? {} : { inputMode: 'decimal' as const })}
              value={draft[c.key] ?? ''}
              data-testid={`${testId}-new-${c.key}`}
              onChange={(e) => setDraft({ ...draft, [c.key]: e.target.value })}
            />
          </label>
        ))}
        <button disabled={!ready} data-testid={`${testId}-add`}>
          {props.addLabel}
        </button>
      </form>
    </>
  );
}
