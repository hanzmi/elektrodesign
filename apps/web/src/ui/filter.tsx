import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import './filter.css';

/** Malými písmeny a bez diakritiky, aby šlo hledat i „zasuvka“. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Všechna slova dotazu jsou v textu. */
export const matches = (query: string, ...parts: unknown[]) => {
  const text = plain(parts.filter(Boolean).join(' '));
  return plain(query)
    .split(/\s+/)
    .every((w) => text.includes(w));
};

/** Hledání, další filtry a počet zobrazených; stejné v Síti, Rozpočtu i Realizaci. */
export function FilterBar({
  label,
  hint,
  query,
  onQuery,
  testId,
  shown,
  total,
  children,
}: {
  label: string;
  hint: string;
  query: string;
  onQuery: (query: string) => void;
  testId?: string;
  shown: number;
  total: number;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="ui-filter" role="search">
      <label>
        {label}
        <input
          type="search"
          data-testid={testId}
          value={query}
          placeholder={hint}
          onChange={(e) => onQuery(e.target.value)}
        />
      </label>
      {children}
      <span className="ui-filter-count" role="status">
        {t('filter.shown', { n: shown, total })}
      </span>
    </div>
  );
}
