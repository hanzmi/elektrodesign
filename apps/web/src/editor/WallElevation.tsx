import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Room, Wall } from '@ed/core';
import { CableEntry } from './CableEntry';
import { BandLegend, installationBands } from './InstallationBands';
import { useCables, useRoutingOptions } from './routing';
import {
  elevationMove,
  elevationDimensions,
  setHorizontalDepth,
  oppositeChecks,
  schematicWireDepth,
  sectionContents,
  updateDevice,
  elevationWiring,
  sectionGaps,
  wallElevation,
} from '@ed/geometry';
import { useProjectStore } from '../store';
import { useCatalog } from '../catalog';
import './wall-elevation.css';

export function WallElevation({ wall }: { wall: Wall }) {
  const { t } = useTranslation();
  const modal = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          modal.current?.showModal();
        }}
      >
        {t('elevation.title')}
      </button>
      <dialog
        ref={modal}
        className="elevation"
        aria-label={t('elevation.title')}
        onClose={() => setOpen(false)}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {open && <Drawing wall={wall} close={() => modal.current?.close()} />}
      </dialog>
    </>
  );
}

function Drawing({ wall, close }: { wall: Wall; close: () => void }) {
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const project = useProjectStore((s) => s.project);
  const [bands, showBands] = useState(false);
  const { profile } = useRoutingOptions();
  const [reverse, flip] = useState(false);
  const side = reverse ? 'left' : 'right';
  const view = wallElevation(project, wall, side);
  const { list } = useCables();
  const [showSleeves, setShowSleeves] = useState(true);
  const { lines, missing, connected, missingEntry, sleeves } = elevationWiring(
    project,
    wall,
    side,
    view,
    list,
  );
  const { length, openings, devices } = view;
  const { heightMm: h, thicknessMm: d } = wall;
  const [position, setPosition] = useState(length / 2);
  const x = reverse ? length - position : position;
  const move = (v: number) => setPosition(Math.max(0, Math.min(length, reverse ? length - v : v)));
  const dispatch = useProjectStore((s) => s.dispatch);
  const { frames, wires } = sectionContents(view, lines, x);
  const otherSide = reverse ? 'right' : 'left';
  const back = wallElevation(project, wall, otherSide);
  const backLines = elevationWiring(project, wall, otherSide, back, list).lines;
  const opposite = sectionContents(back, backLines, length - x);
  const { pairs, risks } = oppositeChecks(
    { devices, lines },
    { devices: back.devices, lines: backLines },
    length,
    d,
  );
  const alerts = pairs.filter((p) => p.gap <= 0);
  const horizontal = wall.horizontalDepthMm?.[side];
  const runs = lines.filter((l) => Math.abs(l.x - l.x2) > 0.01 && Math.abs(l.z - l.z2) < 0.01);
  const [pickedHeight, pickHeight] = useState<number | null>(null);
  const crossings = wires.filter(
    (l) =>
      l.cross &&
      Math.abs(l.x - l.x2) > 0.01 &&
      runs.some((r) => r.x === l.x && r.x2 === l.x2 && Math.abs(r.z - l.z) < 0.01),
  );
  const crossing = crossings.find((l) => l.z === pickedHeight) ?? crossings[0];
  const sectionId = useId();
  const [detail, setDetail] = useState(true);
  const [focusId, setFocusId] = useState('');
  const focus = (id: string, v: number) => {
    pickHeight(null);
    setFocusId(id);
    move(v);
    setDetail(true);
  };
  const active =
    pickedHeight !== null && crossing?.z === pickedHeight
      ? undefined
      : (frames.find((f) => f.id === focusId) ?? frames[0]);
  const nearest = pairs.filter((p) => p.id === active?.id).sort((a, b) => a.gap - b.gap)[0];
  const gaps = sectionGaps(view, x);
  const unit = Math.max(length / 630, h / 320, d / 110);
  const scale = 1 / unit;
  const width = length * scale,
    height = h * scale,
    depth = d * scale;
  const [dimensions, setDimensions] = useState(true);
  type Axis = 'x' | 'heightMm';
  const [edit, setEdit] = useState<{ axis: Axis; mm: number; id: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const candidates = (axis: Axis, mm: number) =>
    devices
      .filter((d) => d.heightMm !== null && Math.round(d[axis]!) === mm)
      .sort((a, b) => a.x - b.x);
  const options = edit ? candidates(edit.axis, edit.mm) : [];
  const selected = options.find((o) => o.id === edit?.id);
  const editor = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const editProps = (axis: Axis, mm: number) => {
    const choices = candidates(axis, mm);
    if (!choices.length) return {};
    const open = () => {
      setInvalid(false);
      setEdit({ axis, mm, id: choices.length === 1 ? choices[0]!.id : '' });
      editor.current?.showModal();
      requestAnimationFrame(() => field.current?.select());
    };
    return {
      role: 'button',
      tabIndex: 0,
      className: 'editable-dimension',
      onClick: open,
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      },
    };
  };
  const dims = elevationDimensions(view, lines, h, scale);
  const showDims = dimensions && dims.left.count > 0;
  const topMargin = showDims ? 26 + dims.left.count * 22 : 34;
  const leftMargin = showDims ? 68 + dims.above.count * 56 : 64;
  const wireX = (mm?: number | null) => (mm ?? schematicWireDepth(d)) * scale;
  const rows = [
    ...openings.map((o) => ({
      id: o.id,
      x: o.x,
      name: t(`openingKind.${o.kind}`),
      size:
        o.kind === 'door' && o.doorSize
          ? 'Dveře ' +
            o.doorSize.widthMm +
            ' × ' +
            o.doorSize.heightMm +
            ' · otvor ' +
            o.widthMm +
            ' × ' +
            o.heightMm
          : o.widthMm + ' × ' + o.heightMm,
      height: o.sillMm,
    })),
    ...devices.map((o) => ({
      id: o.id,
      x: o.x,
      name: byCode.get(o.code)?.name ?? o.code,
      size: 'Ø ' + o.diameter + ' mm',
      height: o.heightMm,
    })),
  ].sort((a, b) => a.x - b.x);
  const [pdf, setPdf] = useState<'ready' | 'busy' | 'failed'>('ready');
  async function savePdf() {
    setPdf('busy');
    try {
      const { exportWallPdf } = await import('../export/wall-pdf');
      await exportWallPdf({ project, wall, side, cut: x, list, byCode, t });
      setPdf('ready');
    } catch {
      setPdf('failed');
    }
  }
  return (
    <>
      <dialog
        ref={editor}
        className="dimension-edit"
        aria-label={t('wallDims.edit')}
        onClose={(e) => {
          e.stopPropagation();
          setEdit(null);
        }}
      >
        {edit && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!selected) return;
              const value = field.current!.valueAsNumber;
              const cmd = elevationMove(project, wall, side, selected.id, edit.axis, value);
              if (!cmd) {
                setInvalid(true);
                return;
              }
              dispatch(cmd);
              if (useProjectStore.getState().commandError) {
                setInvalid(true);
                return;
              }
              useProjectStore.setState({ elevationTarget: selected.id });
              const keepDetail = detail && Boolean(active || crossing);
              focus(selected.id, edit.axis === 'x' ? value : selected.x);
              setDetail(keepDetail);
              editor.current?.close();
            }}
          >
            <strong>{t('wallDims.edit')}</strong>
            <label>
              {t('wallDims.target')}
              <select
                required
                value={edit.id}
                onChange={(e) => {
                  setEdit({ ...edit, id: e.target.value });
                  setInvalid(false);
                }}
              >
                <option value="" disabled>
                  —
                </option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {byCode.get(o.code)?.name ?? o.code} · {Math.round(o.x)} ×{' '}
                    {Math.round(o.heightMm!)} mm
                  </option>
                ))}
              </select>
            </label>
            {selected && project.devices[selected.id]?.placement.kind === 'assembly' && (
              <small>{t('wallDims.frame')}</small>
            )}
            <label>
              {t(`wallDims.${edit.axis}`)}
              <input
                type="number"
                ref={field}
                min={0}
                max={edit.axis === 'x' ? length : h}
                step="any"
                required
                defaultValue={edit.mm}
                onChange={() => setInvalid(false)}
              />
            </label>
            {invalid && <div role="alert">{t('wallDims.error')}</div>}
            <div>
              <button type="submit" disabled={!selected}>
                {t('wallDims.apply')}
              </button>{' '}
              <button type="button" onClick={() => editor.current?.close()}>
                {t('wallDims.cancel')}
              </button>
            </div>
          </form>
        )}
      </dialog>
      <div className="elev-head">
        <strong>{t('elevation.title')}</strong>
        <label>
          <input type="checkbox" checked={bands} onChange={(e) => showBands(e.target.checked)} />{' '}
          {t('model3.bands')}
        </label>
        {sleeves.length > 0 && (
          <label style={{ color: '#7527ad' }}>
            <input
              type="checkbox"
              checked={showSleeves}
              onChange={(e) => setShowSleeves(e.target.checked)}
            />{' '}
            {t('model3.sleeves')}
          </label>
        )}
        {dims.left.count > 0 && (
          <button onClick={() => setDimensions(!dimensions)}>
            {t(dimensions ? 'wallDims.hide' : 'wallDims.show')}
          </button>
        )}
        <button disabled={pdf === 'busy'} onClick={() => void savePdf()}>
          {t(pdf === 'busy' ? 'wallPdf.working' : 'wallPdf.save')}
        </button>
        <button onClick={() => flip(!reverse)}>{t('elevation.flip')}</button>
        <button onClick={close}>{t('elevation.close')}</button>
      </div>
      {bands && <BandLegend project={project} profile={profile} />}
      {pdf === 'failed' && <p role="alert">{t('wallPdf.error')}</p>}
      <p>
        {t(`elevation.${side}`)} · {t('elevation.axis')} {Math.round(length)} mm
      </p>
      {(back.devices.length > 0 || backLines.length > 0) && (
        <div className="opposite-note">{t('opposite.both')}</div>
      )}
      {(alerts.length > 0 || risks.length > 0) && (
        <div className="cut-alerts">
          {alerts.map((a) => (
            <button key={a.id + a.other} onClick={() => focus(a.id, a.x)}>
              {a.gap === 0
                ? t('opposite.touch')
                : t('opposite.overlap') + ' ' + Number((-a.gap).toFixed(2)) + ' mm'}{' '}
              · {t('opposite.at')} {Math.round(a.x)} mm{' '}
              {(project.devices[a.id]?.frameDepthMm == null ||
                project.devices[a.other]?.frameDepthMm == null) &&
                '(' + t('recess.estimate') + ')'}
            </button>
          ))}
          {risks.map((v) => (
            <button key={v} onClick={() => move(v)}>
              {t('opposite.risk')} · {t('opposite.at')} {Math.round(v)} mm
            </button>
          ))}
          {risks.length > 0 && (
            <small>{t('opposite.check', { depth: schematicWireDepth(d) })}</small>
          )}
        </div>
      )}
      {showDims && <small>{t('wallDims.note')}</small>}
      <div className="elev-views">
        <svg
          className="elev-main"
          role="img"
          aria-label={t('elevation.title')}
          viewBox={`-${leftMargin} -${topMargin} ${leftMargin + width + Math.max(depth, 110) + 50} ${height + topMargin + 42}`}
          width="100%"
          style={{ maxHeight: '46vh' }}
        >
          <g stroke="#415970" fill="#e2ebf0">
            <rect width={width} height={height} />
            {bands && (
              <g data-testid="wall-bands" stroke="none" fillOpacity={0.28} pointerEvents="none">
                {installationBands(project, wall.id, profile, length, h).map((b, i) => (
                  <rect
                    key={i}
                    x={(reverse ? length - b.right : b.left) * scale}
                    y={(h - b.top) * scale}
                    width={(b.right - b.left) * scale}
                    height={(b.top - b.bottom) * scale}
                    fill={b.color}
                  />
                ))}
              </g>
            )}
            {openings.map((o) => (
              <rect
                key={o.id}
                x={(o.x - o.widthMm / 2) * scale}
                y={(h - o.sillMm - o.heightMm) * scale}
                width={o.widthMm * scale}
                height={o.heightMm * scale}
                fill="white"
              />
            ))}
          </g>
          {showDims && (
            <g
              data-testid="wall-dimensions"
              pointerEvents="none"
              fill="#115876"
              fontSize="14"
              fontWeight="600"
              textAnchor="middle"
            >
              <path stroke="#53788c" fill="none" d={`M0 -12 H${width} M-12 0 V${height}`} />
              {dims.left.marks.map(({ mm, position, reach, lane }) => {
                const y = -26 - lane * 22;
                return (
                  <g key={mm} transform={`translate(${position},0)`}>
                    <path stroke="#7295a7" strokeDasharray="3 4" d={`M0 ${reach} V${y + 8}`} />
                    <path stroke="#115876" d="M-3 -9 l6 -6" />
                    <text
                      {...editProps('x', mm)}
                      data-testid="dim-left"
                      y={y + 4}
                      stroke="white"
                      strokeWidth="4"
                      paintOrder="stroke"
                    >
                      {mm}
                    </text>
                  </g>
                );
              })}
              {dims.above.marks.map(({ mm, position, reach, lane }) => {
                const label = -41 - lane * 56;
                return (
                  <g key={mm} transform={`translate(0,${height - position})`}>
                    <path stroke="#7295a7" strokeDasharray="3 4" d={`M${reach} 0 H${label + 20}`} />
                    <path stroke="#115876" d="M-15 3 l6 -6" />
                    <text
                      {...editProps('heightMm', mm)}
                      data-testid="dim-height"
                      x={label}
                      y={5}
                      stroke="white"
                      strokeWidth="4"
                      paintOrder="stroke"
                    >
                      {mm}
                    </text>
                  </g>
                );
              })}
            </g>
          )}
          <path
            d={`M${x * scale} -12 v${height + 24}`}
            stroke="#c24b13"
            strokeWidth="2"
            strokeDasharray="7 4"
          />
          {showSleeves &&
            sleeves.map((s, i) => (
              <line
                key={i}
                data-testid="wall-sleeve"
                x1={s.x * scale}
                x2={s.x2 * scale}
                y1={(h - s.z) * scale}
                y2={(h - s.z2) * scale}
                stroke="#8835c5"
                strokeWidth="9"
                strokeOpacity="0.76"
                pointerEvents="none"
              />
            ))}
          {lines.map((l, i) => (
            <line
              key={i}
              data-testid={l.planned ? 'planned-entry' : 'routed-entry'}
              x1={l.x * scale}
              x2={l.x2 * scale}
              y1={(h - l.z) * scale}
              y2={(h - l.z2) * scale}
              stroke="#007864"
              strokeWidth="3"
              strokeDasharray={l.planned ? '6 4' : undefined}
            />
          ))}
          {devices.map(
            (o) =>
              o.heightMm !== null && (
                <circle
                  key={o.id}
                  cx={o.x * scale}
                  cy={(h - o.heightMm) * scale}
                  r={(o.diameter * scale) / 2}
                  fill="#006592"
                  stroke="white"
                />
              ),
          )}
          <g fill="#203f54" fontSize="16" textAnchor="middle">
            <text
              transform={`translate(${showDims ? -leftMargin + 18 : -34},${height / 2}) rotate(${showDims ? -90 : 0})`}
            >
              {h}
            </text>
            <text x={width / 2} y={height + 32}>
              {Math.round(length)} mm
            </text>
            <g transform={`translate(${width + 100},0)`}>
              <text y="-14">{t('elevation.cut')}</text>
              <g id={sectionId}>
                <rect x={-depth / 2} width={depth} height={height} fill="#415970" />
                {gaps.map((o) => (
                  <rect
                    key={o.id}
                    x={-depth / 2}
                    y={(h - o.sillMm - o.heightMm) * scale}
                    width={depth}
                    height={o.heightMm * scale}
                    fill="white"
                  />
                ))}
                {[{ frames, wires }, opposite].map(({ frames, wires }, index) => (
                  <g
                    key={index}
                    transform={
                      index ? `translate(${depth / 2},0) scale(-1,1)` : `translate(${-depth / 2},0)`
                    }
                  >
                    {wires.map((l, i) =>
                      l.cross ? (
                        <circle
                          key={i}
                          cx={wireX(l.depthMm)}
                          cy={(h - l.z) * scale}
                          r={Math.min(2, wireX(l.depthMm))}
                          fill={index ? '#d9b8ff' : '#61f7cc'}
                          stroke="#154436"
                        />
                      ) : (
                        <line
                          data-testid="cut-wire"
                          vectorEffect="non-scaling-stroke"
                          key={i}
                          x1={wireX(l.depthMm)}
                          x2={wireX(l.depthMm)}
                          y1={(h - l.z) * scale}
                          y2={(h - l.z2) * scale}
                          stroke={index ? '#d9b8ff' : '#61f7cc'}
                          strokeWidth={3}
                          strokeDasharray={l.planned ? '6 4' : undefined}
                        />
                      ),
                    )}
                    {frames.map((f) => (
                      <g key={f.id} transform={`translate(0,${(h - f.z) * scale})`}>
                        <rect
                          data-testid="cut-box"
                          x={0}
                          y={(-f.chord * scale) / 2}
                          height={f.chord * scale}
                          width={f.depth * scale}
                          fill={
                            f.depth > d || alerts.some((a) => a.id === f.id || a.other === f.id)
                              ? '#ff8b79'
                              : index
                                ? '#d9b8ff'
                                : '#ffce70'
                          }
                        />
                        <rect
                          x={-10 * scale}
                          y={-41 * scale}
                          width={10 * scale}
                          height={82 * scale}
                          fill={index ? '#8043b5' : '#087eb0'}
                        />
                      </g>
                    ))}
                  </g>
                ))}{' '}
              </g>
              <text y={height + 32}>{d} mm</text>
            </g>
          </g>
          <rect
            width={width}
            height={height}
            fill="transparent"
            cursor="crosshair"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const target = ((e.clientX - box.left) * length) / box.width;
              const hit = devices
                .filter(
                  (d) =>
                    d.heightMm !== null &&
                    Math.abs(d.x - target) <= d.diameter / 2 &&
                    Math.abs(h - d.heightMm - ((e.clientY - box.top) * h) / box.height) <=
                      d.diameter / 2,
                )
                .sort((a, b) => Math.abs(a.x - target) - Math.abs(b.x - target))[0];
              if (hit) focus(hit.id, hit.x);
              else move(target);
            }}
          />
        </svg>
        {!active && crossing && detail && (
          <aside className="cut-detail">
            <strong>{t('horizontal.wire')}</strong>
            <svg
              role="img"
              aria-label={t('recess.detail')}
              viewBox={`${(-d / 2 - 24) * scale} ${(h - crossing.z - 105) * scale} ${(d + 48) * scale} ${210 * scale}`}
            >
              <use href={`#${sectionId}`} />
            </svg>
            <b>
              {t('horizontal.height')} · {Math.round(crossing.z)} mm
            </b>
            <div>
              {t('horizontal.depth')} · {horizontal ?? schematicWireDepth(d)}{' '}
              {horizontal == null && t('recess.estimate')}
            </div>
          </aside>
        )}
        {active && detail && (
          <aside className="cut-detail">
            <strong>
              {t('recess.detail')} · {Math.round(x)} mm
            </strong>
            <svg
              role="img"
              aria-label={t('recess.detail')}
              viewBox={`${(-d / 2 - 24) * scale} ${(h - active.z - 105) * scale} ${(Math.max(d, active.depth) + 48) * scale} ${210 * scale}`}
            >
              <use href={`#${sectionId}`} />
            </svg>
            <b>
              Ø {active.diameter} × {active.depth} mm{' '}
              {project.devices[active.id]?.frameDepthMm == null && `(${t('recess.estimate')})`}
            </b>
            <div>
              {t('recess.axis')} · {active.z} mm
            </div>
            {!nearest && (
              <div>
                {t(active.depth > d ? 'recess.over' : 'recess.behind')} ·{' '}
                {Number(Math.abs(d - active.depth).toFixed(2))} mm
              </div>
            )}{' '}
            {nearest && (
              <div>
                {t(nearest.gap < 0 ? 'opposite.overlap' : 'opposite.gap')} ·{' '}
                {Number(Math.abs(nearest.gap).toFixed(2))} mm{' '}
                {(project.devices[nearest.other]?.frameDepthMm == null ||
                  project.devices[nearest.id]?.frameDepthMm == null) &&
                  '(' + t('recess.estimate') + ')'}
              </div>
            )}
            {Math.abs(active.x - x) > 0.01 && (
              <button onClick={() => focus(active.id, active.x)}>{t('recess.center')}</button>
            )}
          </aside>
        )}
      </div>
      {(active || crossing) && (
        <button className="cut-toggle" onClick={() => setDetail(!detail)}>
          {t(detail ? 'recess.hide' : 'recess.show')}
        </button>
      )}
      <label>
        {t('elevation.position')} <b>{Math.round(x)} mm</b> ·{' '}
        {gaps.map((o) => t(`openingKind.${o.kind}`)).join(', ') || t('elevation.solid')}
        <input
          type="range"
          min={0}
          max={Math.round(length)}
          value={Math.round(x)}
          onChange={(e) => move(e.target.valueAsNumber)}
        />
      </label>
      <div className="horizontal-depth">
        <label>
          {t('horizontal.depth')}{' '}
          <input
            type="number"
            step="any"
            min="0.1"
            max={d}
            className="recess"
            key={side + horizontal}
            defaultValue={horizontal ?? ''}
            placeholder={String(schematicWireDepth(d))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const el = e.currentTarget;
              if (!el.validity.valid) {
                el.reportValidity();
                el.value = String(horizontal ?? '');
                return;
              }
              const depth = el.value === '' ? null : el.valueAsNumber;
              if (depth !== (horizontal ?? null))
                dispatch(setHorizontalDepth({ id: wall.id, side, depth }));
            }}
          />
        </label>
        {horizontal == null && <small>{t('recess.estimate')}</small>}
        {horizontal != null && horizontal > d && (
          <strong>{t('horizontal.invalid', { max: d })}</strong>
        )}
        <small>{t('horizontal.hint')}</small>
        {runs.map((r, i) => (
          <button
            key={i}
            onClick={() => {
              pickHeight(r.z);
              move((r.x + r.x2) / 2);
              setDetail(true);
            }}
          >
            {t('horizontal.jump')} {Math.round(Math.min(r.x, r.x2))}–
            {Math.round(Math.max(r.x, r.x2))} mm · {t('horizontal.height')} {Math.round(r.z)} mm
          </button>
        ))}
      </div>
      {showSleeves && sleeves.length > 0 && (
        <details className="wall-sleeves">
          <summary>
            {t('sleeveWall.total', {
              mm: Math.round(sleeves.reduce((sum, s) => sum + s.lengthMm, 0)),
            })}
          </summary>
          <p>{t('sleeveWall.hint')}</p>
          {sleeves.map((s, i) => (
            <button
              key={i}
              data-testid="sleeve-jump"
              onClick={() => {
                focus(s.deviceId, (s.x + s.x2) / 2);
                pickHeight((s.z + s.z2) / 2);
              }}
            >
              {t('sleeveWall.part', {
                index: i + 1,
                mm: Math.round(s.lengthMm),
                x: Math.round((s.x + s.x2) / 2),
                z: Math.round((s.z + s.z2) / 2),
              })}
            </button>
          ))}
        </details>
      )}
      <p>{t('elevation.hint')}</p>
      {rows.length > 0 && (
        <>
          {devices.length > 0 && (
            <p>
              {t('entry.legend')} {t('entry.info')} {t('recess.note')}
            </p>
          )}
          <table>
            <thead>
              <tr>
                {(['item', 'offset', 'size', 'height'] as const).map((key) => (
                  <th key={key}>{t(`elevation.${key}`)}</th>
                ))}
                {devices.length > 0 && (
                  <>
                    <th>{t('recess.title')}</th>
                    <th>{t('recess.wire')}</th>
                  </>
                )}
                {devices.length > 0 && <th>{t('entry.title')}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={frames.some((f) => f.id === row.id) ? 'in-cut' : ''}>
                  <td>
                    <button onClick={() => focus(row.id, row.x)}>{row.name}</button>
                  </td>
                  <td>{Math.round(row.x)} mm</td>
                  <td>{row.size}</td>
                  <td>{row.height === null ? t('elevation.unknown') : row.height + ' mm'}</td>
                  {devices.length > 0 &&
                    (['frameDepthMm', 'wireDepthMm'] as const).map((field) => {
                      const device = project.devices[row.id];
                      if (!device) return <td key={field} />;
                      const wire = field === 'wireDepthMm';
                      const value = device[field];
                      const fallback = wire ? schematicWireDepth(d) : 45;
                      return (
                        <td key={field}>
                          <input
                            className="recess"
                            type="number"
                            min="0.1"
                            max={wire ? d : undefined}
                            step="any"
                            aria-label={t(wire ? 'recess.wire' : 'recess.title')}
                            key={value ?? 'default'}
                            defaultValue={value ?? ''}
                            placeholder={String(fallback)}
                            onFocus={() => focus(row.id, row.x)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={(e) => {
                              const el = e.currentTarget;
                              if (!el.validity.valid) {
                                el.reportValidity();
                                el.value = value == null ? '' : String(value);
                                return;
                              }
                              const next = el.value === '' ? null : el.valueAsNumber;
                              if (next !== (value ?? null))
                                dispatch(updateDevice({ id: row.id, [field]: next }));
                            }}
                          />
                          {value == null && <small>{t('recess.estimate')}</small>}
                          {(value ?? fallback) > d ? (
                            <small>{t('recess.warning')}</small>
                          ) : (
                            wire &&
                            (value ?? fallback) > (device.frameDepthMm ?? 45) && (
                              <small>{t('recess.deep')}</small>
                            )
                          )}
                        </td>
                      );
                    })}
                  {devices.length > 0 && (
                    <td>
                      {project.devices[row.id] && (
                        <>
                          <CableEntry device={project.devices[row.id]!} />
                          {missing.has(row.id) ? (
                            <small>{t('entry.missing')}</small>
                          ) : missingEntry.has(row.id) ? (
                            <small>{t('entry.preview')}</small>
                          ) : (
                            !connected.has(row.id) && <small>{t('entry.none')}</small>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {!devices.length && <p>{t('elevation.empty')}</p>}
    </>
  );
}

export function RoomPdf({ room }: { room: Room }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const { list } = useCables();
  const { byCode } = useCatalog();
  const [state, set] = useState<'ready' | 'busy' | 'failed' | 'empty'>('ready');
  async function save() {
    set('busy');
    try {
      const { exportRoomPdf } = await import('../export/wall-pdf');
      set((await exportRoomPdf({ project, list, byCode, t }, room)) ? 'ready' : 'empty');
    } catch {
      set('failed');
    }
  }
  return (
    <>
      <button disabled={state === 'busy'} onClick={() => void save()}>
        {t(state === 'busy' ? 'wallPdf.working' : 'wallPdf.room')}
      </button>
      {state === 'failed' && <p role="alert">{t('wallPdf.error')}</p>}
      {state === 'empty' && <p role="alert">{t('wallPdf.empty')}</p>}
    </>
  );
}
