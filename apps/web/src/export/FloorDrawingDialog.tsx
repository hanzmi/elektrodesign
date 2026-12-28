import { Button, Portal, Radio, RadioGroup } from '@fluentui/react-components';
import { ArrowDownloadRegular, DismissRegular } from '@fluentui/react-icons';
import type { FloorFormat, FloorScale } from '@ed/electrical';
import { VECTOR_FONT } from '@ed/io';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useCircuitLabels } from '../editor/circuit-labels';
import { useCableTable } from '../editor/routing';
import { VectorItemSvg } from '../editor/VectorSvg';
import { useProjectStore } from '../store';
import {
  allFloorDrawings,
  exportFloorDxf,
  exportFloorPdf,
  exportFloorSvg,
  fittingOptions,
  floorDrawingOf,
  portLabels,
} from './floor-drawing';

/**
 * Výkres podlaží v měřítku (M8b): volba měřítka a formátu, náhled listu a export PDF/SVG
 * aktuálního podlaží nebo PDF všech podlaží (list na podlaží).
 */
export function FloorDrawingDialog(props: { onClose: () => void }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const floorId = useProjectStore((s) => s.floorId);
  const { byCode } = useCatalog();
  const circuits = useCircuitLabels();
  const { rows } = useCableTable();
  const [scale, setScale] = useState<FloorScale>(50);
  const [format, setFormat] = useState<FloorFormat>('A3');
  const [trade, setTrade] = useState<'lowVoltage' | undefined>();
  const labels = useMemo(() => (trade ? portLabels(rows) : circuits), [trade, rows, circuits]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const floor = floorId ? project.floors[floorId] : undefined;
  const drawing = useMemo(
    () =>
      floorId && floor
        ? floorDrawingOf(project, floorId, { scale, format, trade }, byCode, labels, t)
        : null,
    [project, floorId, floor, scale, format, trade, byCode, labels, t],
  );
  // když se nevejde: nabídnout první volbu, se kterou se vejde
  const better = useMemo(() => {
    if (!floorId || !drawing || drawing.fits) return null;
    const o = fittingOptions(project, floorId, { scale, format, trade });
    return o.scale === scale && o.format === format ? null : o;
  }, [project, floorId, drawing, scale, format, trade]);
  const suffix = trade ? ' – ' + t('floorDrawing.tradeLowVoltage') : '';
  const title = floor ? t('floorDrawing.fileName', { floor: floor.name }) + suffix : '';

  const exportAll = () => {
    setBusy(true);
    setError(null);
    const drawings = allFloorDrawings(project, { scale, format, trade }, byCode, labels, t);
    const name = t('floorDrawing.allFileName') + suffix;
    exportFloorPdf(drawings, name, name)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  // portál (s motivem Fluent): ribbon má vlastní vrstvu, plovoucí okna půdorysu by jinak dialog překryla
  return (
    <Portal>
      <div className="modal-backdrop" role="presentation">
        <div
          className="modal floor-drawing-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="floor-drawing-title"
          data-testid="floor-drawing-dialog"
        >
          <header>
            <h3 id="floor-drawing-title">{t('floorDrawing.dialogTitle')}</h3>
            <Button
              appearance="subtle"
              icon={<DismissRegular />}
              aria-label={t('floorDrawing.close')}
              onClick={props.onClose}
            />
          </header>
          <div className="floor-drawing-options">
            <RadioGroup
              layout="horizontal"
              aria-label={t('floorDrawing.tradeLabel')}
              value={trade ?? 'all'}
              onChange={(_, d) => setTrade(d.value === 'lowVoltage' ? 'lowVoltage' : undefined)}
            >
              <span className="meta">{t('floorDrawing.tradeLabel')}</span>
              <Radio value="all" label={t('floorDrawing.tradeAll')} data-testid="floor-trade-all" />
              <Radio
                value="lowVoltage"
                label={t('floorDrawing.tradeLowVoltage')}
                data-testid="floor-trade-lv"
              />
            </RadioGroup>
            <RadioGroup
              layout="horizontal"
              aria-label={t('floorDrawing.scaleLabel')}
              value={String(scale)}
              onChange={(_, d) => setScale(Number(d.value) as FloorScale)}
            >
              <span className="meta">{t('floorDrawing.scaleLabel')}</span>
              {([50, 100] as const).map((s) => (
                <Radio
                  key={s}
                  value={String(s)}
                  label={`1:${s}`}
                  data-testid={`floor-scale-${s}`}
                />
              ))}
            </RadioGroup>
            <RadioGroup
              layout="horizontal"
              aria-label={t('floorDrawing.formatLabel')}
              value={format}
              onChange={(_, d) => setFormat(d.value as FloorFormat)}
            >
              <span className="meta">{t('floorDrawing.formatLabel')}</span>
              {(['A3', 'A2'] as const).map((f) => (
                <Radio key={f} value={f} label={f} data-testid={`floor-format-${f}`} />
              ))}
            </RadioGroup>
          </div>
          {drawing && !drawing.fits && (
            <p className="warn" data-testid="floor-drawing-overflow">
              {better
                ? t('floorDrawing.overflowTry', { scale: better.scale, format: better.format })
                : t('floorDrawing.overflow')}
              {better && (
                <Button
                  size="small"
                  appearance="secondary"
                  onClick={() => {
                    setScale(better.scale);
                    setFormat(better.format);
                  }}
                >
                  {t('floorDrawing.useBetter')}
                </Button>
              )}
            </p>
          )}
          {drawing ? (
            <div className="floor-drawing-preview">
              <svg
                data-testid="floor-drawing-sheet"
                viewBox={`0 0 ${drawing.sheet.width} ${drawing.sheet.height}`}
                fontFamily={VECTOR_FONT}
                fill="#101828"
              >
                <rect width={drawing.sheet.width} height={drawing.sheet.height} fill="#fff" />
                {drawing.sheet.items.map((i, k) => (
                  <VectorItemSvg key={k} i={i} />
                ))}
              </svg>
            </div>
          ) : (
            <p className="hint">{t('floorDrawing.noFloor')}</p>
          )}
          {error && <p className="warn">{t('error.command', { message: error })}</p>}
          <footer>
            <Button
              icon={<ArrowDownloadRegular />}
              disabled={!drawing || busy}
              onClick={() => drawing && exportFloorSvg(drawing, title, title)}
              data-testid="floor-export-svg"
            >
              {t('floorDrawing.exportSvg')}
            </Button>
            <Button
              icon={<ArrowDownloadRegular />}
              disabled={!drawing || busy}
              onClick={() => drawing && exportFloorDxf(drawing, title)}
              data-testid="floor-export-dxf"
            >
              {t('floorDrawing.exportDxf')}
            </Button>
            <Button
              appearance="primary"
              icon={<ArrowDownloadRegular />}
              disabled={!drawing || busy}
              onClick={() => {
                if (!drawing) return;
                setBusy(true);
                setError(null);
                exportFloorPdf([drawing], title, title)
                  .catch((e: Error) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
              data-testid="floor-export-pdf"
            >
              {t('floorDrawing.exportPdf')}
            </Button>
            <Button
              icon={<ArrowDownloadRegular />}
              disabled={busy || project.floorOrder.length === 0}
              onClick={exportAll}
              data-testid="floor-export-all"
            >
              {t('floorDrawing.exportAll', { count: project.floorOrder.length })}
            </Button>
          </footer>
        </div>
      </div>
    </Portal>
  );
}
