import { useEffect, useRef, useState } from 'react';

/**
 * Rozepsaná hodnota pole: potvrzuje se jen to, co uživatel od poslední synchronizace s modelem
 * změnil. Po Enteru přijde blur dřív, než efekt převezme novou hodnotu modelu; bez příznaku by
 * blur potvrdil zastaralý text a přepsal právě uloženou hodnotu.
 */
function useDraft(text: string) {
  const [v, setV] = useState(text);
  const dirty = useRef(false);
  useEffect(() => {
    dirty.current = false;
    setV(text);
  }, [text]);
  return {
    v,
    edit: (next: string) => {
      dirty.current = true;
      setV(next);
    },
    /** Vrátí rozepsaný text, pokud ho uživatel změnil (a příznak shodí), jinak null. */
    take: (): string | null => {
      if (!dirty.current) return null;
      dirty.current = false;
      return v;
    },
    reset: () => setV(text),
  };
}

export function NumberField(props: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  testId?: string;
}) {
  const draft = useDraft(String(props.value));
  const commit = () => {
    const v = draft.take();
    if (v === null) return;
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n) && n !== props.value) props.onCommit(n);
    // odmítnutou hodnotu vrátíme; přijatou přepíše efekt podle nové hodnoty modelu
    draft.reset();
  };
  return (
    <label>
      {props.label}
      <input
        inputMode="decimal"
        value={draft.v}
        data-testid={props.testId}
        onChange={(e) => draft.edit(e.target.value)}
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
  const draft = useDraft(props.value);
  const commit = () => {
    const v = draft.take();
    if (v !== null && v !== props.value) props.onCommit(v);
  };
  return (
    <label>
      {props.label}
      <input
        value={draft.v}
        data-testid={props.testId}
        onChange={(e) => draft.edit(e.target.value)}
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
  const draft = useDraft(text);
  const commit = () => {
    const v = draft.take();
    if (v === null) return;
    const trimmed = v.trim();
    const n = trimmed === '' ? null : Number(trimmed.replace(',', '.'));
    if ((n === null || Number.isFinite(n)) && n !== props.value) props.onCommit(n);
    draft.reset();
  };
  return (
    <label>
      {props.label}
      <input
        inputMode="decimal"
        value={draft.v}
        placeholder="—"
        data-testid={props.testId}
        onChange={(e) => draft.edit(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}
