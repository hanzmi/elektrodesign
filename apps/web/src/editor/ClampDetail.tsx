import type { Id } from '@ed/core';
import {
  type ClampDim,
  type ClampRole,
  type ClampShape,
  clampDimEdit,
  clampDrawing,
  clampFacts,
  czDate,
  hatchLines,
  ruleFacts,
} from '@ed/electrical';
import {
  type EarthJoint,
  type SetEarthClamps,
  checkEarthJoint,
  earthingNetwork,
  lapBearer,
  protectedMm,
  protectionLayers,
  protectionUse,
  setEarthClamps,
} from '@ed/services';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import './clampDetail.css';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const HATCH: Partial<Record<ClampRole, 1 | -1>> = { base: 1, over: -1, bare: -1 };
/** Pořadí překreslení: vodiče, svislá část, ochrana, svorky. */
const ORDER: ClampRole[] = [
  'protect',
  'base',
  'over',
  'bare',
  'insulated',
  'unset',
  'contact',
  'sleeve',
  'guard',
  'clamp',
  'missing',
  'loose',
];
type Drag = { kind: 'clamp' | 'lap'; mark: string; startX: number; by: number };

/** Zvětšený detail spoje: skutečné svorky, přesah a ochrana. Kreslí totéž co montážní list. */
export function ClampDetail({
  joint: j,
  onJoint,
}: {
  joint: EarthJoint;
  onJoint?: ((nodeId: Id) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const marks = useFoundationMarks();
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<'both' | 'front' | 'top'>('both');
  const [guard, setGuard] = useState(true);
  const [scope, setScope] = useState<'joint' | 'detail'>('joint');
  const [editing, setEditing] = useState<ClampDim | null>(null);
  const [value, setValue] = useState('');
  const [drag, setDrag] = useState<Drag | null>(null);
  const root = useRef<HTMLElement>(null);
  const scroll = !!onJoint;
  // spoj vybraný v plánu nebo v řezu má být vidět hned, bez posouvání panelu
  useEffect(() => {
    if (!scroll) return;
    // seznam spojů se rozbalí až po vykreslení
    const frame = requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [j.nodeId, scroll]);
  const d = clampDrawing(p, j.nodeId);
  if (!d) return null;
  const { joints } = earthingNetwork(p);
  const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {});
  const { clamps, detail } = j;
  const mark = marks.joint(j.nodeId);
  const along = clamps.layout === 'along';
  const bearer = lapBearer(p, j.nodeId);
  const own = p.earthwork?.joints[j.nodeId];
  const change = (c: Omit<SetEarthClamps, 'nodeId'>) =>
    dispatch(setEarthClamps({ nodeId: j.nodeId, scope, ...c }));
  const setLap = (lapMm: number) => change({ lapMm });

  // ---- plocha: 400 jednotek písma na šířku detailu
  const width = d.x1 - d.x0;
  const u = width / 400;
  const rows = d.dims.length ? 3 : 0;
  const pad = 14 * u;
  const showFront = view !== 'top';
  const showTop = view !== 'front';
  const frontH = showFront ? d.front.y1 - d.front.y0 + rows * 24 * u + 2 * pad : 0;
  const topH = showTop ? d.top.y1 - d.top.y0 + 2 * pad : 0;
  const shift = {
    front: pad - d.front.y0,
    top: frontH + pad - d.top.y0,
  };
  const dimY = (row: number) => shift.front + d.front.y1 + (18 + row * 24) * u;

  const toMm = (e: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    return ((e.clientX - box.left) / box.width) * width;
  };
  const grab = (e: PointerEvent<SVGElement>, kind: Drag['kind'], m: string) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ kind, mark: m, startX: toMm(e), by: 0 });
  };
  const move = (e: PointerEvent<SVGElement>) =>
    drag && setDrag({ ...drag, by: Math.round(toMm(e) - drag.startX) });
  const drop = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.by) return;
    if (drag.kind === 'lap') setLap(Math.max(0, (clamps.lapMm ?? 0) + drag.by));
    else {
      const axis = clamps.bodies.find((x) => x.mark === drag.mark)!.axisMm!;
      change({ axes: { [drag.mark]: Math.max(0, axis + drag.by) } });
    }
  };
  const handlers = { onPointerMove: move, onPointerUp: drop, onPointerCancel: () => setDrag(null) };
  const kinds = [
    ['splice', t('earthwork.clamps.strips')],
    ['tee', t('earthwork.clamps.lead')],
  ] as const;
  const protection = detail?.protection;
  const guardMm = protectedMm(detail);
  const shapes = [...d.shapes].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));
  const caption = (s: ClampShape) =>
    [
      s.id.includes('clamp:') ? `${mark}-${s.mark}` : s.text,
      t(`earthwork.clamps.role.${s.role}`),
      s.mm !== undefined && `${fmt(s.mm, 0)} mm`,
    ]
      .filter(Boolean)
      .join(' · ');
  const facts = clampFacts(j, tr);
  return (
    <section
      ref={root}
      className="clamp-detail"
      aria-label={t('earthwork.clamps.title')}
      data-testid="clamp-detail"
    >
      <h5>
        {t('earthwork.clamps.title')} {t('earthwork.clamps.count', { mark, n: clamps.fitted })}
      </h5>
      <div className="clamp-tools">
        {onJoint && (
          <div role="group" aria-label={t('earthwork.clamps.kinds')}>
            {kinds.map(([kind, label]) => {
              const next = joints.find((x) => x.kind === kind);
              return (
                <Action
                  key={kind}
                  small
                  aria-pressed={j.kind === kind}
                  disabled={!next}
                  data-testid={`clamp-kind-${kind}`}
                  onClick={() => j.kind !== kind && next && onJoint(next.nodeId)}
                >
                  {label}
                </Action>
              );
            })}
          </div>
        )}
        <div role="group" aria-label={t('earthwork.clamps.view')}>
          {(['front', 'top'] as const).map((k) => (
            <Action
              key={k}
              small
              aria-pressed={view === k || view === 'both'}
              data-testid={`clamp-view-${k}`}
              // stisknutím se pohled skryje, aspoň jeden zůstane
              onClick={() =>
                setView(
                  view === 'both' ? (k === 'front' ? 'top' : 'front') : view === k ? view : 'both',
                )
              }
            >
              {t(`earthwork.clamps.${k}`)}
            </Action>
          ))}
        </div>
        {protection?.kind === 'product' && (
          <Action
            small
            aria-pressed={guard}
            data-testid="clamp-guard"
            onClick={() => setGuard(!guard)}
          >
            {t('earthwork.clamps.protection')}
          </Action>
        )}
      </div>

      <svg
        ref={svg}
        viewBox={`${d.x0} 0 ${width} ${frontH + topH}`}
        role="group"
        aria-label={[t('earthwork.clamps.title'), mark, ...facts].join('. ')}
        data-testid="clamp-drawing"
      >
        {shapes.map((s) => {
          if (s.view === 'front' ? !showFront : !showTop) return null;
          if (s.role === 'protect' && !guard) return null;
          const isClamp = s.id.includes('clamp:');
          const dx = drag && isClamp && drag.kind === 'clamp' && drag.mark === s.mark ? drag.by : 0;
          const grip = isClamp && s.role === 'clamp' && along;
          return (
            <g
              key={s.id}
              data-role={s.role}
              transform={`translate(${dx} ${shift[s.view]})`}
              {...(grip && {
                className: 'grip',
                'data-testid': `clamp-body-${s.view}-${s.mark}`,
                onPointerDown: (e: PointerEvent<SVGElement>) => grab(e, 'clamp', s.mark!),
                ...handlers,
              })}
            >
              <title>{caption(s)}</title>
              <rect
                x={s.x0}
                y={s.y0}
                width={s.x1 - s.x0}
                height={s.y1 - s.y0}
                strokeWidth={1.3 * u}
              />
              {HATCH[s.role] &&
                hatchLines(s, HATCH[s.role]!, 9 * u).map(([a, b], i) => (
                  <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={0.5 * u} />
                ))}
              {isClamp && s.view === 'top' && (
                <text x={(s.x0 + s.x1) / 2} y={(s.y0 + s.y1) / 2 + 5 * u} fontSize={14 * u}>
                  {s.mark}
                </text>
              )}
              {isClamp && s.view === 'front' && !showTop && (
                <text x={(s.x0 + s.x1) / 2} y={s.y0 - 3 * u} fontSize={12 * u}>
                  {s.mark}
                </text>
              )}
              {s.id.startsWith('front:lead:') && (
                <text
                  x={s.x1 + 6 * u}
                  y={(s.y0 + s.y1) / 2 + 4 * u}
                  fontSize={12 * u}
                  className="start"
                >
                  {s.mark}
                </text>
              )}
            </g>
          );
        })}
        {along && !!clamps.lapMm && showTop && (
          <line
            className="grip lap"
            data-testid="clamp-lap-grip"
            x1={clamps.lapMm + (drag?.kind === 'lap' ? drag.by : 0)}
            x2={clamps.lapMm + (drag?.kind === 'lap' ? drag.by : 0)}
            y1={shift.top + d.top.y0 - 8 * u}
            y2={shift.top + d.top.y1 + 8 * u}
            strokeWidth={3 * u}
            onPointerDown={(e) => grab(e, 'lap', '')}
            {...handlers}
          >
            <title>{t('earthwork.clamps.lap')}</title>
          </line>
        )}
        {showFront &&
          d.dims.map((x) => {
            const y = dimY(x.row);
            const text = `${x.wrong ? '⚠ ' : ''}${fmt(x.mm)}`;
            const open = () => {
              setEditing(x);
              setValue(String(x.mm).replace('.', ','));
            };
            return (
              <g
                key={x.id}
                className="dim"
                data-wrong={x.wrong ?? false}
                data-testid={`clamp-dim-${x.id}`}
                {...(x.edit && {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': t('earthwork.clamps.edit', { mm: fmt(x.mm) }),
                  onClick: open,
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    open();
                  },
                })}
              >
                <rect
                  className="hit"
                  x={x.x0}
                  y={y - 14 * u}
                  width={Math.max(x.x1 - x.x0, 1)}
                  height={20 * u}
                />
                <line x1={x.x0} x2={x.x1} y1={y} y2={y} strokeWidth={0.9 * u} />
                {[x.x0, x.x1].map((v) => (
                  <line
                    key={v}
                    x1={v - 3 * u}
                    x2={v + 3 * u}
                    y1={y + 3 * u}
                    y2={y - 3 * u}
                    strokeWidth={1.2 * u}
                  />
                ))}
                <text x={(x.x0 + x.x1) / 2} y={y - 3 * u} fontSize={12 * u}>
                  {text}
                </text>
              </g>
            );
          })}
      </svg>
      {drag && drag.by !== 0 && (
        <p role="status">
          {drag.kind === 'lap'
            ? `${t('earthwork.clamps.lap')}: ${fmt((clamps.lapMm ?? 0) + drag.by)}`
            : `${mark}-${drag.mark}: ${fmt(clamps.bodies.find((x) => x.mark === drag.mark)!.axisMm! + drag.by)} mm`}
        </p>
      )}
      {editing && (
        <form
          className="clamp-edit"
          data-testid="clamp-edit"
          onSubmit={(e) => {
            e.preventDefault();
            const mm = toNumber(value || 'x');
            const next = Number.isFinite(mm) && mm >= 0 && clampDimEdit(j, editing.id, mm);
            if (next) change(next);
            setEditing(null);
          }}
        >
          <label>
            {t('earthwork.clamps.editValue')}
            <input
              autoFocus
              value={value}
              inputMode="decimal"
              data-testid="clamp-edit-value"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
            />
          </label>
          <button data-testid="clamp-edit-save">{t('earthwork.clamps.save')}</button>
        </form>
      )}
      <ul className="clamp-facts" data-testid="clamp-facts">
        {facts.map((x) => (
          <li key={x}>{x}</li>
        ))}
        {clamps.gaps.map((x) => (
          <li key={x.a + x.b}>
            {t('earthwork.clamps.step', {
              ...{ a: x.a, b: x.b, mm: fmt(x.axisMm) },
              free: x.freeMm === null ? '?' : fmt(x.freeMm),
            })}
          </li>
        ))}
        {clamps.bodies
          .filter((x) => x.fitted && x.startMm !== null)
          .map((x) => (
            <li key={x.mark}>
              {t('earthwork.clamps.edges', {
                ...{ mark: `${mark}-${x.mark}`, a: fmt(x.startMm!) },
                b: x.endMm === null ? '?' : fmt(x.endMm),
              })}
            </li>
          ))}
        {d.lead?.sections.map((s, i) => (
          <li key={s.routeId}>
            {t('earthwork.clamps.leadPart', {
              ...{ n: i + 1, material: s.material ?? '?', mm: fmt(s.mm, 0) },
              finish: t(`earthwork.clamps.role.${s.finish ?? 'unset'}`),
            })}
          </li>
        ))}
        {protection?.kind === 'product' && (
          <>
            {protectionLayers(detail).map((x, i) => {
              const use = protectionUse(detail!, x);
              return (
                <li key={i}>
                  {[
                    t('earthwork.clamps.guardName', { name: x.name }),
                    guardMm !== null && t('earthwork.clamps.guardLength', { mm: fmt(guardMm) }),
                    use &&
                      t('earthwork.clamps.guardQty', { v: fmt(use.qty, 3), unit: x.unit }) +
                        ` (${t(`earthwork.clamps.guardFrom.${use.from}`)})`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </li>
              );
            })}
          </>
        )}
      </ul>
      <ul className="clamp-facts" data-testid="clamp-rules">
        {ruleFacts(j, tr).map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {!along && <p className="hint">{t('earthwork.clamps.across')}</p>}
      {d.schematic.map((k) => (
        <p key={k} className="hint">
          {t(`earthwork.clamps.schematic.${k}`)}
        </p>
      ))}

      {detail && (
        <>
          <div className="heat-fields">
            <SelectField
              label={t('earthwork.clamps.scope')}
              value={scope}
              testId="clamp-scope"
              options={[
                ['joint', t('earthwork.clamps.only')],
                [
                  'detail',
                  t('earthwork.clamps.same', {
                    n: joints.filter((x) => x.detail?.id === detail.id).length,
                  }),
                ],
              ]}
              onChange={(v) => setScope(v as typeof scope)}
            />
            <NumberField
              label={t('earthwork.clamps.lap')}
              min={0}
              value={clamps.lapMm}
              testId="clamp-lap"
              onCommit={setLap}
            />
            {along &&
              clamps.bodies.map((x) => (
                <OptionalNumberField
                  key={x.mark}
                  label={t('earthwork.clamps.axis', { mark: x.mark })}
                  min={0}
                  value={x.axisMm}
                  placeholder={t('foundation.unset')}
                  testId={`clamp-axis-${x.mark}`}
                  onCommit={(v) => change({ axes: { [x.mark]: v } })}
                />
              ))}
          </div>
          {clamps.bodies.map((x) => (
            <label key={x.mark} className="foundation-check">
              <input
                type="checkbox"
                checked={x.fitted}
                data-testid={`clamp-fitted-${x.mark}`}
                onChange={(e) => change({ fitted: { [x.mark]: e.target.checked } })}
              />
              {t('earthwork.clamps.fitted', { mark: `${mark}-${x.mark}` })}
            </label>
          ))}
          {bearer.lockedId && (
            <p role="status" data-testid="clamp-locked">
              {t('earthwork.clamps.locked', {
                label: p.routes[p.routeEdges[bearer.lockedId]!.routeId]!.label,
              })}
              {bearer.otherId && (
                <LockedLap
                  lapMm={clamps.lapMm ?? 0}
                  onSave={(lapMm) =>
                    dispatch(setEarthClamps({ nodeId: j.nodeId, lapMm, other: true }))
                  }
                />
              )}
            </p>
          )}
          <div className="foundation-picks">
            {detail.clamp && clamps.planned !== 2 && (
              <Action small data-testid="clamp-pair" onClick={() => change({ pair: true })}>
                {t('earthwork.clamps.pair')}
              </Action>
            )}
            {(own?.lapMm !== undefined || own?.clamps) && (
              <Action
                small
                data-testid="clamp-reset"
                onClick={() => change({ scope: 'joint', reset: true })}
              >
                {t('earthwork.clamps.reset')}
              </Action>
            )}
          </div>
          {detail.clamp && clamps.planned !== 2 && (
            <p className="hint">{t('earthwork.clamps.pairHint')}</p>
          )}
          <p className="hint">{t('earthwork.clamps.hint')}</p>
          <Check joint={j} />
        </>
      )}
    </section>
  );
}

function LockedLap({ lapMm, onSave }: { lapMm: number; onSave: (mm: number) => void }) {
  const { t } = useTranslation();
  const [v, set] = useState('');
  const mm = toNumber(v || 'x');
  return (
    <span className="clamp-edit">
      <input
        value={v}
        inputMode="decimal"
        aria-label={t('earthwork.clamps.lap')}
        placeholder={fmt(lapMm)}
        data-testid="clamp-other-lap"
        onChange={(e) => set(e.target.value)}
      />
      <Action
        small
        disabled={!(mm >= 0) || mm === lapMm}
        data-testid="clamp-other"
        onClick={() => onSave(mm)}
      >
        {t('earthwork.clamps.other')}
      </Action>
    </span>
  );
}

/** Zápis kontroly s dnešním stavem spoje; pozdější změna ho označí jako neplatný. */
function Check({ joint: j }: { joint: EarthJoint }) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const [by, setBy] = useState('');
  const ready = !j.issues.some((k) => k !== 'stale');
  const save = (on: string | null) =>
    dispatch(checkEarthJoint({ nodeId: j.nodeId, on, by: by.trim() }));
  return (
    <div data-testid="clamp-check">
      {j.checked && (
        <p>
          {t('earthwork.clamps.checked', { on: czDate(j.checked.on), by: j.checked.by })}{' '}
          <Action small onClick={() => save(null)}>
            {t('earthwork.clamps.uncheck')}
          </Action>
        </p>
      )}
      {!!j.checked?.changed.length && (
        <p role="status">
          ⚠{' '}
          {t('earthwork.clamps.changed', {
            list: j.checked.changed.map((k) => t(`earthwork.clamps.aspect.${k}`)).join(', '),
          })}
        </p>
      )}
      {ready && (!j.checked || j.checked.changed.length > 0) && (
        <form
          className="clamp-edit"
          onSubmit={(e) => {
            e.preventDefault();
            save(localDay());
          }}
        >
          <label>
            {t('earthwork.clamps.checkBy')}
            <input
              value={by}
              data-testid="clamp-check-by"
              onChange={(e) => setBy(e.target.value)}
            />
          </label>
          <button data-testid="clamp-check-save">{t('earthwork.clamps.check')}</button>
        </form>
      )}
    </div>
  );
}
/** Dnešní datum v místním čase. */
const localDay = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((v) => String(v).padStart(2, '0'))
    .join('-');
};
