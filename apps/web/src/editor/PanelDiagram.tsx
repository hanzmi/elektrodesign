import type { Id } from '@ed/core';
import { Button } from '@fluentui/react-components';
import { ArrowDownloadRegular } from '@fluentui/react-icons';
import { type CircuitRow, type PanelDrawing, circuitTable } from '@ed/electrical';
import { VECTOR_FONT } from '@ed/io';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { drawingOf, exportSchemaPdf, exportSchemaSvg } from '../export/panel-drawing';
import {
  circuitSheetsOf,
  exportCircuitXlsx,
  exportSheetsPdf,
  exportSheetsSvg,
  frontOf,
  labelsOf,
} from '../export/panel-docs';
import { VectorItemSvg } from './VectorSvg';
import { useProjectStore } from '../store';
import { metres, useCableTable, useRoutingOptions } from './routing';

/** Řádky tabulky obvodů rozvaděče (délky a typy kabelů z kabelové tabulky, napětí z profilu). */
export function useCircuitRows(panelId: Id | null): CircuitRow[] {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const cables = useCableTable();
  return useMemo(
    () =>
      panelId === null
        ? []
        : circuitTable(p, panelId, {
            itemOf: opts.itemOf,
            voltageV: opts.profile.defaults.voltageV,
            cables: cables.rows,
          }),
    [p, panelId, opts, cables],
  );
}

/** Výkres schématu rozvaděče (M8a) – stejná geometrie jako export PDF/SVG. */
export function useDrawing(panelId: Id): PanelDrawing {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const rows = useCircuitRows(panelId);
  return useMemo(() => drawingOf(p, panelId, rows, t), [p, panelId, rows, t]);
}

/** Schéma jednoho rozvaděče do PDF a SVG. */
export function PanelSchemaExports(props: { panelId: Id }) {
  const { t } = useTranslation();
  const d = useDrawing(props.panelId);
  const label = useProjectStore((s) => s.project.panels[props.panelId]?.label ?? '');
  const title = t('panelDrawing.drawingTitle', { label });
  const [busy, setBusy] = useState(false);
  return (
    <div className="row panel-sld-actions">
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="panel-export-svg"
        onClick={() => exportSchemaSvg(d, title, title)}
      >
        {t('panelDrawing.exportSvg')}
      </Button>
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="panel-export-pdf"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void exportSchemaPdf([d], title, title).finally(() => setBusy(false));
        }}
      >
        {t('panelDrawing.exportPdf')}
      </Button>
      <span className="meta">{t('panelDrawing.sheets', { count: d.sheets.length })}</span>
    </div>
  );
}

export function PanelSchema(props: {
  panelId: Id;
  selected: Id | null;
  /** Přístroje před vybraným a za ním. */
  related: ReadonlySet<Id>;
  onSelect: (id: Id | null) => void;
}) {
  const p = useProjectStore((s) => s.project);
  const d = useDrawing(props.panelId);
  const labelOf = (id: Id) => p.panelDevices[id]?.label ?? '';
  const kindOf = (id: Id) => p.panelDevices[id]?.kind ?? '';
  return (
    <div className="panel-sld-wrap">
      <PanelSchemaExports panelId={props.panelId} />
      <div className="panel-sld" data-testid="panel-sld">
        {d.sheets.map((sheet, si) => (
          <svg
            key={si}
            data-testid="sld-sheet"
            viewBox={`0 0 ${sheet.width} ${sheet.height}`}
            width={sheet.width * 3}
            height={sheet.height * 3}
            fontFamily={VECTOR_FONT}
            fill="#101828"
          >
            <rect width={sheet.width} height={sheet.height} fill="#fff" />
            {sheet.items.map((i, k) => (
              <VectorItemSvg key={k} i={i} />
            ))}
            {d.columns
              .filter((c) => c.sheet === si && c.panelDeviceId)
              .map((c, k) => (
                <rect
                  key={`c${k}`}
                  data-testid="sld-column"
                  data-label={c.label}
                  x={c.x - 8}
                  y={30}
                  width={16}
                  height={172}
                  className="sld-column"
                />
              ))}
            {sheet.hits.map((h, k) => (
              <rect
                key={`h${k}`}
                data-testid="sld-symbol"
                data-label={labelOf(h.panelDeviceId)}
                data-kind={kindOf(h.panelDeviceId)}
                x={h.x}
                y={h.y}
                width={h.w}
                height={h.h}
                rx={1}
                className={`sld-hit ${h.panelDeviceId === props.selected ? 'selected' : props.related.has(h.panelDeviceId) ? 'related' : ''}`}
                onClick={() => props.onSelect(h.panelDeviceId)}
              />
            ))}
          </svg>
        ))}
      </div>
    </div>
  );
}

/** Tabulka obvodů jednoho rozvaděče do XLSX a PDF; bez obvodů není co stáhnout. */
export function PanelCircuitExports(props: { panelId: Id }) {
  const { t } = useTranslation();
  const rows = useCircuitRows(props.panelId);
  const p = useProjectStore((s) => s.project);
  const [busy, setBusy] = useState(false);
  if (!rows.length) return null;
  const title = t('circuitTable.title', { label: p.panels[props.panelId]?.label ?? '' });
  return (
    <div className="row panel-sld-actions">
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="circuits-export-xlsx"
        onClick={() => exportCircuitXlsx(rows, t, title)}
      >
        {t('circuitTable.exportXlsx')}
      </Button>
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="circuits-export-pdf"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void exportSheetsPdf(circuitSheetsOf(p, props.panelId, rows, t), title, title).finally(
            () => setBusy(false),
          );
        }}
      >
        {t('circuitTable.exportPdf')}
      </Button>
    </div>
  );
}

export function CircuitTableView(props: {
  panelId: Id;
  selected: Id | null;
  related: ReadonlySet<Id>;
  onSelect: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const rows = useCircuitRows(props.panelId);
  if (!rows.length) return <p className="hint">{t('circuits.none')}</p>;
  return (
    <>
      <PanelCircuitExports panelId={props.panelId} />
      <CircuitTable
        rows={rows}
        selected={props.selected}
        related={props.related}
        onSelect={props.onSelect}
      />
    </>
  );
}

/** Řádky obvodů; bez `onSelect` jen ke čtení, `actions` přidá sloupec odkazů. */
export function CircuitTable(props: {
  rows: readonly CircuitRow[];
  selected: Id | null;
  related?: ReadonlySet<Id>;
  onSelect?: (id: Id) => void;
  actions?: (row: CircuitRow) => ReactNode;
}) {
  const { t } = useTranslation();
  const { rows, onSelect, actions } = props;
  const num = (v: number | null, digits = 0) =>
    v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
  return (
    <div className="table-scroll">
      <table
        className={onSelect ? 'circuit-table' : 'circuit-table plain'}
        data-testid="circuit-table"
      >
        <thead>
          <tr>
            <th>{t('circuits.circuit')}</th>
            <th>{t('circuits.protection')}</th>
            <th>{t('circuits.rcd')}</th>
            <th>{t('circuits.phase')}</th>
            <th>{t('circuits.cable')}</th>
            <th>{t('circuits.length')}</th>
            <th>{t('circuits.rooms')}</th>
            <th>{t('circuits.devices')}</th>
            <th>{t('circuits.power')}</th>
            <th>{t('circuits.ib')}</th>
            {actions && <th>{t('circuitsView.open')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.circuit}
              data-testid="circuit-row"
              data-entity={r.panelDeviceId}
              className={
                props.selected === r.panelDeviceId
                  ? 'selected'
                  : props.related?.has(r.panelDeviceId)
                    ? 'related'
                    : ''
              }
              onClick={onSelect && (() => onSelect(r.panelDeviceId))}
            >
              <td>{r.circuit}</td>
              <td>
                {r.protection ?? '—'}
                {r.poles ? ` · ${r.poles}P` : ''}
              </td>
              <td>{r.rcd ?? '—'}</td>
              <td>{r.phase ?? '—'}</td>
              <td>{r.cableTypes.join(', ') || '—'}</td>
              <td>{r.lengthMm === null ? '—' : `${metres(r.lengthMm)} m`}</td>
              <td>{r.rooms.join(', ') || '—'}</td>
              <td>{r.deviceIds.length || t('circuits.reserve')}</td>
              <td
                title={
                  r.powerMissing ? t('circuits.powerMissing', { n: r.powerMissing }) : undefined
                }
              >
                {num(r.powerW)}
                {r.powerMissing > 0 && r.powerW !== null ? ' +?' : ''}
              </td>
              <td>{num(r.ibA, 1)}</td>
              {actions && <td>{actions(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Export čelního pohledu (PDF/SVG) a štítků (PDF) rozvaděče – M8c. */
export function PanelFrontExports(props: { panelId: Id }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const rows = useCircuitRows(props.panelId);
  const [busy, setBusy] = useState(false);
  const label = p.panels[props.panelId]?.label ?? '';
  const frontTitle = t('panelFront.title', { label });
  const labelsTitle = t('panelLabels.title', { label });
  const run = (f: () => Promise<void>) => {
    setBusy(true);
    void f().finally(() => setBusy(false));
  };
  return (
    <div className="row panel-sld-actions">
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="panel-front-pdf"
        disabled={busy}
        onClick={() =>
          run(() => exportSheetsPdf([frontOf(p, props.panelId, t).sheet], frontTitle, frontTitle))
        }
      >
        {t('panelFront.exportPdf')}
      </Button>
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="panel-front-svg"
        onClick={() =>
          exportSheetsSvg([frontOf(p, props.panelId, t).sheet], frontTitle, frontTitle)
        }
      >
        {t('panelFront.exportSvg')}
      </Button>
      <Button
        size="small"
        icon={<ArrowDownloadRegular />}
        data-testid="panel-labels-pdf"
        disabled={busy}
        onClick={() =>
          run(() => exportSheetsPdf(labelsOf(p, props.panelId, rows, t), labelsTitle, labelsTitle))
        }
      >
        {t('panelLabels.export')}
      </Button>
    </div>
  );
}
