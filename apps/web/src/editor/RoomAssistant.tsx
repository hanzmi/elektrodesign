import type { Command, Id, Point } from '@ed/core';
import { roomPlan, perimeterPath } from '@ed/electrical';
import { vertices, applies, addRoutePath, bbox, placeDevice } from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { autoCtx, useProjectStore } from '../store';
import { useRoutingOptions } from './routing';

const coords = (points: Point[]) => points.map((pt) => pt.x + ',' + pt.y).join(' ');
export function RoomAssistant({ id }: { id: Id }) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const opts = useRoutingOptions();
  const [open, setOpen] = useState(false);
  const [skip, setSkip] = useState<number[]>([]);
  const [laying, setLaying] = useState<'floorConduit' | 'ceilingConduit' | 'off'>('ceilingConduit');
  const plan = useMemo(
    () => (open ? roomPlan(project, id, opts) : null),
    [open, project, id, opts],
  );
  const room = project.rooms[id]!;
  if (!open)
    return (
      <button
        type="button"
        className="room-trigger"
        data-testid="room-design"
        onClick={() => {
          setSkip([]);
          setOpen(true);
        }}
      >
        {t('assist.title')}
      </button>
    );
  const close = (
    <button type="button" className="linklike" onClick={() => setOpen(false)}>
      {t('assist.close')}
    </button>
  );
  if (!plan)
    return (
      <div className="room-assist">
        <p>{t('assist.unavailable')}</p>
        {close}
      </div>
    );
  const selected = plan.devices.filter((_, i) => !skip.includes(i));
  const height = laying === 'floorConduit' ? 0 : room.clearHeightMm;
  const path = perimeterPath(
    plan.polygon,
    [...plan.existing, ...selected.map((d) => d.point)],
    plan.zones.filter(
      (z) => applies(z, 'power') && height >= (z.fromMm ?? 0) && height <= (z.toMm ?? Infinity),
    ),
  );
  const blocked = path.blocked;
  const canRoute = !blocked && !plan.hasRoute && path.points.length >= 2;
  const route = canRoute && laying !== 'off';
  const { minX, minY, maxX, maxY } = bbox(plan.polygon);
  const unit = Math.max(maxX - minX, maxY - minY) / 22;
  const apply = () => {
    const cmds: Command[] = selected.map((d) => placeDevice(d.payload));
    if (canRoute && laying !== 'off')
      cmds.push(
        addRoutePath({
          floorId: room.floorId,
          points: path.points,
          laying,
          zMm: laying === 'floorConduit' ? 0 : room.clearHeightMm,
          origin: 'auto',
        }),
      );
    batch(cmds, t('assist.title'), autoCtx);
    if (!useProjectStore.getState().commandError) setOpen(false);
  };
  return (
    <div className="room-assist" data-testid="room-preview">
      <header>
        <strong>{t('assist.preview')}</strong>
        {close}
      </header>
      <svg
        role="img"
        aria-label={t('assist.preview')}
        viewBox={[
          minX - unit * 2,
          minY - unit * 2,
          maxX - minX + 4 * unit,
          maxY - minY + 4 * unit,
        ].join(' ')}
      >
        <polygon
          points={coords(plan.polygon)}
          fill="#fff"
          stroke="#a8bacd"
          strokeWidth={unit * 0.4}
        />
        {plan.zones.map((z) =>
          z.shape === 'polygon' ? (
            <polygon key={z.id} points={coords(vertices(z))} fill="#fb718566" />
          ) : z.shape === 'circle' ? (
            <circle
              key={z.id}
              cx={z.x + z.widthMm / 2}
              cy={z.y + z.widthMm / 2}
              r={z.widthMm / 2}
              fill="#fb718566"
            />
          ) : (
            <rect
              key={z.id}
              x={z.x}
              y={z.y}
              width={z.widthMm}
              height={z.heightMm}
              fill="#fb718566"
              stroke="#be123c"
              strokeWidth={unit * 0.12}
            />
          ),
        )}
        {route && (
          <polyline
            points={coords(path.points)}
            fill="none"
            stroke="#077864"
            strokeWidth={unit * 0.32}
            strokeLinejoin="round"
          />
        )}
        {plan.existing.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={unit * 0.5} fill="#637284" />
        ))}
        {plan.devices.map(({ point }, i) =>
          skip.includes(i) ? null : (
            <g key={i}>
              <circle cx={point.x} cy={point.y} r={unit} fill="#075a9c" />
              <text
                x={point.x}
                y={point.y}
                dy=".35em"
                textAnchor="middle"
                fill="white"
                fontSize={unit * 1.35}
              >
                {i + 1}
              </text>
            </g>
          ),
        )}
      </svg>
      <p>{t('assist.disclaimer')}</p>
      {plan.devices.map(({ code }, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={!skip.includes(i)}
            onChange={(e) => setSkip(e.target.checked ? skip.filter((n) => n !== i) : [...skip, i])}
          />
          {i + 1}. {opts.itemOf(code)?.name}
        </label>
      ))}
      {!plan.devices.length && <p>{t('assist.none')}</p>}
      {plan.missing > 0 && <p>{t('assist.missing', { n: plan.missing })}</p>}
      {canRoute || (blocked && !plan.hasRoute) ? (
        <>
          <label>
            {t('assist.route')}
            <select
              data-testid="room-laying"
              value={laying}
              onChange={(e) => setLaying(e.target.value as typeof laying)}
            >
              {(['ceilingConduit', 'floorConduit', 'off'] as const).map((v) => (
                <option key={v} value={v}>
                  {v === 'off' ? t('assist.off') : t('laying.' + v)}
                </option>
              ))}
            </select>
          </label>
          {blocked && laying !== 'off' && <p>{t('protect.blocked')}</p>}
          {route && (
            <p>
              {t('assist.length', {
                m: (path.lengthMm / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }),
              })}
            </p>
          )}
        </>
      ) : (
        <p>{t(plan.hasRoute ? 'assist.exists' : blocked ? 'protect.blocked' : 'assist.short')}</p>
      )}
      <button
        type="button"
        className="room-trigger"
        disabled={!selected.length && !route}
        data-testid="room-apply"
        onClick={apply}
      >
        {t('assist.apply', { n: selected.length + Number(route) })}
      </button>
    </div>
  );
}
