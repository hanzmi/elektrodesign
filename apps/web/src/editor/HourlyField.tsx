import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toNumber } from '../ui/number';

/** Řada čísel oddělených mezerou nebo středníkem, běžně 24 hodin. */
export function HourlyField(props: {
  label: string;
  values: number[] | null;
  testId: string;
  /** Kolik hodnot má řada mít. */
  count?: number;
  /** Jedno číslo platí pro celou řadu. */
  single?: boolean;
  onCommit: (v: number[] | null) => void;
}) {
  const { t } = useTranslation();
  const count = props.count ?? 24;
  const same = props.single && props.values && new Set(props.values).size === 1;
  const text =
    (same ? props.values!.slice(0, 1) : props.values)
      ?.map((v) => v.toLocaleString('cs-CZ', { useGrouping: false }))
      .join(' ') ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = (draft ?? text)
    .split(/[\s;]+/)
    .filter(Boolean)
    .map(toNumber);
  const ok =
    parsed.length === 0 ||
    ((parsed.length === count || (props.single && parsed.length === 1)) &&
      parsed.every((v) => Number.isFinite(v) && v >= 0));
  return (
    <label className="energy-hourly">
      {props.label}
      <textarea
        rows={2}
        value={draft ?? text}
        data-testid={props.testId}
        aria-invalid={!ok}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null || !ok) return;
          props.onCommit(
            !parsed.length
              ? null
              : parsed.length === 1
                ? new Array<number>(count).fill(parsed[0]!)
                : parsed,
          );
          setDraft(null);
        }}
      />
      {!ok && (
        <span className="error">{t('energy.hourlyError', { total: count, n: parsed.length })}</span>
      )}
    </label>
  );
}
