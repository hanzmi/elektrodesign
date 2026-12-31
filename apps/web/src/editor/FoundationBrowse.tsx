import {
  type AssemblyTable,
  type SheetGroup,
  assemblyParts,
  assemblyStamp,
  assemblyView,
  foundationReport,
} from '@ed/electrical';
import { VECTOR_FONT } from '@ed/io';
import {
  CheckmarkRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  ZoomFitRegular,
  ZoomInRegular,
  ZoomOutRegular,
} from '@fluentui/react-icons';
import { type ReactNode, memo, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { stageText } from '../export/foundation-xlsx';
import { checkState, setOnSiteCheck, useOnSiteChecks } from '../onSiteChecks';
import { useProjectStore } from '../store';
import { Action, IconAction } from '../ui/controls';
import { VectorItemSvg } from './VectorSvg';
import { ZOOM_STEP, drawingScale, useBoxSize, usePanZoom } from './usePanZoom';
import { type View, fitView } from './view';
import './onsite.css';

/**
 * Montážní plány základů na obrazovce, jen ke čtení. Kreslí tytéž části jako PDF: krok za krokem v
 * pořadí prací, se značkou osobní kontroly, která návrh nemění.
 */
export function FoundationBrowse({ tools, group }: { tools?: ReactNode; group?: SheetGroup }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [stage, setStage] = useState<number | 'none' | null>(null);
  const parts = useMemo(
    () =>
      assemblyParts(p, { groups: null, stage }, (k, v) => t(k, v ?? {})).map((part) => ({
        part,
        key: `${part.id}@${stage ?? ''}`,
        stamp: assemblyStamp(part),
      })),
    [p, stage, t],
  );
  const stages = useMemo(() => foundationReport(p).stages, [p]);
  const [picked, setPicked] = useState<string | null>(null);
  const [list, setList] = useState(false);
  const checks = useOnSiteChecks(p.id);
  const start = Math.max(
    0,
    parts.findIndex((x) => x.part.group === group),
  );
  const found = parts.findIndex((x) => x.part.id === picked);
  const index = found < 0 ? start : found;
  const step = parts[index];
  const go = (i: number) => parts[i] && setPicked(parts[i].part.id);
  const stateOf = (x: (typeof parts)[number]) => checkState(checks, x.key, x.stamp);
  const state = step && stateOf(step);
  const details = !!step && (list || !step.part.drawing);
  return (
    <section className="onsite-plan" aria-label={t('onsite.base.title')} data-testid="onsite-base">
      <div className="onsite-tools">
        {tools}
        {stages.length > 0 && (
          <select
            aria-label={t('foundation.report.stageFilter')}
            data-testid="onsite-base-stage"
            value={stage ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              setStage(v === '' ? null : v === 'none' ? 'none' : Number(v));
            }}
          >
            {([null, ...stages, 'none'] as const).map((v) => (
              <option key={v ?? ''} value={v ?? ''}>
                {v === null ? t('onsite.base.allStages') : stageText(v, t)}
              </option>
            ))}
          </select>
        )}
      </div>
      {step ? (
        <>
          <div className="onsite-step">
            <select
              aria-label={t('onsite.base.part')}
              data-testid="onsite-base-part"
              value={step.part.id}
              onChange={(e) => setPicked(e.target.value)}
            >
              {parts.map((x, i) => (
                <option key={x.part.id} value={x.part.id}>
                  {stateOf(x) === 'done' ? '✓ ' : ''}
                  {i + 1}/{parts.length} {x.part.title}
                </option>
              ))}
            </select>
            {step.part.drawing && (
              <Action
                aria-pressed={list}
                data-testid="onsite-base-list"
                onClick={() => setList(!list)}
              >
                {t('onsite.base.list')}
              </Action>
            )}
          </div>
          {step.part.open.length > 0 && !details && (
            <p className="onsite-warn" role="status" data-testid="onsite-base-open">
              ⚠ {step.part.open[0]}
              {step.part.open.length > 1 && ` (+${step.part.open.length - 1})`}
            </p>
          )}
          {details ? (
            <div className="onsite-list" tabIndex={0} role="region" aria-label={step.part.title}>
              {step.part.open.map((x) => (
                <p key={x}>⚠ {x}</p>
              ))}
              {step.part.notes.map((x) => (
                <p key={x}>{x}</p>
              ))}
              {step.part.tables.map((x) => x.rows.length > 0 && <Table key={x.title} of={x} />)}
            </div>
          ) : (
            <Drawing key={step.key} part={step.part} />
          )}
          {state === 'changed' && (
            <p className="onsite-warn" role="status" data-testid="onsite-base-changed">
              ⚠ {t('onsite.base.changed')}
            </p>
          )}
          <div className="onsite-steps">
            <Action
              disabled={index === 0}
              data-testid="onsite-base-prev"
              onClick={() => go(index - 1)}
            >
              <ChevronLeftRegular aria-hidden /> {t('onsite.base.prev')}
            </Action>
            <Action
              aria-pressed={state === 'done'}
              data-testid="onsite-base-check"
              onClick={() => setOnSiteCheck(p.id, step.key, state === 'done' ? null : step.stamp)}
            >
              <CheckmarkRegular aria-hidden />{' '}
              {t(state === 'done' ? 'onsite.base.checked' : 'onsite.base.check')}
            </Action>
            <Action
              disabled={index === parts.length - 1}
              data-testid="onsite-base-next"
              onClick={() => go(index + 1)}
            >
              {t('onsite.base.next')} <ChevronRightRegular aria-hidden />
            </Action>
          </div>
          <small className="onsite-hint">{t('onsite.base.checkHint')}</small>
        </>
      ) : (
        <p className="onsite-warn">{t('foundation.assembly.empty')}</p>
      )}
    </section>
  );
}

const Items = memo(function Items({ items }: { items: ReturnType<typeof assemblyView>['items'] }) {
  return items.map((i, n) => <VectorItemSvg key={n} i={i} />);
});

function Drawing({ part }: { part: ReturnType<typeof assemblyParts>[number] }) {
  const { t } = useTranslation();
  const drawing = part.drawing!;
  const box = useRef<HTMLDivElement>(null);
  const size = useBoxSize(box);
  const [kept, setView] = useState<View | null>(null);
  const fitted = useMemo(() => {
    const { x0, y0, x1, y1 } = drawing.extent;
    return size.width
      ? fitView(
          [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
          ],
          ...[size.width, size.height],
          // místo na kóty kolem výkresu
          Math.min(48, size.width / 6),
        )
      : null;
  }, [drawing, size]);
  const view = kept ?? fitted;
  const { zoom, handlers } = usePanZoom(box, size, view, setView);
  const scale = view ? drawingScale(view) : 100;
  const { items, hidden, toPaper } = useMemo(() => assemblyView(drawing, scale), [drawing, scale]);
  const zero = toPaper({ x: 0, y: 0 });
  return (
    <>
      <div
        ref={box}
        className="onsite-view"
        role="application"
        tabIndex={0}
        aria-label={t('onsite.base.canvas', { title: part.title })}
        data-testid="onsite-base-view"
        {...handlers}
      >
        {view && (
          <svg width={size.width} height={size.height} aria-hidden>
            <g
              fontFamily={VECTOR_FONT}
              fill="#101828"
              transform={`translate(${view.x - zero.x * view.scale * scale} ${
                view.y - zero.y * view.scale * scale
              }) scale(${view.scale * scale})`}
            >
              <Items items={items} />
            </g>
          </svg>
        )}
      </div>
      {hidden > 0 && (
        <small className="onsite-hint">{t('onsite.base.missed', { n: hidden })}</small>
      )}
      <div className="onsite-zoom onsite-zoom-base">
        <IconAction
          label={t('siteMap.zoomIn')}
          icon={<ZoomInRegular />}
          onClick={() => zoom(ZOOM_STEP)}
        />
        <IconAction
          label={t('siteMap.zoomOut')}
          icon={<ZoomOutRegular />}
          onClick={() => zoom(1 / ZOOM_STEP)}
        />
        <IconAction
          label={t('onsite.base.fit')}
          icon={<ZoomFitRegular />}
          onClick={() => setView(null)}
        />
      </div>
    </>
  );
}

function Table({ of: { title, cols, rows } }: { of: AssemblyTable }) {
  // prázdná políčka k zaškrtnutí patří na papír
  const shown = cols.map((c, i) => ({ c, i })).filter(({ c }) => !c.box);
  return (
    <>
      <h5>{title}</h5>
      <table className="ui-table">
        <thead>
          <tr>
            {shown.map(({ c }) => (
              <th key={c.title}>{c.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={n}>
              {shown.map(({ c, i }) => (
                <td key={c.title} {...(c.right && { className: 'num' })}>
                  {r[i]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
