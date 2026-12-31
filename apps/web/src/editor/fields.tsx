import { Field, Input, Select } from '@fluentui/react-components';
import { useEffect, useId, useRef, useState } from 'react';
import { type NumberFieldProps, QuantityField } from '../ui/number-field';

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

/** data-testid jen když je zadané (exactOptionalPropertyTypes nepřipustí undefined). */
const testId = (id: string | undefined) => (id ? { 'data-testid': id } : {});

type Shared = Omit<NumberFieldProps, 'value' | 'onCommit' | 'required'>;

/** Číslo, které musí být vyplněné. */
export function NumberField({
  value,
  onCommit,
  ...rest
}: Shared & { value: number | null; onCommit: (v: number) => void }) {
  return (
    <QuantityField
      {...rest}
      required
      value={value}
      onCommit={(v) => {
        if (v !== null) onCommit(v);
      }}
    />
  );
}

export function TextField(props: {
  label: string;
  /** Popisek pro čtečku, když pole stojí v tabulce bez vlastního popisku. */
  ariaLabel?: string;
  value: string;
  onCommit: (v: string) => void;
  testId?: string;
  placeholder?: string | undefined;
  /** Nabídnuté hodnoty; napsat jde i jiná. */
  suggestions?: readonly string[];
}) {
  const listId = useId();
  const draft = useDraft(props.value);
  const commit = () => {
    const v = draft.take();
    if (v !== null && v !== props.value) props.onCommit(v);
  };
  return (
    <Field {...(props.label ? { label: props.label } : {})} size="small" className="field">
      <Input
        {...(props.ariaLabel ? { 'aria-label': props.ariaLabel } : {})}
        size="small"
        value={draft.v}
        {...testId(props.testId)}
        {...(props.placeholder ? { placeholder: props.placeholder } : {})}
        {...(props.suggestions ? { list: listId } : {})}
        onChange={(_, d) => draft.edit(d.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape' && draft.take() !== null) {
            e.preventDefault();
            e.stopPropagation();
            draft.reset();
          }
        }}
      />
    </Field>
  );
}

export function SelectField(props: {
  label: string;
  /** Popisek pro čtečku, když pole stojí v tabulce bez vlastního popisku. */
  ariaLabel?: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  testId?: string;
}) {
  return (
    <Field {...(props.label ? { label: props.label } : {})} size="small" className="field">
      <Select
        {...(props.ariaLabel ? { 'aria-label': props.ariaLabel } : {})}
        size="small"
        value={props.value}
        {...testId(props.testId)}
        onChange={(_, d) => props.onChange(d.value)}
      >
        {props.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Číslo, které smí chybět: prázdné pole = null (hodnota zatím nezadaná, nic se nevymýšlí). */
export function OptionalNumberField(
  props: Shared & { value: number | null; onCommit: (v: number | null) => void },
) {
  return <QuantityField {...props} />;
}
