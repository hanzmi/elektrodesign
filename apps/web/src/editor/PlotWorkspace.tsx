import {
  type Georef,
  type Id,
  PLOT_AREAS,
  PLOT_LISTS,
  PLOT_OBJECTS,
  type Plot,
  type PlotArea,
  type PlotList,
  type PlotObject,
  type PlotRow,
  type Point,
  TERRAIN_STATES,
  type TerrainState,
  emptyPlot,
  removePlotRow,
  savePlotRow,
  setPlotBoundary,
} from '@ed/core';
import { bbox, centroid, houseOutlines, moveHouse, openingViews, plotReport } from '@ed/geometry';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { PlotSurvey } from './PlotSurvey';
import { BASES, type Base, PlotBase } from './plot-base';
import { type View, fitView, toWorld, zoomAt } from './view';
import './plot-workspace.css';

type Tool = 'select' | 'boundary' | 'house' | PlotList;
type Spot = Point & { zMm: number };
type Picked = { list: PlotList; id: string } | { list: 'boundary'; id: 'boundary' };
const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const COLORS: Record<PlotArea['kind'], string> = {
  ...{ drive: '#a9a49a', path: '#c3bdb0', terrace: '#cfa97d', lawn: '#a9c58e' },
  ...{ planting: '#7fa36b', pool: '#7cc0dc' },
};
/** Zvolený podklad vydrží do zavření aplikace; bez volby se na mapový server nic neposílá. */
let lastBase: Base = 'none';
/** Oddálení až na okolí obce, px na mm. */
const MIN_SCALE = 0.0001;
const closed = (t: Tool) => t === 'boundary' || t === 'areas';

/** Pozemek: hranice, terén, zpevněné plochy, trasy a okolí domu. */
export function PlotWorkspace() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const error = useProjectStore((s) => s.commandError);
  const plot = p.plot ?? emptyPlot();
  const report = useMemo(() => plotReport(p), [p]);
  const [tool, setTool] = useState<Tool>('select');
  const [state, setState] = useState<TerrainState>('existing');
  const [area, setArea] = useState<PlotArea['kind']>('drive');
  const [object, setObject] = useState<PlotObject['kind']>('building');
  const [zMm, setZ] = useState<number | null>(null);
  const [draft, setDraft] = useState<Spot[]>([]);
  const [picked, pick] = useState<Picked | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const needsZ = tool === 'points' || tool === 'breaks' || tool === 'profiles';

  const [survey, setSurvey] = useState(false);
  const [base, setBaseState] = useState<Base>(lastBase);
  const setBase = (next: Base) => setBaseState((lastBase = next));
  /** Po nakreslení ze souřadnic se ukáže celý pozemek. */
  const [fit, setFit] = useState(0);

  const house = useMemo(() => houseOutlines(p), [p.floors, p.floorOrder, p.walls, p.wallNodes]);
  const choose = (next: Tool) => {
    setTool(next);
    setDraft([]);
    setNote(null);
  };
  // krok zpět mohl polohu domu zrušit
  const active = tool === 'house' && !p.georef ? 'select' : tool;
  const number = (list: PlotList) => plot[list].length + 1;
  const save = (row: Parameters<typeof savePlotRow>[0]) => {
    dispatch(savePlotRow(row));
    if (!useProjectStore.getState().commandError) pick({ list: row.list, id: row.row.id });
  };
  const finish = (points: Spot[]) => {
    setDraft([]);
    const id = crypto.randomUUID();
    const flat = points.map(({ x, y }) => ({ x, y }));
    if (tool === 'boundary') dispatch(setPlotBoundary({ boundary: flat }));
    else if (tool === 'breaks')
      save({
        list: 'breaks',
        row: { id, name: t('plot.new.breaks', { n: number('breaks') }), state, points },
      });
    else if (tool === 'profiles')
      save({
        list: 'profiles',
        row: { id, name: t('plot.new.profiles', { n: number('profiles') }), points },
      });
    else if (tool === 'areas')
      save({
        list: 'areas',
        row: {
          ...{ id, name: `${t('plot.area.' + area)} ${number('areas')}`, kind: area },
          ...{ polygon: flat, cut: area === 'pool', layers: [] },
        },
      });
    else if (tool === 'objects')
      save({
        list: 'objects',
        row: {
          ...{ id, name: `${t('plot.object.' + object)} ${number('objects')}`, kind: object },
          ...{ points: flat, baseMm: null, shadow: true },
          widthMm: object === 'tree' ? 4000 : object === 'hedge' ? 600 : 100,
          heightMm: object === 'building' || object === 'tree' ? 6000 : 1500,
        },
      });
  };
  const add = (q: Point, close: boolean) => {
    if (needsZ && zMm === null) return setNote(t('plot.needHeight'));
    setNote(null);
    const at = { x: Math.round(q.x), y: Math.round(q.y), zMm: zMm ?? 0 };
    if (tool === 'points')
      return save({ list: 'points', row: { id: crypto.randomUUID(), state, ...at } });
    if (tool === 'objects' && object === 'tree') return finish([at]);
    if (close && draft.length > 2) return finish(draft);
    setDraft([...draft, at]);
  };
  const ready =
    draft.length >= (closed(tool) || (tool === 'objects' && object === 'building') ? 3 : 2);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input,select,textarea,button')) return;
      if (e.key === 'Escape') {
        if (draft.length) setDraft([]);
        else choose('select');
      } else if (e.key === 'Enter' && ready) finish(draft);
      else if (e.key === 'Backspace' && draft.length) setDraft(draft.slice(0, -1));
      else if (e.key === 'Delete' && picked && picked.list !== 'boundary') {
        dispatch(removePlotRow(picked));
        pick(null);
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const rows = report?.areas ?? [];
  const warnings = report ? plotWarnings(plot, report, t) : [];
  return (
    <section className="plot-workspace" aria-label={t('plot.title')} data-testid="plot-page">
      <div className="plot-main">
        <div className="plot-tools" role="toolbar" aria-label={t('plot.tools')}>
          {(['select', 'boundary', ...PLOT_LISTS] as const).map((x) => (
            <button
              key={x}
              data-testid={'plot-tool-' + x}
              aria-pressed={tool === x}
              onClick={() => choose(x)}
            >
              {t('plot.tool.' + x)}
            </button>
          ))}
          {p.georef && house.length > 0 && (
            <button
              data-testid="plot-tool-house"
              aria-pressed={active === 'house'}
              onClick={() => choose('house')}
            >
              {t('plot.tool.house')}
            </button>
          )}
          <button
            data-testid="plot-survey-open"
            aria-expanded={survey}
            onClick={() => setSurvey(!survey)}
          >
            {t('plot.survey.open')}
          </button>
          {(tool === 'points' || tool === 'breaks') && (
            <SelectField
              label=""
              ariaLabel={t('plot.state')}
              testId="plot-state"
              value={state}
              options={TERRAIN_STATES.map((s) => [s, t('plot.states.' + s)])}
              onChange={(v) => setState(v as TerrainState)}
            />
          )}
          {tool === 'areas' && (
            <SelectField
              label=""
              ariaLabel={t('plot.kind')}
              testId="plot-area-kind"
              value={area}
              options={PLOT_AREAS.map((s) => [s, t('plot.area.' + s)])}
              onChange={(v) => setArea(v as PlotArea['kind'])}
            />
          )}
          {tool === 'objects' && (
            <SelectField
              label=""
              ariaLabel={t('plot.kind')}
              testId="plot-object-kind"
              value={object}
              options={PLOT_OBJECTS.map((s) => [s, t('plot.object.' + s)])}
              onChange={(v) => setObject(v as PlotObject['kind'])}
            />
          )}
          {needsZ && (
            <OptionalNumberField
              label={t('plot.height')}
              testId="plot-height"
              min={-50_000}
              value={zMm}
              placeholder={t('plot.heightPlaceholder')}
              onCommit={setZ}
            />
          )}
          {draft.length > 0 && (
            <>
              <button
                className="primary"
                data-testid="plot-finish"
                disabled={!ready}
                onClick={() => finish(draft)}
              >
                {t('plot.finish')}
              </button>
              <button onClick={() => setDraft(draft.slice(0, -1))}>{t('plot.back')}</button>
            </>
          )}
        </div>
        {note && <p role="alert">{note}</p>}
        {active === 'house' && <p className="plot-note">{t('plot.houseHint')}</p>}
        <PlotMap
          plot={plot}
          house={house}
          draft={draft}
          geo={p.georef}
          base={base}
          onBase={(next) => {
            setBase(next);
            if (next !== 'none' && !p.georef) setSurvey(true);
          }}
          fit={fit}
          moving={active === 'house'}
          onMove={(dxMm, dyMm) => {
            dispatch(moveHouse({ dxMm, dyMm, topAzimuthDeg: p.georef!.topAzimuthDeg }));
            return !useProjectStore.getState().commandError;
          }}
          drawing={active !== 'select' && active !== 'house'}
          closed={closed(tool)}
          picked={picked}
          onPick={pick}
          onAdd={add}
          empty={t('plot.empty')}
        />
      </div>
      <aside className="plot-side">
        {error && <p role="alert">{t('editor.commandRejected', { message: error })}</p>}
        <p className="hint">{t('plot.hint')}</p>
        {survey && <PlotSurvey onDrawn={() => setFit(fit + 1)} />}
        {picked && (
          <RowForm
            key={picked.list + picked.id}
            plot={plot}
            picked={picked}
            onClose={() => pick(null)}
          />
        )}
        {warnings.length > 0 && (
          <section data-testid="plot-warnings">
            <h3>{t('plot.warnings')}</h3>
            <ul>
              {warnings.map((w) => (
                <li key={w.text}>
                  <button onClick={() => w.at && pick(w.at)}>{w.text}</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {report && report.boundaryM2 > 0 && (
          <p data-testid="plot-boundary">
            {t('plot.boundaryArea', { m2: fmt(report.boundaryM2) })}{' '}
            <button onClick={() => pick({ list: 'boundary', id: 'boundary' })}>
              {t('plot.edit')}
            </button>
          </p>
        )}
        {rows.length > 0 && (
          <table data-testid="plot-areas">
            <caption>{t('plot.areas')}</caption>
            <thead>
              <tr>
                <th>{t('plot.name')}</th>
                <th>{t('plot.projected')}</th>
                <th>{t('plot.sloped')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button onClick={() => pick({ list: 'areas', id: r.id })}>
                      {plot.areas.find((a) => a.id === r.id)?.name}
                    </button>
                  </td>
                  <td>{fmt(r.projectedM2)} m²</td>
                  <td>
                    {r.slopedM2 === null
                      ? t('plot.noTerrain', { pct: fmt(r.coveredPct, 0) })
                      : `${fmt(r.slopedM2)} m²`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {report?.earth && (
          <p data-testid="plot-earth">
            {t('plot.earth', {
              cut: fmt(report.earth.cutM3),
              fill: fmt(report.earth.fillM3),
              m2: fmt(report.earth.areaM2),
            })}
          </p>
        )}
        {(report?.profiles.length ?? 0) > 0 && (
          <section data-testid="plot-profiles">
            <h3>{t('plot.profiles')}</h3>
            {report!.profiles.map((r) => (
              <div key={r.id}>
                <button onClick={() => pick({ list: 'profiles', id: r.id })}>
                  {plot.profiles.find((x) => x.id === r.id)?.name}
                </button>
                <ol>
                  {r.segments.map((s, i) => (
                    <li key={i}>
                      {fmt(s.lengthMm / 1000)} m ·{' '}
                      {s.pct === null
                        ? t('plot.noSlope', { mm: fmt(s.riseMm, 0) })
                        : `${fmt(s.pct)} %`}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </section>
        )}
        <section>
          {(['breaks', 'objects'] as const).map((list) =>
            plot[list].length ? (
              <div key={list}>
                <h3>{t('plot.tool.' + list)}</h3>
                <ul>
                  {plot[list].map((x) => (
                    <li key={x.id}>
                      <button onClick={() => pick({ list, id: x.id })}>{x.name}</button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </section>
      </aside>
    </section>
  );
}

function plotWarnings(
  plot: Plot,
  report: NonNullable<ReturnType<typeof plotReport>>,
  t: ReturnType<typeof useTranslation>['t'],
) {
  const out: { text: string; at: Picked | null }[] = report.issues.map((i) => ({
    text: t('plot.issue.' + i.code, { n: i.n, state: t('plot.states.' + i.state) }),
    at: null,
  }));
  for (const r of report.profiles) {
    const row = plot.profiles.find((x) => x.id === r.id)!;
    const at = { list: 'profiles', id: r.id } as const;
    if (r.thresholdMm !== null && Math.abs(r.thresholdMm) > 1)
      out.push({
        text: t('plot.issue.' + (r.thresholdMm > 0 ? 'thresholdUp' : 'thresholdDown'), {
          name: row.name,
          mm: fmt(Math.abs(r.thresholdMm), 0),
        }),
        at,
      });
    for (const s of r.steps)
      out.push({
        text: t('plot.issue.' + (s.mm > 0 ? 'above' : 'below'), {
          ...{ name: row.name, n: s.index + 1 },
          mm: fmt(Math.abs(s.mm), 0),
        }),
        at,
      });
  }
  for (const o of report.objects)
    if (o.baseMm === null)
      out.push({
        text: t('plot.issue.noBase', { name: plot.objects.find((x) => x.id === o.id)!.name }),
        at: { list: 'objects', id: o.id },
      });
  return out;
}

function PlotMap(props: {
  plot: Plot;
  house: Point[][];
  draft: Spot[];
  geo: Georef | undefined;
  base: Base;
  onBase: (b: Base) => void;
  /** Změna čísla vrátí výřez na celý pozemek. */
  fit: number;
  /** Tažením domu se mění jeho místo na pozemku. */
  moving: boolean;
  onMove: (dxMm: number, dyMm: number) => boolean;
  drawing: boolean;
  closed: boolean;
  picked: Picked | null;
  onPick: (x: Picked | null) => void;
  onAdd: (q: Point, close: boolean) => void;
  empty: string;
}) {
  const { t } = useTranslation();
  const { plot, house, draft, drawing, picked, geo, base } = props;
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [manual, setManual] = useState<View | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [shift, setShift] = useState<Point | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    view: View;
    moved: boolean;
    house: boolean;
  } | null>(null);
  useEffect(() => setManual(null), [props.fit]);
  useLayoutEffect(() => {
    const el = svg.current!;
    const o = new ResizeObserver(() =>
      setSize({ width: el.clientWidth || 800, height: el.clientHeight || 500 }),
    );
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const bounds = useMemo(() => {
    const own = [
      ...house.flat(),
      ...plot.boundary,
      ...plot.points,
      ...plot.breaks.flatMap((x) => x.points),
      ...plot.areas.flatMap((x) => x.polygon),
      ...plot.profiles.flatMap((x) => x.points),
      ...plot.objects.flatMap((x) => x.points),
    ];
    // prázdný pozemek má kolem domu 10 m místa na kreslení
    const b = own.length ? own : [{ x: 0, y: 0 }];
    const pad = plot.boundary.length ? 1500 : 10_000;
    const xs = b.map((q) => q.x);
    const ys = b.map((q) => q.y);
    return [
      { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad },
      { x: Math.max(...xs) + pad, y: Math.max(...ys) + pad },
    ];
  }, [plot, house]);
  const view = manual ?? fitView(bounds, size.width, size.height, 12);
  const px = 1 / view.scale;
  const at = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || !e.deltaY) return;
      e.preventDefault();
      setManual((v) => zoomAt(v ?? view, at(e), e.deltaY < 0 ? 1.15 : 1 / 1.15, MIN_SCALE));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  const zoom = (k: number) =>
    setManual(zoomAt(view, { x: size.width / 2, y: size.height / 2 }, k, MIN_SCALE));
  const line = (r: readonly Point[]) => r.map((q) => `${q.x},${q.y}`).join(' ');
  const on = (x: Picked) => ({
    'data-plot-id': x.id,
    'data-plot-list': x.list,
    opacity: picked && picked.id !== x.id ? 0.65 : 1,
  });
  const first = draft[0];
  const online = geo && base !== 'none';
  const onHouse = (q: Point) => {
    if (!props.moving || !house.length) return false;
    const b = bbox(house.flat());
    const w = toWorld(view, q);
    return w.x >= b.minX && w.x <= b.maxX && w.y >= b.minY && w.y <= b.maxY;
  };
  return (
    <div className="plot-map">
      {online && <PlotBase geo={geo} base={base} view={view} {...size} />}
      <svg
        ref={svg}
        aria-label={t('plot.map')}
        data-testid="plot-map"
        className={drawing ? 'pick' : props.moving ? 'move' : ''}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          const q = at(e);
          drag.current = { ...q, view, moved: false, house: onHouse(q) };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const q = at(e);
          if (!d) {
            if (drawing) setCursor(toWorld(view, q));
            return;
          }
          if (!d.moved && Math.hypot(q.x - d.x, q.y - d.y) < 5) return;
          d.moved = true;
          if (d.house)
            return setShift({ x: (q.x - d.x) / d.view.scale, y: (q.y - d.y) / d.view.scale });
          setManual({ ...d.view, x: d.view.x + q.x - d.x, y: d.view.y + q.y - d.y });
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d?.house && d.moved && shift) {
            const by = { x: Math.round(shift.x), y: Math.round(shift.y) };
            setShift(null);
            // pozemek zůstane na obrazovce na místě, posune se jen dům
            if (props.onMove(by.x, by.y))
              setManual({ ...view, x: view.x + by.x * view.scale, y: view.y + by.y * view.scale });
            return;
          }
          if (!d || d.moved || props.moving) return;
          const q = toWorld(view, at(e));
          if (drawing) {
            // při kreslení se výřez nesmí pod rukou pohnout
            setManual(view);
            const close = !!first && Math.hypot(q.x - first.x, q.y - first.y) < px * 12;
            return props.onAdd(snap(q, [...house.flat(), ...plot.boundary], px * 10), close);
          }
          const el = document
            .elementsFromPoint(e.clientX, e.clientY)
            .find((x) => x instanceof SVGElement && x.dataset['plotId']) as SVGElement | undefined;
          props.onPick(
            el ? ({ list: el.dataset['plotList'], id: el.dataset['plotId'] } as Picked) : null,
          );
        }}
        onPointerCancel={() => {
          drag.current = null;
          setShift(null);
        }}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          {plot.boundary.length > 2 && (
            <polygon
              {...on({ list: 'boundary', id: 'boundary' })}
              points={line(plot.boundary)}
              fill="#eef4e8"
              fillOpacity={online ? 0.25 : 1}
              stroke="#b4232a"
              strokeWidth={px * 2}
              strokeDasharray={`${px * 12} ${px * 4} ${px * 2} ${px * 4}`}
            />
          )}
          {plot.areas.map((a) => (
            <polygon
              key={a.id}
              {...on({ list: 'areas', id: a.id })}
              points={line(a.polygon)}
              fill={COLORS[a.kind]}
              fillOpacity={0.75}
              stroke="#516572"
              strokeWidth={px}
            />
          ))}
          {plot.objects.map((x) =>
            x.kind === 'building' ? (
              <polygon
                key={x.id}
                {...on({ list: 'objects', id: x.id })}
                points={line(x.points)}
                fill="#c8ced3"
                stroke="#516572"
                strokeWidth={px}
              />
            ) : x.kind === 'tree' ? (
              <circle
                key={x.id}
                {...on({ list: 'objects', id: x.id })}
                cx={x.points[0]!.x}
                cy={x.points[0]!.y}
                r={x.widthMm / 2}
                fill="#7fa36b"
                fillOpacity={0.6}
                stroke="#4c7038"
                strokeWidth={px}
              />
            ) : (
              <polyline
                key={x.id}
                {...on({ list: 'objects', id: x.id })}
                points={line(x.points)}
                fill="none"
                stroke={x.kind === 'hedge' ? '#4c7038' : '#6b5b4b'}
                strokeWidth={Math.max(x.widthMm, px * 4)}
              />
            ),
          )}
          <g
            data-testid="plot-house"
            transform={shift ? `translate(${shift.x} ${shift.y})` : undefined}
            pointerEvents="none"
          >
            {house.map((o, i) => (
              <polygon
                key={i}
                points={line(o)}
                fill={props.moving ? '#087fc2' : online ? '#1f3a5f' : '#8a98a5'}
              />
            ))}
          </g>
          {plot.breaks.map((b) => (
            <polyline
              key={b.id}
              {...on({ list: 'breaks', id: b.id })}
              points={line(b.points)}
              fill="none"
              stroke={b.state === 'designed' ? '#b35900' : '#5c4633'}
              strokeWidth={px * 3}
              strokeDasharray={`${px * 9} ${px * 4}`}
            />
          ))}
          {plot.profiles.map((b) => (
            <polyline
              key={b.id}
              {...on({ list: 'profiles', id: b.id })}
              points={line(b.points)}
              fill="none"
              stroke="#087fc2"
              strokeWidth={px * 4}
            />
          ))}
          {plot.points.map((q) => (
            <g key={q.id} {...on({ list: 'points', id: q.id })}>
              <circle
                data-plot-id={q.id}
                data-plot-list="points"
                cx={q.x}
                cy={q.y}
                r={px * (picked?.id === q.id ? 7 : 5)}
                fill={q.state === 'designed' ? '#f2a65a' : 'white'}
                stroke="#5c4633"
                strokeWidth={px * 1.5}
              />
              <text x={q.x + px * 8} y={q.y - px * 6} fontSize={px * 12} fill="#3c4a56">
                {(q.zMm > 0 ? '+' : '') + fmt(q.zMm / 1000, 3)}
              </text>
            </g>
          ))}
          {draft.length > 0 && (
            <>
              <polyline
                points={line(cursor ? [...draft, cursor] : draft)}
                fill={props.closed ? '#008cff18' : 'none'}
                stroke="#087fc2"
                strokeWidth={px * 2}
                pointerEvents="none"
              />
              {draft.map((q, i) => (
                <circle
                  key={i}
                  cx={q.x}
                  cy={q.y}
                  r={px * (i ? 4 : 6)}
                  fill="white"
                  stroke="#087fc2"
                  strokeWidth={px * 2}
                  pointerEvents="none"
                />
              ))}
            </>
          )}
        </g>
      </svg>
      {!house.length && !plot.boundary.length && !draft.length && (
        <p className="base-empty">{props.empty}</p>
      )}
      <div className="plot-base-pick">
        <SelectField
          label=""
          ariaLabel={t('plot.online.label')}
          testId="plot-base-select"
          value={base}
          options={BASES.map((b) => [b, t('plot.online.' + b)])}
          onChange={(v) => props.onBase(v as Base)}
        />
        {base !== 'none' && (
          <small role="status">{t(geo ? 'plot.online.sent' : 'plot.online.needPlace')}</small>
        )}
      </div>
      <div className="plot-zoom">
        <button aria-label={t('plot.zoomOut')} onClick={() => zoom(0.8)}>
          −
        </button>
        <button aria-label={t('plot.zoomIn')} onClick={() => zoom(1.25)}>
          +
        </button>
        <button onClick={() => setManual(null)}>{t('plot.fit')}</button>
      </div>
    </div>
  );
}
function snap(q: Point, to: readonly Point[], within: number) {
  const near = to
    .map((v) => ({ v, d: Math.hypot(v.x - q.x, v.y - q.y) }))
    .sort((a, b) => a.d - b.d)[0];
  return near && near.d <= within ? near.v : q;
}

/** Vlastnosti vybraného prvku a souřadnice jeho bodů. */
function RowForm({ plot, picked, onClose }: { plot: Plot; picked: Picked; onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  if (picked.list === 'boundary')
    return (
      <section className="plot-form" data-testid="plot-form">
        <h3>{t('plot.tool.boundary')}</h3>
        <Points
          points={plot.boundary}
          onChange={(boundary) => dispatch(setPlotBoundary({ boundary }))}
        />
        <button
          onClick={() => {
            dispatch(setPlotBoundary({ boundary: [] }));
            onClose();
          }}
        >
          {t('action.delete')}
        </button>
      </section>
    );
  const { list, id } = picked;
  const row = (plot[list] as { id: string }[]).find((x) => x.id === id);
  if (!row) return null;
  const save = (c: object) =>
    dispatch(savePlotRow({ list, row: { ...row, ...c } } as Parameters<typeof savePlotRow>[0]));
  const drop = (key: string) => {
    const rest = { ...row } as Record<string, unknown>;
    delete rest[key];
    dispatch(savePlotRow({ list, row: rest } as unknown as Parameters<typeof savePlotRow>[0]));
  };
  const named = row as { id: string; name?: string };
  const text = (key: 'product', value: string | undefined) => (
    <TextField
      label={t('plot.product')}
      testId="plot-product"
      value={value ?? ''}
      placeholder={t('plot.productHint')}
      onCommit={(v) => (v.trim() ? save({ [key]: v.trim() }) : drop(key))}
    />
  );
  return (
    <section className="plot-form" data-testid="plot-form">
      <h3>{named.name ?? t('plot.tool.' + list)}</h3>
      {named.name !== undefined && (
        <TextField
          label={t('plot.name')}
          testId="plot-name"
          value={named.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
      )}
      {(list === 'points' || list === 'breaks') && (
        <SelectField
          label={t('plot.state')}
          value={(row as PlotRow<'points'>).state}
          options={TERRAIN_STATES.map((s) => [s, t('plot.states.' + s)])}
          onChange={(v) => save({ state: v })}
        />
      )}
      {list === 'points' && (
        <Points points={[row as PlotRow<'points'>]} onChange={([q]) => save(q!)} />
      )}
      {(list === 'breaks' || list === 'profiles') && (
        <Points
          points={(row as PlotRow<'breaks'>).points}
          onChange={(points) => save({ points })}
        />
      )}
      {list === 'profiles' && (
        <Threshold row={row as PlotRow<'profiles'>} save={save} drop={drop} />
      )}
      {list === 'areas' && (
        <AreaFields row={row as PlotArea} save={save}>
          {text('product', (row as PlotArea).product)}
        </AreaFields>
      )}
      {list === 'objects' && (
        <ObjectFields row={row as PlotObject} save={save}>
          {text('product', (row as PlotObject).product)}
        </ObjectFields>
      )}
      <div className="row">
        <button
          data-testid="plot-remove"
          onClick={() => {
            dispatch(removePlotRow({ list, id }));
            onClose();
          }}
        >
          {t('action.delete')}
        </button>
        <button onClick={onClose}>{t('plot.close')}</button>
      </div>
      {list === 'areas' && p.plot && <p className="hint">{t('plot.areaHint')}</p>}
    </section>
  );
}
function Points<T extends Point & { zMm?: number }>({
  points,
  onChange,
}: {
  points: readonly T[];
  onChange: (points: T[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <details open={points.length < 3 || undefined}>
      <summary>{t('plot.points', { n: points.length })}</summary>
      {points.map((q, i) => (
        <div className="plot-point" key={i}>
          {(['x', 'y', ...('zMm' in q ? (['zMm'] as const) : [])] as const).map((k) => (
            <NumberField
              key={k}
              label={t('plot.coord.' + k)}
              testId={`plot-${k}-${i}`}
              value={q[k]!}
              min={-1e7}
              onCommit={(v) => onChange(points.map((r, j) => (j === i ? { ...r, [k]: v } : r)))}
            />
          ))}
        </div>
      ))}
    </details>
  );
}
function Threshold({
  row,
  save,
  drop,
}: {
  row: PlotRow<'profiles'>;
  save: (c: object) => void;
  drop: (key: string) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const view = openingViews(p);
  const end = row.points.at(-1)!;
  const doors = Object.values(p.openings)
    .filter((o) => p.walls[o.wallId]?.type === 'exterior' && o.kind !== 'window')
    .flatMap((o) => {
      const v = view(o.id);
      return v ? [{ o, m: Math.hypot(v.center.x - end.x, v.center.y - end.y) / 1000 }] : [];
    })
    .sort((a, b) => a.m - b.m);
  return (
    <SelectField
      label={t('plot.threshold')}
      testId="plot-threshold"
      value={row.toOpeningId ?? ''}
      options={[
        ['', t('plot.noThreshold')],
        ...doors.map(({ o, m }): [Id, string] => [
          o.id,
          t('plot.door', { name: o.code ?? t('plot.unnamedDoor'), m: fmt(m, 1) }),
        ]),
      ]}
      onChange={(v) => (v ? save({ toOpeningId: v }) : drop('toOpeningId'))}
    />
  );
}
function AreaFields({
  row: a,
  save,
  children,
}: {
  row: PlotArea;
  save: (c: Partial<PlotArea>) => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [layer, setLayer] = useState({ name: '', mm: null as number | null });
  const report = plotReport(useProjectStore((s) => s.project));
  const own = report?.areas.find((x) => x.id === a.id);
  return (
    <>
      <SelectField
        label={t('plot.kind')}
        value={a.kind}
        options={PLOT_AREAS.map((s) => [s, t('plot.area.' + s)])}
        onChange={(v) => save({ kind: v as PlotArea['kind'] })}
      />
      <label>
        <input type="checkbox" checked={a.cut} onChange={(e) => save({ cut: e.target.checked })} />{' '}
        {t('plot.cut')}
      </label>
      {children}
      <h4>{t('plot.layers')}</h4>
      <ul>
        {a.layers.map((l, i) => (
          <li key={i}>
            {l.name} · {fmt(l.thicknessMm)} mm · {fmt(own?.layers[i]?.m3 ?? 0)} m³{' '}
            <button onClick={() => save({ layers: a.layers.filter((_, j) => j !== i) })}>
              {t('action.delete')}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="plot-point"
        onSubmit={(e) => {
          e.preventDefault();
          if (!layer.name.trim() || !layer.mm || layer.mm <= 0) return;
          save({ layers: [...a.layers, { name: layer.name.trim(), thicknessMm: layer.mm }] });
          setLayer({ name: '', mm: null });
        }}
      >
        <label>
          {t('plot.layerName')}
          <input
            value={layer.name}
            onChange={(e) => setLayer({ ...layer, name: e.target.value })}
          />
        </label>
        <label>
          {t('plot.layerMm')}
          <input
            type="number"
            min={1}
            value={layer.mm ?? ''}
            onChange={(e) => setLayer({ ...layer, mm: e.target.valueAsNumber || null })}
          />
        </label>
        <button>{t('plot.addLayer')}</button>
      </form>
    </>
  );
}
function ObjectFields({
  row: o,
  save,
  children,
}: {
  row: PlotObject;
  save: (c: Partial<PlotObject>) => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const report = plotReport(useProjectStore((s) => s.project));
  const base = report?.objects.find((x) => x.id === o.id)?.baseMm;
  const c = o.points.length > 2 ? centroid(o.points) : o.points[0]!;
  return (
    <>
      <NumberField
        label={t('plot.objectHeight')}
        testId="plot-object-height"
        min={1}
        value={o.heightMm}
        onCommit={(v) => save({ heightMm: v })}
      />
      {o.kind !== 'building' && (
        <NumberField
          label={t(o.kind === 'tree' ? 'plot.crown' : 'plot.thickness')}
          min={1}
          value={o.widthMm}
          onCommit={(v) => save({ widthMm: v })}
        />
      )}
      <OptionalNumberField
        label={t('plot.base')}
        min={-50_000}
        value={o.baseMm}
        placeholder={
          base == null ? t('plot.baseUnknown') : t('plot.baseTerrain', { mm: fmt(base, 0) })
        }
        onCommit={(v) => save({ baseMm: v })}
      />
      <label>
        <input
          type="checkbox"
          data-testid="plot-shadow"
          checked={o.shadow}
          onChange={(e) => save({ shadow: e.target.checked })}
        />{' '}
        {t('plot.castShadow')}
      </label>
      {children}
      <small>{t('plot.centre', { x: fmt(c.x / 1000), y: fmt(c.y / 1000) })}</small>
    </>
  );
}
