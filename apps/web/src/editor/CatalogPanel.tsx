import { productRows } from '../productRows';
import { disciplineOf } from '@ed/lowvoltage';
import { type CatalogItem, importCatalogCsv } from '@ed/catalog';
import { proposeBlinds, saveCatalogItems } from '@ed/geometry';
import { Input } from '@fluentui/react-components';
import {
  ChevronDownRegular,
  ChevronRightRegular,
  HistoryRegular,
  SearchRegular,
  StarFilled,
  StarRegular,
} from '@fluentui/react-icons';
import { type ChangeEvent, useMemo, type Ref, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveCatalogLibrary } from '../autosave';
import { BLIND_MOTOR_CODE, DEVICE_DRAG_TYPE, catalogDrag, useCatalog } from '../catalog';
import { CATALOG_GROUPS, type CatalogSystem, catalogGroupOf } from '../catalog-groups';
import { autoCtx, useProjectStore } from '../store';
import { CatalogSymbol } from './CatalogSymbol';
import { Panel } from './Panel';

/** Průhledný obrázek tažení (1×1 px), aby nezakrýval náhled značky v půdorysu. */
const EMPTY_DRAG_IMAGE = (() => {
  const img = new Image();
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return img;
})();

type CatalogFilter = 'all' | CatalogSystem | 'star' | 'recent';

/** Kolik chyb importu CSV ukázat (zbytek jen počtem). */
const MAX_ERRORS_SHOWN = 5;

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/(\d)\s+v\b/g, '$1v');
}
function useCodes(key: string, initial: string[] = []) {
  const [codes, setCodes] = useState<string[]>(() => {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (Array.isArray(data)) return data.filter((v): v is string => typeof v === 'string');
    } catch {
      /* Úložiště nemusí být dostupné. */
    }
    return initial;
  });
  return [
    codes,
    (next: string[]) => {
      setCodes(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Výběr zůstane v paměti. */
      }
    },
  ] as const;
}
/**
 * Panel katalogu (M2): skupiny, filtr soustavy, hledání, výběr položky pro nástroj Prvek nebo přetažení do
 * půdorysu, import vlastních položek z CSV a návrh žaluzií z kódů oken.
 */
export function CatalogPanel({ onImport }: { onImport?: () => void }) {
  const { t } = useTranslation();
  const { catalog } = useCatalog();
  const { project, floorId, settings, placementTool, updateSettings, setTool, dispatch, library } =
    useProjectStore();
  const [favorites, saveFavorites] = useCodes('ed.catalog.favorites');
  const [recent, saveRecent] = useCodes('ed.catalog.recent');
  const [openGroups, saveOpenGroups] = useCodes('ed.catalog.groups', ['sockets', 'data']);
  const [filter, setFilter] = useState<CatalogFilter>('all');
  const [showProducts, setShowProducts] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [query, setQuery] = useState('');
  const [noBlinds, setNoBlinds] = useState(false);
  const own = useMemo(
    () => new Set([...library, ...project.catalogItems].map((i) => i.code)),
    [library, project.catalogItems],
  );

  const items = useMemo(() => {
    const terms = normalize(query.trim()).split(/\s+/);
    const filtered = catalog.items.filter(
      (i) =>
        (settings.discipline === 'all' || disciplineOf(i.category) === settings.discipline) &&
        (filter !== 'star' || favorites.includes(i.code)) &&
        (filter !== 'recent' || recent.includes(i.code)) &&
        terms.every((term) =>
          normalize(
            [
              i.name,
              i.manufacturer,
              i.series,
              i.code,
              i.orderCode,
              t('catalog.category.' + i.category),
            ].join(' '),
          ).includes(term),
        ),
    );
    return filtered;
  }, [catalog, filter, query, favorites, recent, t, settings.discipline]);
  // hledání a užší výběr ukážou nálezy rovnou, jinak platí rozbalení skupin
  const narrowed = query.trim() !== '' || filter === 'star' || filter === 'recent';
  const groups = CATALOG_GROUPS.map((g) => ({
    ...g,
    items: items.filter((i) => catalogGroupOf(i) === g.id),
  })).filter(
    (g) =>
      g.items.length > 0 &&
      (filter === 'all' || filter === 'star' || filter === 'recent' || filter === g.system),
  );
  const systems = (['power', 'knx', 'lowVoltage'] as const).filter(
    (s) =>
      settings.discipline === 'all' ||
      (s === 'lowVoltage') === (settings.discipline === 'lowVoltage'),
  );
  const toggleFilter = (f: CatalogFilter) => setFilter(filter === f ? 'all' : f);

  const pick = (item: CatalogItem) => {
    saveRecent([item.code, ...recent.filter((c) => c !== item.code)].slice(0, 12));
    // vkládaný prvek musí být vidět
    const group = catalogGroupOf(item);
    updateSettings({
      deviceCode: item.code,
      hiddenGroups: settings.hiddenGroups.filter((g) => g !== group),
    });
    setTool('device');
    useProjectStore.setState({ placementTool: 'device' });
  };

  const blinds = () => {
    if (!floorId) return;
    const codes = new Set(
      Object.values(project.openings)
        .map((o) => o.blindCode)
        .filter((c): c is string => !!c),
    );
    const before = Object.keys(project.devices).length;
    dispatch(
      proposeBlinds({
        floorId,
        catalogCode: BLIND_MOTOR_CODE,
        reasons: Object.fromEntries(
          [...codes].map((c) => [c, t('catalog.blindReason', { code: c })]),
        ),
      }),
      autoCtx,
    );
    const after = Object.keys(useProjectStore.getState().project.devices).length;
    setNoBlinds(after === before);
    if (after !== before) useProjectStore.getState().setReviewOpen(true);
  };

  return (
    <Panel title={t('catalog.title')} className="catalog-panel" testId="catalog-panel">
      <div className="catalog-tools">
        <details onToggle={(e) => setShowProducts(e.currentTarget.open)}>
          <summary>Všechny výrobky a ceny</summary>
          {showProducts && (
            <div style={{ maxHeight: 280, overflow: 'auto', overflowWrap: 'anywhere' }}>
              <input
                aria-label="Hledat výrobek"
                placeholder="Výrobce, kód, název…"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
              />
              {productRows(project, catalog.items, productQuery).map((v) => (
                <div
                  key={v.catalog + v.code}
                  style={{ padding: '6px 0', borderBottom: '1px solid #ddd' }}
                >
                  <strong>{v.name}</strong>
                  <br />
                  {[v.manufacturer, v.code, v.orderCode !== v.code ? v.orderCode : null]
                    .filter(Boolean)
                    .join(' · ')}
                  <br />
                  {v.priceCzk === null
                    ? 'Cena neznámá'
                    : v.priceCzk.toLocaleString('cs-CZ') + ' Kč'}
                  /{v.unit}{' '}
                  {v.sourceUrl?.startsWith('https://') && (
                    <a href={v.sourceUrl} target="_blank" rel="noreferrer">
                      Zdroj ↗
                    </a>
                  )}{' '}
                  {v.datasheetUrl?.startsWith('https://') && (
                    <a href={v.datasheetUrl} target="_blank" rel="noreferrer">
                      Dokumentace ↗
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </details>
        <div className="catalog-searchbar">
          <Input
            size="small"
            type="search"
            contentBefore={<SearchRegular />}
            value={query}
            placeholder={t('catalog.searchHint')}
            aria-label={t('catalog.search')}
            data-testid="catalog-search"
            onChange={(_, d) => setQuery(d.value)}
          />
          <button
            type="button"
            className="catalog-tool"
            data-testid="catalog-filter-star"
            aria-pressed={filter === 'star'}
            aria-label={t('guide.star')}
            title={`${t('guide.star')} (${favorites.length})`}
            onClick={() => toggleFilter('star')}
          >
            {filter === 'star' ? <StarFilled /> : <StarRegular />}
          </button>
          <button
            type="button"
            className="catalog-tool"
            data-testid="catalog-filter-recent"
            aria-pressed={filter === 'recent'}
            aria-label={t('guide.recent')}
            title={t('guide.recent')}
            onClick={() => toggleFilter('recent')}
          >
            <HistoryRegular />
          </button>
        </div>
        {systems.length > 1 && (
          <div className="catalog-systems" role="group" aria-label={t('catalog.systems')}>
            {(['all', ...systems] as const).map((f) => (
              <button
                key={f}
                type="button"
                data-testid={`catalog-filter-${f}`}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {t(`catalog.system.${f}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      {groups.map((g) => {
        const open = narrowed || openGroups.includes(g.id);
        return (
          <section key={g.id} className="catalog-group">
            <button
              type="button"
              className="catalog-group-head"
              data-testid={`catalog-group-${g.id}`}
              aria-expanded={open}
              disabled={narrowed}
              onClick={() =>
                saveOpenGroups(open ? openGroups.filter((x) => x !== g.id) : [...openGroups, g.id])
              }
            >
              {open ? <ChevronDownRegular aria-hidden /> : <ChevronRightRegular aria-hidden />}
              <span>{t(`catalog.group.${g.id}`)}</span>
              <span className="catalog-count">{g.items.length}</span>
            </button>
            {open && (
              <ul className="catalog-list">
                {g.items.map((i) => (
                  <CatalogRow
                    key={i.code}
                    item={i}
                    own={own.has(i.code)}
                    active={placementTool === 'device' && settings.deviceCode === i.code}
                    favorite={favorites.includes(i.code)}
                    onPick={() => pick(i)}
                    onFavorite={() =>
                      saveFavorites(
                        favorites.includes(i.code)
                          ? favorites.filter((c) => c !== i.code)
                          : [...favorites, i.code],
                      )
                    }
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {groups.length === 0 && (
        <p className="hint">
          {t('catalog.empty')}{' '}
          <button
            className="linklike"
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
          >
            {t('guide.reset')}
          </button>
        </p>
      )}
      <div className="row">
        {onImport && <button onClick={onImport}>{t('catalog.importCsv')}</button>}
        <button data-testid="propose-blinds" disabled={!floorId} onClick={blinds}>
          {t('catalog.proposeBlinds')}
        </button>
      </div>
      {noBlinds && (
        <p role="status" data-testid="catalog-report">
          {t('catalog.noBlinds')}
        </p>
      )}
    </Panel>
  );
}

/** Řádek katalogu: značka z výkresu, název a výchozí kabel; klik vybere, tažení vloží. */
function CatalogRow(props: {
  item: CatalogItem;
  own: boolean;
  active: boolean;
  favorite: boolean;
  onPick: () => void;
  onFavorite: () => void;
}) {
  const { t } = useTranslation();
  const { item: i } = props;
  const meta = [
    i.series ?? i.manufacturer,
    i.mounting === 'wall' ? null : t(`catalog.mounting.${i.mounting}`),
    i.defaultCable,
    i.electrical?.ownCircuit ? t('catalog.ownCircuit') : null,
    props.own ? t('catalog.own') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li>
      <button
        data-testid="catalog-item"
        data-code={i.code}
        aria-pressed={props.active}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DEVICE_DRAG_TYPE, i.code);
          e.dataTransfer.effectAllowed = 'copy';
          catalogDrag.code = i.code;
          // prohlížeč netáhne žádný obrázek – v půdorysu je vidět skutečná značka prvku
          e.dataTransfer.setDragImage(EMPTY_DRAG_IMAGE, 0, 0);
        }}
        onDragEnd={() => {
          catalogDrag.code = null;
        }}
        onClick={props.onPick}
        title={[i.name, i.manufacturer, i.series, i.orderCode].filter(Boolean).join(' · ')}
      >
        <span className="catalog-icon" aria-hidden>
          <CatalogSymbol item={i} />
        </span>
        <span className="catalog-text">
          <span className="catalog-name">{i.name}</span>
          {meta && <span className="catalog-meta">{meta}</span>}
        </span>
      </button>
      <button
        type="button"
        className="catalog-star"
        aria-label={t('guide.favorite', { name: i.name })}
        aria-pressed={props.favorite}
        onClick={props.onFavorite}
      >
        {props.favorite ? <StarFilled /> : <StarRegular />}
      </button>
    </li>
  );
}

export function CatalogCsv({ inputRef }: { inputRef: Ref<HTMLInputElement> }) {
  const { t } = useTranslation();
  const { dispatch, library, setLibrary } = useProjectStore();
  const [report, setReport] = useState<{ ok: string | null; errors: string[] } | null>(null);
  const onCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const result = importCatalogCsv(await file.text());
    if (result.items.length > 0) {
      dispatch(saveCatalogItems({ items: result.items }));
      const merged = new Map(library.map((i) => [i.code, i]));
      for (const i of result.items) merged.set(i.code, i);
      setLibrary([...merged.values()]);
      void saveCatalogLibrary(result.items);
    }
    setReport({
      ok: result.items.length > 0 ? t('catalog.imported', { count: result.items.length }) : null,
      errors: result.errors.map((er) =>
        t('catalog.importError', {
          line: er.line,
          column: er.column ? ` (${er.column})` : '',
          message: er.message,
        }),
      ),
    });
  };

  return (
    <>
      {' '}
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        data-testid="catalog-csv-input"
        onChange={(e) => void onCsv(e)}
      />
      {report && (
        <div className="catalog-report" role="status" data-testid="catalog-report">
          <button type="button" onClick={() => setReport(null)}>
            {t('labelsImport.close')}
          </button>
          {report.ok && <p>{report.ok}</p>}
          {report.errors.length > 0 && (
            <>
              <p className="error">{t('catalog.importErrors', { count: report.errors.length })}</p>
              <ul>
                {report.errors.slice(0, MAX_ERRORS_SHOWN).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
                {report.errors.length > MAX_ERRORS_SHOWN && <li>…</li>}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}
