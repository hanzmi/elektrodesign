import { useEffect, useState } from 'react';

export function NumberField(props: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  testId?: string;
}) {
  const [v, setV] = useState(String(props.value));
  useEffect(() => setV(String(props.value)), [props.value]);
  const commit = () => {
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n) && n !== props.value) props.onCommit(n);
    // odmítnutou hodnotu vrátíme; přijatou přepíše efekt podle nové hodnoty modelu
    setV(String(props.value));
  };
  return (
    <label>
      {props.label}
      <input
        inputMode="decimal"
        value={v}
        data-testid={props.testId}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  testId?: string;
}) {
  const [v, setV] = useState(props.value);
  useEffect(() => setV(props.value), [props.value]);
  const commit = () => v !== props.value && props.onCommit(v);
  return (
    <label>
      {props.label}
      <input
        value={v}
        data-testid={props.testId}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

export function SelectField(props: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  testId?: string;
}) {
  return (
    <label>
      {props.label}
      <select
        value={props.value}
        data-testid={props.testId}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Číslo, které smí chybět: prázdné pole = null (hodnota zatím nezadaná, nic se nevymýšlí). */
export function OptionalNumberField(props: {
  label: string;
  value: number | null;
  onCommit: (v: number | null) => void;
  testId?: string;
}) {
  const text = props.value === null ? '' : String(props.value);
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  const commit = () => {
    const trimmed = v.trim();
    const n = trimmed === '' ? null : Number(trimmed.replace(',', '.'));
    if (n === null || Number.isFinite(n)) {
      if (n !== props.value) props.onCommit(n);
    }
    setV(text);
  };
  return (
    <label>
      {props.label}
      <input
        inputMode="decimal"
        value={v}
        placeholder="—"
        data-testid={props.testId}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}
