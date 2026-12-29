import {
  ArrowLeftRegular,
  DismissRegular,
  FilterDismissRegular,
  StarFilled,
  StarRegular,
} from '@fluentui/react-icons';
import {
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { addRecent, toggleFavorite, useCatalogPrefs } from '../catalogPrefs';
import {
  EMPTY_PICK,
  NO_QUERY,
  type PickerQuery,
  type PickerRow,
  isFiltered,
  keepPick,
  pickRows,
  pickerRows,
  productFacts,
  usePickerMemory,
} from '../productPicker';
import { useProjectStore } from '../store';
import { Action, IconAction, Switcher } from '../ui/controls';
import { Window } from '../ui/window';

export interface ProductAction {
  /** Vložit, Vybrat nebo Nahradit a k tomu cíl. */
  label: string;
  /** Proč tuto položku použít nejde. */
  reason?: string | undefined;
  /** Co se použitím změní a co zůstane. */
  effect?: ReactNode;
  run: () => void;
}
export interface ProductPickerProps {
  /** Místo, odkud se výběr otevírá; pro každé se pamatuje hledání a posun. */
  place: string;
  title: string;
  /** Omezení, se kterým se výběr otevřel, a jeho popis. */
  accept?: (row: PickerRow) => boolean;
  limit?: string;
  /** Kód položky, která je právě použitá. */
  current?: string | null;
  action: (row: PickerRow) => ProductAction | null;
  onClose: () => void;
}

/** Kolik řádků přibude při doposouvání dlouhého seznamu. */
const PAGE = 60;

/** Společný výběr výrobku: hledání, filtry, údaje a použití na místě, odkud se otevřel. */
export function ProductPicker(props: ProductPickerProps) {
  const { t } = useTranslation();
  const { place, accept, action, onClose } = props;
  const { catalog } = useCatalog();
  const project = useProjectStore((s) => s.project);
  const library = useProjectStore((s) => s.library);
  const { favorites, recent } = useCatalogPrefs();
  const kept = usePickerMemory((s) => s[place]) ?? EMPTY_PICK;
  const [shown, setShown] = useState(PAGE);
  /** Na úzké obrazovce je vidět buď seznam, nebo údaje výrobku. */
  const [detail, setDetail] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // okno samo vybere první tlačítko v záhlaví
  useLayoutEffect(() => input.current?.focus(), []);

  const all = useMemo(
    () =>
      pickerRows(project, catalog.items, library, (group) => t(group))
        .filter((r) => !accept || accept(r))
        .sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true })),
    // omezení se během otevřeného výběru nemění
    [project.catalogItems, catalog.items, library],
  );
  const { search, group, manufacturer, nature, only } = kept;
  const rows = useMemo(
    () => pickRows(all, { search, group, manufacturer, nature, only }, { favorites, recent }),
    // hned při psaní: šipka by jinak vybrala řádek ze seznamu, který vzápětí zmizí
    [all, search, group, manufacturer, nature, only, favorites, recent],
  );
  const selectedAt = rows.findIndex((r) => r.code === (kept.selected ?? props.current));
  const selected = rows[selectedAt];
  const use = selected && action(selected);

  // návrat na stejné místo seznamu; předtím vykreslí dost řádků
  const [start] = useState(kept.scroll);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !start) return;
    el.scrollTop = start;
    if (el.scrollTop < start - 1 && shown < rows.length) setShown((n) => n + PAGE);
  }, [shown]);

  const filter = (patch: Partial<PickerQuery>) => {
    keepPick(place, { ...patch, scroll: 0 });
    setShown(PAGE);
    if (list.current) list.current.scrollTop = 0;
  };
  const run = () => {
    if (!selected || !use || use.reason) return;
    addRecent(selected.code);
    use.run();
    onClose();
  };
  const move = (to: number) => {
    const at = Math.max(0, Math.min(rows.length - 1, to));
    const row = rows[at];
    if (!row) return;
    keepPick(place, { selected: row.code });
    if (at >= shown) flushSync(() => setShown(at + PAGE));
    list.current?.querySelector<HTMLElement>(`[data-code="${CSS.escape(row.code)}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) move((selectedAt < 0 ? -1 : selectedAt) + step);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(rows.length - 1);
    else if (e.key === 'Enter') run();
    else return;
    e.preventDefault();
  };

  const names = (key: 'group' | 'manufacturer', label: (v: string) => string) =>
    [...new Set(all.map((r) => r[key]).filter((v): v is string => !!v))]
      .map((v) => [v, label(v)] as const)
      .sort((a, b) => a[1].localeCompare(b[1], 'cs'));
  const groups = useMemo(() => names('group', (v) => t(v)), [all, t]);
  const makers = useMemo(() => names('manufacturer', (v) => v), [all]);
  const price = (r: PickerRow) =>
    r.priceCzk === null
      ? t('picker.noPrice')
      : t('picker.price', { price: r.priceCzk.toLocaleString('cs-CZ'), unit: r.unit });
  const active: [string, Partial<PickerQuery>][] = [
    ...(search.trim() ? [[t('picker.chip.search', { text: search.trim() }), { search: '' }]] : []),
    ...(group ? [[t(group), { group: '' }]] : []),
    ...(manufacturer ? [[manufacturer, { manufacturer: '' }]] : []),
    ...(nature ? [[t(`picker.nature.${nature}`), { nature: '' }]] : []),
    ...(only !== 'all' ? [[t(`picker.only.${only}`), { only: 'all' }]] : []),
  ] as [string, Partial<PickerQuery>][];

  return (
    <Window
      label={props.title}
      kind="view"
      className="product-picker"
      data-testid="product-picker"
      onClose={onClose}
    >
      <div className="picker-filters">
        <input
          ref={input}
          role="searchbox"
          aria-label={t('picker.search')}
          placeholder={t('picker.searchHint')}
          data-testid="picker-search"
          value={search}
          onChange={(e) => filter({ search: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            move(selectedAt < 0 ? 0 : selectedAt);
          }}
        />
        <select
          aria-label={t('picker.group')}
          data-testid="picker-group"
          value={group}
          onChange={(e) => filter({ group: e.target.value })}
        >
          <option value="">{t('picker.allGroups')}</option>
          {groups.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label={t('picker.manufacturer')}
          data-testid="picker-manufacturer"
          value={manufacturer}
          onChange={(e) => filter({ manufacturer: e.target.value })}
        >
          <option value="">{t('picker.allManufacturers')}</option>
          {makers.map(([v]) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label={t('picker.natureLabel')}
          data-testid="picker-nature"
          value={nature}
          onChange={(e) => filter({ nature: e.target.value as PickerQuery['nature'] })}
        >
          <option value="">{t('picker.allNatures')}</option>
          {(['generic', 'product', 'own'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`picker.nature.${v}`)}
            </option>
          ))}
        </select>
        <Switcher
          kind="choice"
          label={t('picker.onlyLabel')}
          testId="picker-only-"
          value={only}
          options={(['all', 'star', 'recent'] as const).map((v) => [v, t(`picker.only.${v}`)])}
          onChange={(v) => filter({ only: v })}
        />
      </div>
      <div className="picker-limits" data-testid="picker-limits">
        <span role="status" data-testid="picker-count">
          {t('picker.count', { count: rows.length })}
        </span>
        {props.limit && <span className="picker-chip fixed">{props.limit}</span>}
        {active.map(([label, off]) => (
          <button
            key={label}
            className="picker-chip"
            aria-label={t('picker.chip.remove', { label })}
            data-testid="picker-chip"
            onClick={() => filter(off)}
          >
            {label} <DismissRegular aria-hidden />
          </button>
        ))}
        {isFiltered(kept) && (
          <Action
            small
            kind="quiet"
            icon={<FilterDismissRegular aria-hidden />}
            data-testid="picker-reset"
            onClick={() => filter(NO_QUERY)}
          >
            {t('picker.reset')}
          </Action>
        )}
      </div>
      <div className="picker-panes" data-detail={detail && !!selected}>
        <ul
          ref={list}
          role="listbox"
          aria-label={t('picker.results')}
          onKeyDown={onKey}
          onScroll={(e) => {
            const el = e.currentTarget;
            // skrytý seznam hlásí nulu
            if (!el.clientHeight) return;
            keepPick(place, { scroll: el.scrollTop });
            if (el.scrollTop + el.clientHeight * 2 > el.scrollHeight && shown < rows.length)
              setShown((n) => n + PAGE);
          }}
        >
          {rows.slice(0, shown).map((r, i) => (
            <li
              key={r.code}
              role="option"
              aria-selected={r === selected}
              tabIndex={i === Math.max(selectedAt, 0) ? 0 : -1}
              data-testid="picker-item"
              data-code={r.code}
              onClick={() => {
                keepPick(place, { selected: r.code });
                setDetail(true);
              }}
              onDoubleClick={run}
            >
              <span className="picker-name">
                {r.name}
                {r.code === props.current && <em> · {t('picker.used')}</em>}
              </span>
              <span className="picker-meta">
                {[r.manufacturer ?? t(`picker.nature.${r.nature}`), r.orderCode ?? r.code]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="picker-price">{price(r)}</span>
            </li>
          ))}
        </ul>
        {rows.length === 0 && (
          <div className="picker-empty" data-testid="picker-empty">
            <p>{t(all.length ? 'picker.empty' : 'picker.emptyScope')}</p>
            {isFiltered(kept) && (
              <Action onClick={() => filter(NO_QUERY)}>{t('picker.reset')}</Action>
            )}
          </div>
        )}
        <section className="picker-detail" aria-label={t('picker.detail')}>
          {selected ? (
            <>
              <Action
                small
                kind="quiet"
                className="picker-back"
                icon={<ArrowLeftRegular aria-hidden />}
                onClick={() => {
                  setDetail(false);
                  requestAnimationFrame(() => {
                    if (list.current)
                      list.current.scrollTop = usePickerMemory.getState()[place]?.scroll ?? 0;
                  });
                }}
              >
                {t('picker.back')}
              </Action>
              <div className="picker-heading">
                <h3>{selected.name}</h3>
                <IconAction
                  small
                  kind="quiet"
                  label={t('guide.favorite', { name: selected.name })}
                  aria-pressed={favorites.includes(selected.code)}
                  icon={favorites.includes(selected.code) ? <StarFilled /> : <StarRegular />}
                  data-testid="picker-favorite"
                  onClick={() => toggleFavorite(selected.code)}
                />
              </div>
              <p className="picker-nature">{t(`picker.natureHint.${selected.nature}`)}</p>
              <dl data-testid="picker-facts">
                {(
                  [
                    ['group', selected.groupName],
                    ['manufacturer', selected.manufacturer],
                    ['orderCode', selected.orderCode],
                    ['code', selected.code],
                    ['price', price(selected)],
                  ] as const
                ).map(
                  ([key, value]) =>
                    value && (
                      <div key={key}>
                        <dt>{t(`picker.field.${key}`)}</dt>
                        <dd>{value}</dd>
                      </div>
                    ),
                )}
                {productFacts(selected).map(({ key, value }, i) => (
                  <div key={key + i}>
                    <dt>{t(`picker.fact.${key}`)}</dt>
                    <dd>
                      {typeof value === 'boolean'
                        ? t(value ? 'picker.yes' : 'picker.no')
                        : typeof value === 'number'
                          ? value.toLocaleString('cs-CZ')
                          : value}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="picker-links">
                {(['sourceUrl', 'datasheetUrl'] as const).map(
                  (key) =>
                    selected[key]?.startsWith('https://') && (
                      <a key={key} href={selected[key]} target="_blank" rel="noreferrer">
                        {t(`picker.${key}`)}
                      </a>
                    ),
                )}
              </p>
              {use ? (
                <div className="picker-use" data-testid="picker-use">
                  {use.effect}
                  <Action
                    kind="primary"
                    reason={use.reason}
                    data-testid="picker-apply"
                    onClick={run}
                  >
                    {use.label}
                  </Action>
                  {use.reason && <p className="hint">{use.reason}</p>}
                </div>
              ) : (
                <p className="hint">{t('picker.elsewhere')}</p>
              )}
            </>
          ) : (
            <p className="hint">{t('picker.choose')}</p>
          )}
        </section>
      </div>
    </Window>
  );
}
