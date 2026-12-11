import { Button } from '@fluentui/react-components';
import { DismissRegular, FolderOpenRegular } from '@fluentui/react-icons';
import type { Id } from '@ed/core';
import { type ImportPanelPayload, importPanel, planPanelImport } from '@ed/electrical';
import type { PanelImport } from '@ed/import';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { loadPdfTools } from './pdf-lazy';

interface Loaded {
  fileName: string;
  bytes: Uint8Array;
  pages: number;
  page: number;
  result: PanelImport;
}

/** Nejvíc vývodů ze stránek PDF – výkres rozvaděče bývá na jedné z nich. */
async function readPanelPdf(bytes: Uint8Array, page?: number) {
  const m = await loadPdfTools();
  const pages = await m.pdfPageCount(bytes);
  const read = async (i: number) =>
    m.parsePanelPage(await m.extractPdfPage(bytes, { pageIndex: i }));
  if (page !== undefined) return { pages, page, result: await read(page) };
  let best = { page: 0, result: await read(0) };
  for (let i = 1; i < Math.min(pages, 20); i++) {
    const r = await read(i);
    if (r.outputs.length > best.result.outputs.length) best = { page: i, result: r };
  }
  return { pages, ...best };
}

/**
 * Průvodce importem rozvaděče z výkresu PDF (M7a): výběr souboru → náhled rozpoznaného
 * (skříň, chrániče, vývody a co se s nimi stane) → import jako návrh ke kontrole, jeden krok zpět.
 */
export function PanelImportDialog(props: { panelId: Id; onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch, setPanelViewId } = useProjectStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Id>(props.panelId);
  const [toPayload, setToPayload] = useState<
    ((imp: PanelImport, panelId: Id) => ImportPanelPayload) | null
  >(null);

  const panels = Object.values(p.panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );

  const open = async (bytes: Uint8Array, fileName: string, page?: number) => {
    setBusy(true);
    setError(null);
    try {
      const m = await loadPdfTools();
      setToPayload(() => m.panelImportToPayload);
      const r = await readPanelPdf(bytes, page);
      setLoaded({ fileName, bytes, ...r });
      const match = panels.find((x) => x.label === r.result.panel.designation);
      if (page === undefined && match) setTarget(match.id);
      if (!r.result.outputs.length) setError(t('panelImport.nothing'));
    } catch {
      setError(t('panelImport.readError'));
      setLoaded(null);
    } finally {
      setBusy(false);
    }
  };

  const payload = useMemo(
    () => (loaded && toPayload ? toPayload(loaded.result, target) : null),
    [loaded, toPayload, target],
  );
  const plan = useMemo(() => (payload ? planPanelImport(p, payload) : null), [p, payload]);
  const status = (i: number): string => {
    if (!plan) return '';
    if (plan.create.includes(i)) return 'new';
    if (plan.update.some((u) => u.index === i)) return 'update';
    return plan.kept.find((k) => k.index === i)?.reason ?? '';
  };

  const targetPanel = p.panels[target];
  const designation = loaded?.result.panel.designation ?? null;
  const duplicates = payload
    ? [...new Set(payload.devices.map((d) => d.label).filter((l, i, all) => all.indexOf(l) !== i))]
    : [];
  const enc = loaded?.result.panel.enclosure;

  const doImport = () => {
    if (!payload) return;
    dispatch(importPanel(payload));
    setPanelViewId(target);
    props.onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal panel-import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="panel-import-title"
        data-testid="panel-import-dialog"
      >
        <header>
          <h3 id="panel-import-title">{t('panelImport.title')}</h3>
          <Button
            appearance="subtle"
            icon={<DismissRegular />}
            aria-label={t('panelImport.close')}
            onClick={props.onClose}
          />
        </header>
        <p className="hint">{t('panelImport.intro')}</p>
        <div className="file">
          <Button
            appearance="primary"
            icon={<FolderOpenRegular />}
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            {t('panelImport.chooseFile')}
          </Button>
          <span className="meta">
            {busy ? t('panelImport.reading') : (loaded?.fileName ?? t('panelImport.noFile'))}
          </span>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            data-testid="panel-import-file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) await open(new Uint8Array(await f.arrayBuffer()), f.name);
            }}
          />
          {loaded && loaded.pages > 1 && (
            <label>
              {t('panelImport.page')}{' '}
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
          <p className="warning" data-testid="panel-import-error">
            {error}
          </p>
        )}
        {loaded && payload && plan && (
          <>
            <div className="row">
              <label>
                {t('panelImport.target')}{' '}
                <select
                  data-testid="panel-import-target"
                  value={target}
                  onChange={(e) => setTarget(e.target.value as Id)}
                >
                  {panels.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label || '?'}
                    </option>
                  ))}
                </select>
              </label>
              <span className="meta" data-testid="panel-import-summary">
                {t('panelImport.summary', {
                  designation: designation ?? '?',
                  outputs: loaded.result.outputs.length,
                  rcds: loaded.result.rcds.length,
                })}
              </span>
            </div>
            {designation && targetPanel && designation !== targetPanel.label && (
              <p className="warning" data-testid="panel-import-mismatch">
                {t('panelImport.mismatch', { drawing: designation, target: targetPanel.label })}
              </p>
            )}
            {enc && (enc.manufacturer || enc.type || enc.ip || enc.dimensionsMm) && (
              <p className="meta" data-testid="panel-import-enclosure">
                {t('panelImport.enclosure', {
                  text: [
                    [enc.manufacturer, enc.type].filter(Boolean).join(' '),
                    enc.dimensionsMm?.join(' × ') && `${enc.dimensionsMm.join(' × ')} mm`,
                    enc.ip,
                    enc.maxCurrentA && `${enc.maxCurrentA} A`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })}
                {plan.enclosureKept.length > 0 &&
                  ` ${t('panelImport.enclosureKept', { fields: plan.enclosureKept.join(', ') })}`}
              </p>
            )}
            {duplicates.length > 0 && (
              <p className="warning" data-testid="panel-import-duplicates">
                {t('panelImport.duplicates', { labels: duplicates.join(', ') })}
              </p>
            )}
            <table className="panel-import-table" data-testid="panel-import-table">
              <thead>
                <tr>
                  <th>{t('panelImport.col.label')}</th>
                  <th>{t('panelImport.col.kind')}</th>
                  <th>{t('panelImport.col.rating')}</th>
                  <th>{t('panelImport.col.phase')}</th>
                  <th>{t('panelImport.col.rcd')}</th>
                  <th>{t('panelImport.col.description')}</th>
                  <th>{t('panelImport.col.cable')}</th>
                  <th>{t('panelImport.col.status')}</th>
                </tr>
              </thead>
              <tbody>
                {payload.devices.map((d, i) => {
                  const kept = plan.kept.find((k) => k.index === i);
                  const st = status(i);
                  return (
                    <tr key={i} data-testid="panel-import-row" data-status={st}>
                      <td>{d.label}</td>
                      <td>{t(`panelDevice.kind.${d.kind}`)}</td>
                      <td>
                        {[
                          d.characteristic && d.ratedCurrentA
                            ? `${d.characteristic}${d.ratedCurrentA}`
                            : d.ratedCurrentA && `${d.ratedCurrentA} A`,
                          d.residualMa && `${d.residualMa} mA${d.rcdType ? ` ${d.rcdType}` : ''}`,
                          d.breakingKa && `${d.breakingKa} kA`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td data-testid="panel-import-phase">
                        {d.phases
                          ? `${d.phases.length}F${d.phases.length < 3 ? ` · ${d.phases.join('+')}` : ''}`
                          : ''}
                        {d.reason?.includes('fáze navržena') && (
                          <span className="meta" title={t('panelImport.phaseProposedHint')}>
                            {' '}
                            {t('panelImport.phaseProposed')}
                          </span>
                        )}
                      </td>
                      <td>{d.rcdLabel ?? ''}</td>
                      <td>{d.description ?? d.note ?? ''}</td>
                      <td>{d.feederCable ?? ''}</td>
                      <td>
                        {t(`panelImport.status.${st}`)}
                        {kept && kept.fields.length > 0 && (
                          <span className="meta">
                            {' '}
                            {t('panelImport.differs', { fields: kept.fields.join(', ') })}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
        <footer className="row">
          <Button
            appearance="primary"
            data-testid="panel-import-confirm"
            disabled={!payload || !plan || busy || (payload?.devices.length ?? 0) === 0}
            onClick={doImport}
          >
            {t('panelImport.confirm', {
              create: plan?.create.length ?? 0,
              update: plan?.update.length ?? 0,
            })}
          </Button>
          <Button onClick={props.onClose}>{t('panelImport.cancel')}</Button>
        </footer>
      </div>
    </div>
  );
}
