import {
  DRAWING_FORMATS,
  DRAWING_SCALES,
  type DrawingFormat,
  type DrawingNote,
  type DrawingSection,
  type Id,
  type Point,
  emptyDrawingSet,
  issueDrawings,
  openingMarks,
  removeDrawingRow,
  saveDrawingNote,
  saveDrawingSection,
  setDrawingOptions,
} from '@ed/core';
import {
  FLOOR_TRADES,
  type FloorTrade,
  type SetHit,
  type SetSheet,
  floorHasTrade,
  objectPoints,
  sectionThrough,
} from '@ed/electrical';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type SetExportOptions, setWarnings } from '../export/drawing-set';
import { safe } from '../export/panel-drawing';
import { downloadBytes } from '../file';
import { showInPlan, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { VectorItemSvg } from './VectorSvg';
import { NumberField, SelectField, TextField } from './fields';
import { useDrawingExport, useDrawingSet } from './useDrawings';
import './drawing-set.css';

const MIME = { pdf: 'application/pdf', svg: 'image/svg+xml', dxf: 'application/dxf' } as const;
const STAMP = ['author', 'checker', 'client', 'address'] as const;
/** Řezů jde zadat nejvýš šest, písmeno tedy vždy stačí. */
const freeName = (rows: readonly DrawingSection[]) =>
  [...'ABCDEFG'].find((x) => !rows.some((r) => r.name === x))!;

/** Stavba → Výkresy: sada listů odvozená z návrhu, jejich popis, vydání a export. */
export function DrawingSetPage() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const error = useProjectStore((s) => s.commandError);
  const { set, stale, error: failed } = useDrawingSet(p);
  const own = p.drawings ?? emptyDrawingSet();
  const [number, setNumber] = useState('A101');
  const [picked, pick] = useState<SetHit | null>(null);
  const [line, setLine] = useState<Point[] | null>(null);
  const sheet = set?.sheets.find((s) => s.number === number) ?? set?.sheets[0];
  const warnings = set ? setWarnings(set, t) : [];
  const addSection = (a: Point, b: Point) => {
    const at = (q: Point) => ({ x: Math.round(q.x), y: Math.round(q.y) });
    const name = freeName(own.sections);
    dispatch(saveDrawingSection({ id: crypto.randomUUID(), name, a: at(a), b: at(b) }));
    setLine(null);
  };
  return (
    <section className="drawing-set" aria-label={t('drawingSet.title')} data-testid="drawings-page">
      <nav aria-label={t('drawingSet.sheets')} className="drawing-list">
        {set?.sheets.map((s) => (
          <button
            key={s.number}
            data-testid={'sheet-' + s.number}
            aria-current={s === sheet || undefined}
            onClick={() => {
              setNumber(s.number);
              pick(null);
              setLine(null);
            }}
          >
            <b>{s.number}</b> {s.title}
            <small data-state={s.state}>{t('drawingSet.state.' + s.state)}</small>
          </button>
        ))}
      </nav>
      <div className="drawing-main">
        {failed && <p role="alert">{t('drawingSet.failed', { message: failed })}</p>}
        {error && <p role="alert">{t('editor.commandRejected', { message: error })}</p>}
        {line && (
          <p role="status">
            {t(line.length ? 'drawingSet.lineEnd' : 'drawingSet.lineStart')}{' '}
            <button onClick={() => setLine(null)}>{t('drawingSet.cancel')}</button>
          </p>
        )}
        {sheet ? (
          <SheetView
            sheet={sheet}
            stale={stale}
            picked={picked}
            onPick={pick}
            line={line && sheet.kind === 'floor' ? line : null}
            onPoint={(q) => (line?.length ? addSection(line[0]!, q) : setLine([q]))}
          />
        ) : (
          <p className="base-empty">{t(set ? 'drawingSet.empty' : 'drawingSet.drawing')}</p>
        )}
      </div>
      <aside className="drawing-side">
        {picked && <PickedForm key={picked.id} hit={picked} onClose={() => pick(null)} />}
        {!picked && <p className="hint">{t('drawingSet.hint')}</p>}
        {warnings.length > 0 && (
          <section data-testid="drawing-warnings">
            <h3>{t('drawingSet.warnings')}</h3>
            <ul>
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </section>
        )}
        {set && <Download sheets={set.sheets} current={sheet?.number} disabled={stale} />}
        <details>
          <summary>{t('drawingSet.sections', { n: own.sections.length })}</summary>
          {!own.sections.length && <p className="hint">{t('drawingSet.defaultSection')}</p>}
          {own.sections.map((r) => (
            <SectionRow key={r.id} row={r} />
          ))}
          {own.sections.length < 6 && (
            <>
              <button
                data-testid="section-draw"
                disabled={!set?.sheets.some((s) => s.kind === 'floor')}
                onClick={() => {
                  if (sheet?.kind !== 'floor')
                    setNumber(set!.sheets.find((s) => s.kind === 'floor')!.number);
                  setLine([]);
                }}
              >
                {t('drawingSet.drawSection')}
              </button>
              <ThroughOpening onAdd={addSection} />
            </>
          )}
        </details>
        <Notes rows={own.notes} />
        <details>
          <summary>{t('drawingSet.setup')}</summary>
          <SelectField
            label={t('drawingSet.format')}
            testId="drawing-format"
            value={own.format}
            options={DRAWING_FORMATS.map((x) => [x, x])}
            onChange={(v) => dispatch(setDrawingOptions({ format: v as DrawingFormat }))}
          />
          <SelectField
            label={t('drawingSet.scale')}
            testId="drawing-scale"
            value={String(own.scale ?? '')}
            options={[
              ['', t('drawingSet.autoScale')],
              ...DRAWING_SCALES.map((x): [string, string] => [String(x), '1:' + x]),
            ]}
            onChange={(v) =>
              dispatch(
                setDrawingOptions({ scale: DRAWING_SCALES.find((x) => String(x) === v) ?? null }),
              )
            }
          />
          {STAMP.map((k) => (
            <TextField
              key={k}
              label={t('drawingSet.field.' + k)}
              testId={'stamp-' + k}
              value={own.stamp[k]}
              onCommit={(v) => dispatch(setDrawingOptions({ stamp: { [k]: v } }))}
            />
          ))}
        </details>
        {set && <Issue sheets={set.sheets} dropped={set.dropped} disabled={stale} />}
      </aside>
    </section>
  );
}

const Ink = memo(function Ink({ sheet }: { sheet: SetSheet }) {
  return sheet.items.map((i, k) => <VectorItemSvg key={k} i={i} />);
});
function SheetView(props: {
  sheet: SetSheet;
  stale: boolean;
  picked: SetHit | null;
  onPick: (h: SetHit) => void;
  line: Point[] | null;
  onPoint: (q: Point) => void;
}) {
  const { t } = useTranslation();
  const { sheet, line, picked } = props;
  const [zoom, setZoom] = useState(1);
  const name = useHitName();
  const view = sheet.views[0];
  const m = view?.toModel;
  return (
    <div className="drawing-view">
      <div className="drawing-scroll">
        <svg
          data-testid="drawing-sheet"
          data-stale={props.stale || undefined}
          role="group"
          aria-label={`${sheet.number} ${sheet.title}`}
          viewBox={`0 0 ${sheet.width} ${sheet.height}`}
          style={{ width: zoom * 100 + '%' }}
          className={line ? 'pick' : ''}
          onClick={(e) => {
            if (!line || !m) return;
            const r = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - r.left) / r.width) * sheet.width;
            const y = ((e.clientY - r.top) / r.height) * sheet.height;
            props.onPoint({ x: m.cx + (x - m.ox) * m.scale, y: m.cy + (y - m.oy) * m.scale });
          }}
        >
          <rect width={sheet.width} height={sheet.height} fill="#fff" />
          <Ink sheet={sheet} />
          {line?.[0] && m && (
            <circle
              cx={m.ox + (line[0].x - m.cx) / m.scale}
              cy={m.oy + (line[0].y - m.cy) / m.scale}
              r={1.5}
              fill="#087fc2"
            />
          )}
          {!line &&
            sheet.hits.map((h, i) => (
              <rect
                key={i}
                {...{ x: h.x, y: h.y, width: h.w, height: h.h }}
                className="drawing-hit"
                role="button"
                tabIndex={0}
                aria-label={name(h)}
                aria-pressed={picked?.id === h.id}
                data-hit={h.kind}
                data-id={h.id}
                onClick={() => props.onPick(h)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  props.onPick(h);
                }}
              >
                <title>{name(h)}</title>
              </rect>
            ))}
        </svg>
      </div>
      <div className="drawing-zoom">
        <button
          aria-label={t('plot.zoomOut')}
          disabled={zoom <= 1}
          onClick={() => setZoom(Math.max(1, zoom / 1.4))}
        >
          −
        </button>
        <button
          aria-label={t('plot.zoomIn')}
          disabled={zoom >= 6}
          onClick={() => setZoom(zoom * 1.4)}
        >
          +
        </button>
        <button onClick={() => setZoom(1)}>{t('plot.fit')}</button>
      </div>
    </div>
  );
}

/** Název prvku na výkrese, třeba „Okno nebo dveře O01“. */
function useHitName() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const marks = useMemo(() => openingMarks(p), [p]);
  return ({ kind, id }: Pick<SetHit, 'kind' | 'id'>) => {
    const detail =
      kind === 'opening' ? marks.get(id) : kind === 'room' ? p.rooms[id]?.name : undefined;
    return [t('drawingSet.hit.' + kind), detail].filter(Boolean).join(' ');
  };
}
/** Ukáže prvek tam, kde se upravuje. */
function showSource({ kind, id }: Pick<SetHit, 'kind' | 'id'>) {
  const s = useProjectStore.getState();
  const p = s.project;
  if (kind === 'roof' || kind === 'stair') {
    s.setMainView('plan');
    useNavStore.setState({ dialog: kind === 'roof' ? 'roof' : 'stairs' });
    return;
  }
  const floorId =
    kind === 'room'
      ? p.rooms[id]?.floorId
      : p.walls[kind === 'wall' ? id : (p.openings[id]?.wallId as Id)]?.floorId;
  if (!floorId) return;
  const points = objectPoints(p, kind, id).map((q) => ({ ...q, floorId, zMm: 0 }));
  showInPlan({ kind, id }, id, points);
}
function PickedForm({ hit, onClose }: { hit: SetHit; onClose: () => void }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [note, setNote] = useState('');
  return (
    <section className="drawing-picked" data-testid="drawing-picked">
      <h3>{useHitName()(hit)}</h3>
      <div className="row">
        <button className="primary" data-testid="hit-source" onClick={() => showSource(hit)}>
          {t('drawingSet.showSource')}
        </button>
        <button onClick={onClose}>{t('plot.close')}</button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          dispatch(
            saveDrawingNote({
              ...{ id: crypto.randomUUID(), text: note.trim(), dxMm: 600, dyMm: -900 },
              anchor: { kind: hit.kind, id: hit.id },
            }),
          );
          setNote('');
        }}
      >
        <label>
          {t('drawingSet.newNote')}
          <input
            data-testid="note-text"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <button disabled={!note.trim()}>{t('drawingSet.addNote')}</button>
      </form>
    </section>
  );
}
function SectionRow({ row }: { row: DrawingSection }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const save = (c: Partial<DrawingSection>) => dispatch(saveDrawingSection({ ...row, ...c }));
  return (
    <div className="drawing-row" data-testid="section-row">
      <TextField
        label={t('drawingSet.sectionName')}
        value={row.name}
        onCommit={(v) => v.trim() && save({ name: v.trim().slice(0, 20) })}
      />
      <div className="drawing-coords">
        {(['a', 'b'] as const).flatMap((end) =>
          (['x', 'y'] as const).map((k) => (
            <NumberField
              key={end + k}
              label={t(`drawingSet.coord.${end}.${k}`)}
              value={row[end][k]}
              min={-1e7}
              onCommit={(v) => save({ [end]: { ...row[end], [k]: v } })}
            />
          )),
        )}
      </div>
      <div className="row">
        <button onClick={() => save({ a: row.b, b: row.a })}>{t('drawingSet.flip')}</button>
        <button onClick={() => dispatch(removeDrawingRow({ list: 'sections', id: row.id }))}>
          {t('action.delete')}
        </button>
      </div>
    </div>
  );
}
function ThroughOpening({ onAdd }: { onAdd: (a: Point, b: Point) => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const marks = [...openingMarks(p)].sort((a, b) => a[1].localeCompare(b[1]));
  if (!marks.length) return null;
  return (
    <SelectField
      label={t('drawingSet.through')}
      testId="section-through"
      value=""
      options={[['', t('drawingSet.choose')], ...marks]}
      onChange={(id) => {
        const s = id && sectionThrough(p, id as Id);
        if (s) onAdd(s.a, s.b);
      }}
    />
  );
}
function Notes({ rows }: { rows: readonly DrawingNote[] }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const name = useHitName();
  if (!rows.length) return null;
  return (
    <details>
      <summary>{t('drawingSet.notes', { n: rows.length })}</summary>
      {rows.map((r) => {
        const save = (c: Partial<DrawingNote>) => dispatch(saveDrawingNote({ ...r, ...c }));
        return (
          <div key={r.id} className="drawing-row" data-testid="note-row">
            <TextField
              label={name({ kind: r.anchor.kind, id: r.anchor.id as Id })}
              value={r.text}
              onCommit={(v) => v.trim() && save({ text: v.trim() })}
            />
            <div className="drawing-coords">
              {(['dxMm', 'dyMm'] as const).map((k) => (
                <NumberField
                  key={k}
                  label={t('drawingSet.' + k)}
                  value={r[k]}
                  min={-1e7}
                  onCommit={(v) => save({ [k]: v })}
                />
              ))}
            </div>
            <button onClick={() => dispatch(removeDrawingRow({ list: 'notes', id: r.id }))}>
              {t('action.delete')}
            </button>
          </div>
        );
      })}
    </details>
  );
}
function Issue(props: { sheets: SetSheet[]; dropped: string[]; disabled: boolean }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [note, setNote] = useState('');
  const issues = p.drawings?.issues ?? [];
  const changed = props.sheets.filter((s) => s.state !== 'issued').map((s) => s.number);
  return (
    <details>
      <summary>{t('drawingSet.issues', { n: issues.length })}</summary>
      <ul>
        {issues.map((x) => (
          <li key={x.id}>
            {t('drawingSet.revision.issued', {
              rev: x.rev,
              date: new Date(x.date + 'T12:00').toLocaleDateString('cs-CZ'),
            })}
            {x.note && ` · ${x.note}`}
          </li>
        ))}
      </ul>
      <p data-testid="issue-changes">
        {changed.length || props.dropped.length
          ? t('drawingSet.toIssue', { sheets: [...changed, ...props.dropped].join(', ') })
          : t('drawingSet.nothingNew')}
      </p>
      <p className="hint">{t('drawingSet.issueHint')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const now = new Date();
          const two = (n: number) => String(n).padStart(2, '0');
          dispatch(
            issueDrawings({
              ...{ id: crypto.randomUUID(), note: note.trim() },
              date: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`,
              sheets: Object.fromEntries(props.sheets.map((s) => [s.number, s.fingerprint])),
            }),
          );
          setNote('');
        }}
      >
        <label>
          {t('drawingSet.issueNote')}
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button
          data-testid="issue-set"
          disabled={
            props.disabled || !props.sheets.length || !(changed.length || props.dropped.length)
          }
        >
          {t('drawingSet.issue', { rev: (issues.at(-1)?.rev ?? 0) + 1 })}
        </button>
      </form>
    </details>
  );
}
function Download(props: { sheets: SetSheet[]; current: string | undefined; disabled: boolean }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [format, setFormat] = useState<SetExportOptions['format']>('pdf');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [trades, setTrades] = useState<ReadonlySet<FloorTrade>>(new Set());
  const [mono, setMono] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const { state, run, cancel } = useDrawingExport((f, o) =>
    downloadBytes(f.bytes, `${safe(f.title)}.${o.format}`, MIME[o.format]),
  );
  const offered = useMemo(
    () =>
      FLOOR_TRADES.filter((x) =>
        p.floorOrder.some((id) => p.floors[id] && floorHasTrade(p, id, x)),
      ),
    [p],
  );
  const flip = <T,>(s: ReadonlySet<T>, x: T) => {
    const next = new Set(s);
    if (!next.delete(x)) next.add(x);
    return next;
  };
  const wanted = props.sheets.map((s) => s.number).filter((n) => !off.has(n));
  const check = (label: string, on: boolean, change: () => void, id: string) => (
    <label key={id} className="drawing-check">
      <input type="checkbox" data-testid={id} checked={on} onChange={change} /> {label}
    </label>
  );
  return (
    <section data-testid="drawing-export">
      <h3>{t('drawingSet.export')}</h3>
      <SelectField
        label={t('drawingSet.fileFormat')}
        testId="export-format"
        value={format}
        options={(['pdf', 'dxf', 'svg'] as const).map((x) => [x, t('drawingSet.file.' + x)])}
        onChange={(v) => setFormat(v as typeof format)}
      />
      <details>
        <summary>{t('drawingSet.content', { n: wanted.length, all: props.sheets.length })}</summary>
        {props.sheets.map((s) =>
          check(
            `${s.number} ${s.title}`,
            !off.has(s.number),
            () => setOff(flip(off, s.number)),
            'export-sheet-' + s.number,
          ),
        )}
        {offered.length > 0 && <h4>{t('drawingSet.trades')}</h4>}
        {offered.map((x) =>
          check(
            t('floorDrawing.trade.' + x),
            trades.has(x),
            () => setTrades(flip(trades, x)),
            'export-trade-' + x,
          ),
        )}
      </details>
      {check(t('drawingSet.mono'), mono, () => setMono(!mono), 'export-mono')}
      {check(t('drawingSet.anonymous'), anonymous, () => setAnonymous(!anonymous), 'export-anon')}
      {state.kind === 'running' ? (
        <div className="row" role="status">
          <progress value={state.done} max={state.total || 1} />
          <button data-testid="export-cancel" onClick={cancel}>
            {t('drawingSet.cancel')}
          </button>
        </div>
      ) : (
        <button
          className="primary"
          data-testid="export-set"
          disabled={props.disabled || (!wanted.length && !trades.size)}
          onClick={() =>
            run({
              format,
              mono,
              anonymous,
              trades: offered.filter((x) => trades.has(x)),
              sheets: wanted,
            })
          }
        >
          {t('drawingSet.download')}
        </button>
      )}
      {format === 'pdf' && <p className="hint">{t('drawingSet.printHint')}</p>}
      {format === 'dxf' && <p className="hint">{t('drawingSet.dxfHint')}</p>}
      {state.kind === 'error' && <p role="alert">{t('drawingSet.failed', state)}</p>}
      {(state.kind === 'cancelled' || state.kind === 'outdated') && (
        <p role="status" data-testid="export-state">
          {t('drawingSet.' + state.kind)}
        </p>
      )}
      {state.kind === 'done' && (
        <div role="status" data-testid="export-state">
          <p>{t('drawingSet.saved', { n: state.file.sheets.length })}</p>
          {state.file.omitted.length > 0 && (
            <>
              <p>{t('drawingSet.omitted')}</p>
              <ul>
                {state.file.omitted.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
