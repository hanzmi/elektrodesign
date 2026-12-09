import { CATALOG_CATEGORIES, type CatalogItem, importCatalogCsv } from '@ed/catalog';
import { proposeBlinds, saveCatalogItems } from '@ed/geometry';
import { Field, Input, Select } from '@fluentui/react-components';
import {
  BoxRegular,
  FlashRegular,
  GridRegular,
  KeyboardRegular,
  LightbulbRegular,
  PlugConnectedRegular,
  PowerRegular,
  RadarRegular,
  SearchRegular,
  ServerRegular,
  ToggleLeftRegular,
  WindowRegular,
  WindowShieldRegular,
} from '@fluentui/react-icons';
import { type ChangeEvent, type ReactElement, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveCatalogLibrary } from '../autosave';
import { BLIND_MOTOR_CODE, DEVICE_DRAG_TYPE, catalogDrag, useCatalog } from '../catalog';
import { autoCtx, useProjectStore } from '../store';
import { Panel } from './Panel';

/** Ikona dlaždice katalogu podle kategorie (jako náhledy v galerii). */
const CATEGORY_ICONS: Record<string, ReactElement> = {
  socket: <PlugConnectedRegular />,
  socket400: <PowerRegular />,
  fixedOutlet: <FlashRegular />,
  switch: <ToggleLeftRegular />,
  knxPushbutton: <KeyboardRegular />,
  luminaire: <LightbulbRegular />,
  blind: <WindowShieldRegular />,
  windowContact: <WindowRegular />,
  knxSensor: <RadarRegular />,
  panel: <ServerRegular />,
  other: <BoxRegular />,
};

/** Průhledný obrázek tažení (1×1 px), aby nezakrýval náhled značky v půdorysu. */
const EMPTY_DRAG_IMAGE = (() => {
  const img = new Image();
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return img;
})();

/** Kolik chyb importu CSV ukázat (zbytek jen počtem). */
const MAX_ERRORS_SHOWN = 5;

/**
 * Panel katalogu (M2): kategorie, hledání, výběr položky pro nástroj Prvek nebo přetažení do
 * půdorysu, import vlastních položek z CSV a návrh žaluzií z kódů oken.
 */
export function CatalogPanel() {
  const { t } = useTranslation();
  const { catalog } = useCatalog();
  const { project, floorId, settings, updateSettings, setTool, dispatch, library, setLibrary } =
    useProjectStore();
  const [category, setCategory] = useState<string>('');
  const [query, setQuery] = useState('');
  const [report, setReport] = useState<{ ok: string | null; errors: string[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const own = useMemo(
    () => new Set([...library, ...project.catalogItems].map((i) => i.code)),
    [library, project.catalogItems],
  );

  const items = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('cs');
    return catalog.items.filter(
      (i) =>
        (category === '' || i.category === category) &&
        (q === '' ||
          [i.name, i.manufacturer ?? '', i.series ?? '', i.code, i.orderCode ?? '']
            .join(' ')
            .toLocaleLowerCase('cs')
            .includes(q)),
    );
  }, [catalog, category, query]);

  const pick = (item: CatalogItem) => {
    updateSettings({ deviceCode: item.code });
    setTool('device');
  };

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
    if (after === before) setReport({ ok: t('catalog.noBlinds'), errors: [] });
    else useProjectStore.getState().setReviewOpen(true);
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
        {CATALOG_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {t(`catalog.category.${c}`)}
          </option>
        ))}
      </Select>
      <ul className="catalog-list">
        {items.map((i) => (
          <li key={i.code}>
            <button
              data-testid="catalog-item"
              data-code={i.code}
              aria-pressed={settings.deviceCode === i.code}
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
                {CATEGORY_ICONS[i.category] ?? <GridRegular />}
              </span>
              <span className="catalog-name">{i.name}</span>
              <span className="catalog-meta">
                {[i.series ?? i.manufacturer, t(`catalog.mounting.${i.mounting}`)]
                  .filter(Boolean)
                  .concat(own.has(i.code) ? [t('catalog.own')] : [])
                  .join(' · ')}
              </span>
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="hint">{t('catalog.empty')}</li>}
      </ul>
      <div className="row">
        <button onClick={() => fileInput.current?.click()}>{t('catalog.importCsv')}</button>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          hidden
          data-testid="catalog-csv-input"
          onChange={(e) => void onCsv(e)}
        />
        <button data-testid="propose-blinds" disabled={!floorId} onClick={blinds}>
          {t('catalog.proposeBlinds')}
        </button>
      </div>
      {report && (
        <div className="catalog-report" role="status" data-testid="catalog-report">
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
    </Panel>
  );
}
