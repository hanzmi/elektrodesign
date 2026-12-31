import type { Point } from '@ed/core';
import type { FoundationLevel, FoundationTrace, TraceStep } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const COLOR = '#b3261e';

/** Navázaná trasa úsek po úseku; klepnutí přepne úroveň a místo ve výkresu zůstane. */
export function TracePanel({
  trace,
  levels,
  level,
  chosen,
  onChoose,
  onSlab,
  onStop,
}: {
  trace: FoundationTrace;
  levels: FoundationLevel[];
  level: FoundationLevel;
  chosen: string | null;
  onChoose: (x: TraceStep, levelId: string) => void;
  onSlab: () => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const marks = useFoundationMarks();
  const name = (id: string) => levels.find((l) => l.id === id)?.name;
  const shape = (x: TraceStep) =>
    x.fallPct === null
      ? t('foundation.trace.vertical', { mm: fmt(x.lengthMm) })
      : t(
          `foundation.trace.${x.fallPct > 0.005 ? 'falls' : x.fallPct < -0.005 ? 'rises' : 'flat'}`,
          {
            m: fmt(x.lengthMm / 1000, 2),
            pct: fmt(Math.abs(x.fallPct), 2),
          },
        );
  const missing = trace.steps.filter((x) => x.slab && !x.slab.openingId).length;
  // vodič v betonu pasu je v pořádku, potrubí ne
  const passes =
    trace.steps[0]?.discipline === 'earthing'
      ? []
      : trace.steps.flatMap((x) => x.strips.map((v) => ({ ...v, key: x.edgeId + v.runId })));
  return (
    <div className="foundation" data-testid="base-trace">
      <h4>
        {t('foundation.trace.title', {
          name: trace.steps[0]?.label || t('foundation.trace.route'),
        })}
      </h4>
      <p className="hint">{t('foundation.trace.hint')}</p>
      <ul className="foundation-runs">
        {trace.steps.map((x) => (
          <li key={x.edgeId}>
            <button
              type="button"
              aria-pressed={x.edgeId === chosen}
              data-testid="trace-step"
              onClick={() =>
                // zůstat na úrovni, kterou úsek prochází, jinak na jeho nejnižší
                onChoose(
                  x,
                  x.levels.includes(level.id)
                    ? level.id
                    : (x.levels.filter((id) => id !== 'strips').at(-1) ?? level.id),
                )
              }
            >
              <b>
                {[
                  x.label,
                  shape(x),
                  x.branch && t('foundation.trace.branch'),
                  x.link === 'place' && t('foundation.trace.place'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </b>
              <small>
                {[
                  t('foundation.trace.axis', { from: fmt(x.from.zMm), to: fmt(x.to.zMm) }),
                  x.offsetMm >= 1 && t('foundation.trace.offset', { mm: fmt(x.offsetMm) }),
                  x.levels.map(name).join(', '),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {trace.steps.map(
        (x) =>
          x.slab?.openingId && (
            <p key={x.edgeId}>
              {t('foundation.trace.opening', {
                name: p.foundation?.features.find((v) => v.id === x.slab!.openingId)?.name,
              })}
            </p>
          ),
      )}
      {(missing > 0 || passes.length > 0) && (
        <ul className="foundation-issues">
          {missing > 0 && (
            <li data-testid="trace-no-opening">
              {t('foundation.trace.noOpening', { n: missing })}{' '}
              <button type="button" onClick={onSlab}>
                {t('foundation.trace.toSlab')}
              </button>
            </li>
          )}
          {passes.map((v) => (
            <li key={v.key}>
              {t('foundation.trace.strip', {
                mark: marks.run(v.stripId, v.runId),
                low: fmt(v.lowMm),
                high: fmt(v.highMm),
              })}
            </li>
          ))}
        </ul>
      )}
      {trace.near.length > 0 && (
        <p className="hint">
          {t('foundation.trace.near', { list: trace.near.map((x) => x.label).join(', ') })}
        </p>
      )}
      <button type="button" data-testid="trace-stop" onClick={onStop}>
        {t('foundation.trace.stop')}
      </button>
    </div>
  );
}

export interface TraceDrawing {
  trace: FoundationTrace;
  chosen: string | null;
}
/** Úseky na zobrazené úrovni plně, ostatní čárkovaně; kóta je odskok vybraného úseku. */
export function TraceShapes({
  value: { trace, chosen },
  level,
  px,
}: {
  value: TraceDrawing;
  level: FoundationLevel;
  px: number;
}) {
  const step = trace.steps.find((x) => x.edgeId === chosen);
  const line = (a: Point, b: Point) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  return (
    <g pointerEvents="none" data-testid="base-trace-shapes">
      {trace.steps.map((x) => {
        const here = x.levels.includes(level.id);
        const width = px * (x.edgeId === chosen ? 6 : here ? 4 : 2);
        return (
          <g key={x.edgeId} stroke={COLOR} opacity={here ? 1 : 0.55} data-here={here}>
            {x.fallPct === null ? (
              <circle cx={x.to.x} cy={x.to.y} r={px * 9} fill="none" strokeWidth={width / 1.6} />
            ) : (
              <line
                {...line(x.from, x.to)}
                strokeWidth={width}
                {...(!here && { strokeDasharray: `${px * 6} ${px * 5}` })}
              />
            )}
            {level.kind === 'slab' && x.slab && !x.slab.openingId && (
              <path
                transform={`translate(${x.slab.x} ${x.slab.y}) scale(${px})`}
                d="M-6-6L6 6M6-6L-6 6"
                strokeWidth="2.5"
              />
            )}
          </g>
        );
      })}
      {step && step.offsetMm >= 1 && (
        <>
          <line
            {...line(trace.origin, step.to)}
            stroke="#33465d"
            strokeWidth={px * 1.5}
            strokeDasharray={`${px * 3} ${px * 3}`}
          />
          <text
            x={step.to.x + px * 24}
            y={step.to.y + px * 4}
            fontSize={px * 12}
            fontWeight="600"
            fill="#16232f"
            stroke="white"
            strokeWidth={px * 3}
            paintOrder="stroke"
            data-testid="trace-offset"
          >
            {fmt(step.offsetMm)} mm
          </text>
        </>
      )}
    </g>
  );
}
