import { Button } from '@fluentui/react-components';
import { DismissRegular, FolderOpenRegular } from '@fluentui/react-icons';
import {
  type ImportCircuitLabelsPayload,
  importCircuitLabels,
  planCircuitLabels,
} from '@ed/electrical';
import { underlayToFloor } from '@ed/geometry';
import type { CircuitLabel } from '@ed/import';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { loadPdfTools } from './pdf-lazy';

interface Loaded {
  fileName: string;
  bytes: Uint8Array;
  pages: number;
  /** Index stránky od 0. */
  page: number;
  labels: CircuitLabel[];
}

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array) =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i]);

/** Stránka s nejvíce popisky (výkres elektroinstalace bývá na jedné). */
async function readLabels(bytes: Uint8Array, page?: number) {
  const m = await loadPdfTools();
  const pages = await m.pdfPageCount(bytes);
  const read = async (i: number) =>
    m.parseCircuitLabels(await m.extractPdfPage(bytes, { pageIndex: i }));
  if (page !== undefined) return { pages, page, labels: await read(page) };
  let best = { page: 0, labels: await read(0) };
  for (let i = 1; i < Math.min(pages, 20); i++) {
    const l = await read(i);
    if (l.length > best.labels.length) best = { page: i, labels: l };
  }
  return { pages, ...best };
}

/**
 * Import popisků obvodů z výkresu elektroinstalace podlaží (M7b): spárování s vývody rozvaděčů,
 * nespárované jako nález. Je-li výkres podkladem podlaží, popisky dostanou polohu a prvky u nich
 * jde připojit k vývodům (Q41).
 */
export function LabelsImportDialog(props: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch, floorId, assets } = useProjectStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connect, setConnect] = useState(true);
  const floor = floorId ? p.floors[floorId] : undefined;

  const open = async (bytes: Uint8Array, fileName: string, page?: number) => {
    setBusy(true);
    setError(null);
    try {
      const r = await readLabels(bytes, page);
      setLoaded({ fileName, bytes, ...r });
      if (!r.labels.length) setError(t('labelsImport.nothing'));
    } catch {
      setLoaded(null);
      setError(t('labelsImport.readError'));
    } finally {
      setBusy(false);
    }
  };

  /** Poloha popisků: jen když je tentýž výkres (stránka) zkalibrovaným podkladem podlaží. */
  const u = floor?.underlay;
  const positioned =
    !!loaded &&
    !!u &&
    u.kind === 'pdf' &&
    u.page === loaded.page + 1 &&
    u.mmPerUnit !== null &&
    sameBytes(assets[u.assetId], loaded.bytes);

  const payload: ImportCircuitLabelsPayload | null = useMemo(() => {
    if (!loaded || !floorId) return null;
    return {
      floorId,
      connect: positioned && connect,
      labels: loaded.labels.map((l) => {
        const at = positioned && u ? underlayToFloor(u, l.at) : null;
        return {
          text: l.text,
          panelLabel: l.panel,
          deviceLabel: l.device,
          order: l.order,
          x: at ? Math.round(at.x) : null,
          y: at ? Math.round(at.y) : null,
        };
      }),
    };
  }, [loaded, floorId, positioned, connect, u]);
  const plan = useMemo(() => (payload ? planCircuitLabels(p, payload) : null), [p, payload]);

  const byPanel = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of loaded?.labels ?? []) m.set(l.panel, (m.get(l.panel) ?? 0) + 1);
    return [...m].map(([k, n]) => `${k} ${n}`).join(' · ');
  }, [loaded]);
  const unmatched = plan
    ? [...new Set(plan.unmatched.map((i) => loaded!.labels[i]!.text))].sort((a, b) =>
        a.localeCompare(b, 'cs', { numeric: true }),
      )
    : [];

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal panel-import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="labels-import-title"
        data-testid="labels-import-dialog"
      >
        <header>
          <h3 id="labels-import-title">{t('labelsImport.title')}</h3>
          <Button
            appearance="subtle"
            icon={<DismissRegular />}
            aria-label={t('labelsImport.close')}
            onClick={props.onClose}
          />
        </header>
        <p className="hint">{t('labelsImport.intro', { floor: floor?.name ?? '?' })}</p>
        <div className="file">
          <Button
            appearance="primary"
            icon={<FolderOpenRegular />}
            disabled={busy || !floor}
            onClick={() => fileInput.current?.click()}
          >
            {t('labelsImport.chooseFile')}
          </Button>
          <span className="meta">
            {busy ? t('labelsImport.reading') : (loaded?.fileName ?? t('labelsImport.noFile'))}
          </span>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            data-testid="labels-import-file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) await open(new Uint8Array(await f.arrayBuffer()), f.name);
            }}
          />
          {loaded && loaded.pages > 1 && (
            <label>
              {t('labelsImport.page')}{' '}
              <select
                value={loaded.page}
                onChange={(e) => void open(loaded.bytes, loaded.fileName, Number(e.target.value))}
              >
                {Array.from({ length: loaded.pages }, (_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && (
          <p className="warning" data-testid="labels-import-error">
            {error}
          </p>
        )}
        {loaded && plan && loaded.labels.length > 0 && (
          <>
            <p className="meta" data-testid="labels-import-summary">
              {t('labelsImport.summary', {
                total: loaded.labels.length,
                byPanel,
                matched: plan.matched.length,
                unmatched: plan.unmatched.length,
              })}
            </p>
            {unmatched.length > 0 && (
              <p className="warning" data-testid="labels-import-unmatched">
                {t('labelsImport.unmatched', { labels: unmatched.join(', ') })}
              </p>
            )}
            {positioned ? (
              <label className="check">
                <input
                  type="checkbox"
                  data-testid="labels-import-connect"
                  checked={connect}
                  onChange={(e) => setConnect(e.target.checked)}
                />
                {t('labelsImport.connect', { count: plan.connections.length })}
              </label>
            ) : (
              <p className="hint" data-testid="labels-import-nopos">
                {t('labelsImport.noPosition')}
              </p>
            )}
          </>
        )}
        <footer className="row">
          <Button
            appearance="primary"
            data-testid="labels-import-confirm"
            disabled={!payload || busy || !loaded?.labels.length}
            onClick={() => {
              if (!payload) return;
              dispatch(importCircuitLabels(payload));
              props.onClose();
            }}
          >
            {t('labelsImport.confirm', { count: loaded?.labels.length ?? 0 })}
          </Button>
          <Button onClick={props.onClose}>{t('labelsImport.cancel')}</Button>
        </footer>
      </div>
    </div>
  );
}
