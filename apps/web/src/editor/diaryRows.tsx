import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ids } from '../store';
import { Action } from '../ui/controls';

/** Seznam řádků s přidáním a odebráním; v deníku a na kartě stavby. */
export function Rows<T extends { id: string }>({
  label,
  add,
  items,
  blank,
  onChange,
  children,
}: {
  label: string;
  add: string;
  items: readonly T[];
  blank: () => Omit<T, 'id'>;
  onChange: (items: T[]) => void;
  children: (item: T, set: (c: Partial<T>) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="diary-rows" role="group" aria-label={label}>
      <strong>{label}</strong>
      {items.map((item) => (
        <div key={item.id} className="diary-line">
          {children(item, (c) =>
            onChange(items.map((x) => (x.id === item.id ? { ...x, ...c } : x))),
          )}
          <Action
            kind="danger"
            small
            onClick={() => onChange(items.filter((x) => x.id !== item.id))}
          >
            {t('action.delete')}
          </Action>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, { ...blank(), id: ids.next() } as unknown as T])}
      >
        {add}
      </button>
    </div>
  );
}

export function Text({
  label,
  value,
  onChange,
  wide,
  ...rest
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  wide?: boolean;
  type?: 'text' | 'date' | 'time';
  list?: string;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <label className={wide ? 'wide' : undefined}>
      {label}
      <input maxLength={300} {...rest} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Číslo zapsané česky; prázdné pole je null, nečitelný text se nahlásí. */
export function Num({
  label,
  value,
  onChange,
  max = 1e9,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input
        key={value ?? ''}
        inputMode="decimal"
        defaultValue={value === null ? '' : String(value).replace('.', ',')}
        onBlur={(e) => {
          const raw = e.target.value.replace(/\s/g, '').replace(',', '.');
          const n = raw === '' ? null : Number(raw);
          if (n === null || (Number.isFinite(n) && n >= 0 && n <= max)) onChange(n);
          else e.target.value = value === null ? '' : String(value).replace('.', ',');
        }}
      />
    </label>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Check({
  label,
  checked,
  onChange,
  required,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  required?: boolean;
}) {
  return (
    <label className="diary-check">
      <input
        type="checkbox"
        checked={checked}
        required={required}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
