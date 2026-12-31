import { Field, Input } from '@fluentui/react-components';
import { LockClosedRegular } from '@fluentui/react-icons';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { keyPadInput } from '../editor/keyPadInput';
import { useProjectStore } from '../store';
import { type Bounds, formatNumber, outOf, parseNumber, splitUnit } from './number';

interface DraftProps extends Bounds {
  label: string;
  /** Jednotka, když není v závorce na konci popisku. */
  unit?: string | undefined;
  /** null = hodnota chybí. */
  value: number | null;
  /** Prázdné pole je chyba, ne chybějící hodnota. */
  required?: boolean | undefined;
  /** Jen celé číslo (počet, modul, adresa). */
  integer?: boolean | undefined;
  /** Rozpracovaný formulář: platná hodnota se předá při psaní, neplatná jako null. */
  live?: boolean | undefined;
  onCommit: (v: number | null) => void;
}

/**
 * Rozepsané číslo. Do modelu jde jen platná hodnota, kterou uživatel změnil, a jen jednou:
 * Enterem, nebo opuštěním pole. Neplatný text zůstane v poli i s vysvětlením, Escape vrátí původní.
 * Odmítne-li změnu příkaz, ukáže se jeho důvod u pole.
 */
function useNumberDraft(p: DraftProps) {
  const { t } = useTranslation();
  const unit = p.unit ?? splitUnit(p.label).unit;
  const shown = formatNumber(p.value);
  // rozepsaný text patří k hodnotě, nad kterou vznikl; změní-li ji Zpět nebo MCP, zahodí se
  const [draft, setDraft] = useState<{ text: string; over: string } | null>(null);
  const [failure, setError] = useState<string | null>(null);
  const start = useRef(p.value);
  const typed = (() => {
    if (!draft || draft.over === shown) return draft?.text ?? null;
    if (!p.live) return null;
    // živé pole: „2,“ nepřepisovat na „2“ a neplatný text nechat, i když se předala prázdná hodnota
    const now = parseNumber(draft.text, unit);
    return shown === '' || (now.ok && formatNumber(now.value) === shown) ? draft.text : null;
  })();
  const text = typed ?? shown;
  const error = typed === null ? null : failure;

  const check = (raw: string): { value: number | null } | { error: string } => {
    const r = parseNumber(raw, unit);
    if (!r.ok) return { error: t('field.bad') };
    if (r.value === null) return p.required ? { error: t('field.required') } : { value: null };
    if (p.integer && !Number.isInteger(r.value)) return { error: t('field.integer') };
    const broken = outOf(r.value, p);
    return broken
      ? {
          error: t(`field.${broken.key}`, {
            limit: `${broken.limit.toLocaleString('cs-CZ')}${unit ? ` ${unit}` : ''}`,
          }),
        }
      : { value: r.value };
  };
  /** Předá hodnotu a vrátí důvod, proč ji příkaz odmítl. */
  const send = (value: number | null) => {
    if (useProjectStore.getState().commandError) useProjectStore.setState({ commandError: null });
    p.onCommit(value);
    const refused = useProjectStore.getState().commandError;
    if (refused) useProjectStore.setState({ commandError: null });
    return refused;
  };
  const edit = (next: string) => {
    setDraft({ text: next, over: shown });
    if (!p.live) return;
    const r = check(next);
    setError('error' in r ? r.error : send(r.value));
    if ('error' in r) p.onCommit(null);
  };
  const commit = () => {
    if (typed === null) return;
    const r = check(typed);
    if ('error' in r) return setError(r.error);
    const refused = !p.live && r.value !== p.value ? send(r.value) : null;
    if (refused) return setError(refused);
    // pole dál ukazuje model; změnu, kterou modul nepřevzal, tedy neukáže
    setDraft(null);
    setError(null);
  };
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // samostatné pole Enterem uloží sebe, ne celý formulář kolem
      if (!p.live) e.preventDefault();
      return commit();
    }
    if (e.key === 'Escape' && typed !== null) {
      // první Escape vrací hodnotu, teprve další zavírá okno
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      setError(null);
      if (p.live) p.onCommit(start.current);
      return;
    }
    const next = keyPadInput(e);
    if (next !== undefined) edit(next);
  };
  return {
    text,
    error,
    edit,
    commit,
    keyDown,
    focus: () => {
      if (typed === null) start.current = p.value;
    },
  };
}

interface Extra {
  /** Popisek pro čtečku, když pole stojí v tabulce bez vlastního popisku. */
  ariaLabel?: string | undefined;
  testId?: string | undefined;
  /** Co znamená prázdné pole. */
  placeholder?: string | undefined;
  /** Proč hodnotu teď nejde měnit. Pole zůstane čitelné a jde z něj kopírovat. */
  locked?: string | undefined;
  /** Hodnota dopočítaná z jiných polí, nebo odhad bez doložení. */
  origin?: 'derived' | 'estimate' | undefined;
}
export type NumberFieldProps = DraftProps & Extra;

/** Popisek s jednotkou se přečte celý, i když je jednotka zobrazená až za hodnotou. */
const named = (p: NumberFieldProps) => p.ariaLabel ?? p.label;

export function QuantityField(p: NumberFieldProps) {
  const { t } = useTranslation();
  const d = useNumberDraft(p);
  const { name, unit = p.unit } = splitUnit(p.label);
  return (
    <Field
      {...(p.label
        ? {
            label: (
              <>
                {name}
                {p.origin && <span className="ui-origin"> {t(`field.${p.origin}`)}</span>}
              </>
            ),
          }
        : {})}
      size="small"
      className="field ui-field"
      {...(d.error
        ? { validationState: 'error' as const, validationMessage: d.error }
        : p.locked
          ? {
              validationState: 'none' as const,
              validationMessage: p.locked,
              validationMessageIcon: <LockClosedRegular aria-hidden />,
            }
          : {})}
    >
      <Input
        aria-label={named(p)}
        size="small"
        inputMode="decimal"
        value={d.text}
        readOnly={!!p.locked}
        placeholder={p.placeholder ?? (p.required ? '' : '—')}
        {...(unit ? { contentAfter: <span aria-hidden>{unit}</span> } : {})}
        {...(p.testId ? { 'data-testid': p.testId } : {})}
        onChange={(_, x) => d.edit(x.value)}
        onBlur={d.commit}
        onFocus={(e) => {
          d.focus();
          e.currentTarget.select();
        }}
        onKeyDown={p.locked ? undefined : d.keyDown}
      />
    </Field>
  );
}

/** Totéž pro formuláře s nativními poli: popisek nad polem, jednotka uvnitř vpravo. */
export function NumberInput(
  p: NumberFieldProps & {
    className?: string;
    placeholder?: string;
    list?: string;
    disabled?: boolean | undefined;
    onFocus?: () => void;
    inputRef?: RefObject<HTMLInputElement | null>;
  },
) {
  const d = useNumberDraft(p);
  const own = useRef<HTMLInputElement>(null);
  const ref = p.inputRef ?? own;
  // formulář s neplatným číslem se neodešle
  useEffect(() => ref.current?.setCustomValidity(d.error ?? ''), [d.error, ref]);
  const id = useId();
  const { name, unit = p.unit } = splitUnit(p.label);
  return (
    <span className="ui-number">
      {p.label && <label htmlFor={id}>{name}</label>}
      <span className="ui-number-box">
        <input
          id={id}
          ref={ref}
          required={p.required}
          disabled={p.disabled}
          list={p.list}
          aria-label={named(p)}
          aria-invalid={!!d.error}
          {...(d.error ? { 'aria-describedby': id + 'e' } : {})}
          inputMode="decimal"
          className={[p.className, unit && 'ui-number-unit'].filter(Boolean).join(' ')}
          placeholder={p.placeholder}
          value={d.text}
          readOnly={!!p.locked}
          title={p.locked}
          {...(p.testId ? { 'data-testid': p.testId } : {})}
          onChange={(e) => d.edit(e.target.value)}
          onBlur={d.commit}
          onFocus={() => {
            d.focus();
            p.onFocus?.();
          }}
          onKeyDown={p.locked ? undefined : d.keyDown}
        />
        {unit && <span aria-hidden>{unit}</span>}
      </span>
      {d.error && (
        <small id={id + 'e'} role="alert">
          {d.error}
        </small>
      )}
    </span>
  );
}

type InputProps = Omit<Parameters<typeof NumberInput>[0], 'value' | 'onCommit' | 'live'>;

/** Číslo rozepsaného formuláře, který drží hodnoty jako text; neplatný zápis = prázdno. */
export function DraftNumber({
  value,
  onChange,
  ...rest
}: InputProps & { value: string; onChange: (v: string) => void }) {
  return (
    <NumberInput
      {...rest}
      live
      value={value === '' ? null : Number(value)}
      onCommit={(v) => onChange(v === null ? '' : String(v))}
    />
  );
}

/** Číslo formuláře čteného přes FormData: pod `name` jde hodnota s tečkou, ne český zápis. */
export function FormNumber({
  name,
  defaultValue = null,
  ...rest
}: InputProps & { name: string; defaultValue?: number | null }) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <NumberInput {...rest} live value={value} onCommit={setValue} />
      <input type="hidden" name={name} value={value ?? ''} />
    </>
  );
}
