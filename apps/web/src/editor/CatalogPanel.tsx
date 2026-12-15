import { disciplineOf } from '@ed/lowvoltage';
import { CATALOG_CATEGORIES, type CatalogItem, importCatalogCsv } from '@ed/catalog';
import { proposeBlinds, saveCatalogItems } from '@ed/geometry';
import { Field, Input, Select } from '@fluentui/react-components';
import { SearchRegular } from '@fluentui/react-icons';
import { type ChangeEvent, useMemo, type Ref, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveCatalogLibrary } from '../autosave';
import { BLIND_MOTOR_CODE, DEVICE_DRAG_TYPE, catalogDrag, useCatalog } from '../catalog';
import { autoCtx, useProjectStore } from '../store';
import { CatalogSymbol } from './CatalogSymbol';
import { Panel } from './Panel';

/** Průhledný obrázek tažení (1×1 px), aby nezakrýval náhled značky v půdorysu. */
const EMPTY_DRAG_IMAGE = (() => {
  const img = new Image();
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return img;
})();

/** Kolik chyb importu CSV ukázat (zbytek jen počtem). */
const MAX_ERRORS_SHOWN = 5;

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/(\d)\s+v\b/g, '$1v');
}
function useCodes(key: string) {
  const [codes, setCodes] = useState<string[]>(() => {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (Array.isArray(data)) return data.filter((v): v is string => typeof v === 'string');
    } catch {
      /* Úložiště nemusí být dostupné. */
    }
    return [];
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
 * Panel katalogu (M2): kategorie, hledání, výběr položky pro nástroj Prvek nebo přetažení do
 * půdorysu, import vlastních položek z CSV a návrh žaluzií z kódů oken.
 */
export function CatalogPanel({ onImport }: { onImport?: () => void }) {
  const { t } = useTranslation();
  const { catalog } = useCatalog();
  const { project, floorId, settings, placementTool, updateSettings, setTool, dispatch, library } =
    useProjectStore();
  const [favorites, saveFavorites] = useCodes('ed.catalog.favorites');
  const [recent, saveRecent] = useCodes('ed.catalog.recent');
  const [category, setCategory] = useState<string>('');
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
        (category === '' ||
          i.category === category ||
          (category === 'star' && favorites.includes(i.code)) ||
          (category === 'recent' && recent.includes(i.code))) &&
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
    return category === 'recent'
      ? filtered.sort((a, b) => recent.indexOf(a.code) - recent.indexOf(b.code))
      : filtered;
  }, [catalog, category, query, favorites, recent, t, settings.discipline]);

  const pick = (item: CatalogItem) => {
    saveRecent([item.code, ...recent.filter((c) => c !== item.code)].slice(0, 12));
    updateSettings({ deviceCode: item.code });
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
      <Field label={t('catalog.search')} size="small" className="field">
        <Input
          size="small"
          type="search"
          contentBefore={<SearchRegular />}
          value={query}
          data-testid="catalog-search"
          onChange={(_, d) => setQuery(d.value)}
        />
      </Field>
      <Select
        size="small"
        className="field"
        aria-label={t('catalog.allCategories')}
        value={category}
        onChange={(_, d) => setCategory(d.value)}
      >
        <option value="">{t('catalog.allCategories')}</option>
        <option value="star">
          ★ {t('guide.star')} ({favorites.length})
        </option>
        <option value="recent">{t('guide.recent')}</option>
        {(['electrical', 'lowVoltage'] as const)
          .filter((d) => settings.discipline === 'all' || settings.discipline === d)
          .map((d) => (
            <optgroup key={d} label={t(`discipline.${d}`)}>
              {CATALOG_CATEGORIES.filter((c) => disciplineOf(c) === d).map((c) => (
                <option key={c} value={c}>
                  {t(`catalog.category.${c}`)}
                </option>
              ))}
            </optgroup>
          ))}
      </Select>
      <ul className="catalog-list">
        {items.map((i) => (
          <li key={i.code}>
            <button
              data-testid="catalog-item"
              data-code={i.code}
              aria-pressed={placementTool === 'device' && settings.deviceCode === i.code}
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
              onClick={() => pick(i)}
              title={[i.manufacturer, i.series, i.orderCode].filter(Boolean).join(' · ')}
            >
              <span className="catalog-icon" aria-hidden>
                <CatalogSymbol item={i} />
              </span>
              <span className="catalog-name">{i.name}</span>
              <span className="catalog-meta">
                {[i.series ?? i.manufacturer, t(`catalog.mounting.${i.mounting}`)]
                  .filter(Boolean)
                  .concat(own.has(i.code) ? [t('catalog.own')] : [])
                  .join(' · ')}
              </span>
            </button>
            <button
              type="button"
              className="catalog-star"
              aria-label={t('guide.favorite', { name: i.name })}
              aria-pressed={favorites.includes(i.code)}
              onClick={() =>
                saveFavorites(
                  favorites.includes(i.code)
                    ? favorites.filter((c) => c !== i.code)
                    : [...favorites, i.code],
                )
              }
            >
              {favorites.includes(i.code) ? '★' : '☆'}
            </button>
          </li>
        ))}
        {items.length === 0 && (
          <li className="hint">
            {t('catalog.empty')}{' '}
            <button
              className="linklike"
              onClick={() => {
                setCategory('');
                setQuery('');
              }}
            >
              {t('guide.reset')}
            </button>
          </li>
        )}
      </ul>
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
