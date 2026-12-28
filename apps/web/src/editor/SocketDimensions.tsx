import type { Assembly, Device, Point } from '@ed/core';
import {
  distance,
  applies,
  groupFor,
  hitsZone,
  moveDevice,
  memberPose,
  moveAssembly,
  resolveDevice,
  resolvePlacement,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useProjectStore } from '../store';
import { formatNumber, toNumber } from '../ui/number';

export function SocketDimensions({
  source,
  category,
  screen,
}: {
  source: Device | Assembly;
  category: (code: string) => string;
  screen: (p: Point) => Point;
}) {
  const { t } = useTranslation();
  const { project, socketPreview, dragSocket, dispatch } = useProjectStore();
  const [edit, setEdit] = useState<{
    key: string;
    value: string;
    invalid: boolean;
    moving: number;
  } | null>(null);
  const frame = 'members' in source ? source : null;
  const pl = source.placement;
  const first = socketPreview[0];
  if (pl.kind !== 'wall' || !!first !== !!dragSocket) return null;
  const point = first?.point ?? resolvePlacement(project, pl);
  if (!point) return null;
  const wall = project.walls[pl.wallId]!;
  const a = project.wallNodes[wall.startNode]!,
    b = project.wallNodes[wall.endNode]!;
  const length = distance(a, b);
  if (!length) return null;
  const origin = screen(a),
    end = screen(b),
    face = screen(point);
  const dx = (end.x - origin.x) / length,
    dy = (end.y - origin.y) / length;
  const scale = Math.hypot(dx, dy);
  const sign = (face.y - origin.y) * dx - (face.x - origin.x) * dy >= 0 ? 1 : -1;
  const base = first?.payload.placement ?? pl;
  if (base.kind !== 'wall') return null;
  const pos = (offset: number, h: number) => ({
    x: face.x + dx * (offset - base.offsetMm) - (sign * dy * h) / scale,
    y: face.y + dy * (offset - base.offsetMm) + (sign * dx * h) / scale,
  });
  const neighbors = [
    ...Object.values(project.devices),
    ...Object.values(project.assemblies),
  ].flatMap((d) => {
    const other = d.placement;
    return d.id !== source.id &&
      other.kind === 'wall' &&
      other.wallId === pl.wallId &&
      other.side === pl.side
      ? [{ x: other.offsetMm, device: d }]
      : [];
  });
  neighbors.sort((a, b) => a.x - b.x);
  const previous = neighbors.filter((n) => n.x < pl.offsetMm).at(-1);
  const following = neighbors.find((n) => n.x > pl.offsetMm);
  const leftLimit = previous?.x ?? 0;
  const rightLimit = following?.x ?? length;
  const endpoint = (i: number) =>
    i === -2 ? previous?.device : i === -3 ? following?.device : source;
  const movable = (i: number) => (first ? i >= 0 : !!endpoint(i) && !endpoint(i)?.locked);
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const forward = (horizontal ? dx : dy) > 0;
  const marks = !first
    ? [
        { x: leftLimit, i: -2 },
        { x: pl.offsetMm, i: 0 },
        { x: rightLimit, i: -3 },
      ]
    : [
        { x: 0, i: -2 },
        { x: pl.offsetMm, i: -1 },
        { x: length, i: -3 },
        ...socketPreview.map(({ payload }, i) => ({
          x: payload.placement.kind === 'wall' ? payload.placement.offsetMm : 0,
          i,
        })),
      ].sort((l, r) => l.x - r.x);
  function applyOffset(index: number, offsetMm: number) {
    if (dragSocket) return Number.isFinite(dragSocket(index, offsetMm, length, true));
    const moving = endpoint(index);
    if (!moving || moving.locked || moving.placement.kind !== 'wall') return false;
    const frame = 'members' in moving ? moving : null;
    const current = moving.placement;
    if (Math.abs(offsetMm - current.offsetMm) < 1e-6) return true;
    const crosses = (x: number) =>
      x >= Math.min(current.offsetMm, offsetMm) && x <= Math.max(current.offsetMm, offsetMm);
    if (
      pl.kind !== 'wall' ||
      (moving.id !== source.id && crosses(pl.offsetMm)) ||
      neighbors.some((n) => n.device.id !== moving.id && crosses(n.x))
    )
      return false;
    const placement = { ...current, offsetMm };
    const next = resolvePlacement(project, placement);
    if (!next) return false;
    const ids = frame?.members ?? [moving.id];
    if (ids.some((id) => project.devices[id]?.locked)) return false;
    const half = frame?.orientation === 'horizontal' ? ((ids.length - 1) * frame.pitchMm) / 2 : 0;
    if (offsetMm - half <= 0 || offsetMm + half >= length) return false;
    if (
      Object.values(project.openings).some(
        (o) =>
          o.wallId === current.wallId &&
          Math.abs(o.offsetMm - offsetMm) < half + o.widthMm / 2 + 100,
      )
    )
      return false;
    const others = Object.values(project.devices)
      .filter((d) => !ids.includes(d.id) && d.floorId === moving.floorId)
      .map((d) => resolveDevice(project, d)?.pose);
    for (const [i, id] of ids.entries()) {
      const device = project.devices[id];
      if (!device) return false;
      const { pose, heightMm } = frame
        ? memberPose(next, frame, i)
        : { pose: next, heightMm: device.heightMm };
      const target = groupFor(category(device.catalogCode));
      if (
        Object.values(project.protectionZones).some(
          (z) =>
            z.floorId === moving.floorId && applies(z, target) && hitsZone(z, pose, pose, heightMm),
        )
      )
        return false;
      if (others.some((other) => other && distance(other, pose) < 200 - 1e-6)) return false;
    }
    dispatch(
      frame ? moveAssembly({ id: frame.id, placement }) : moveDevice({ id: moving.id, placement }),
    );
    return true;
  }
  const labels: Point[] = [];
  return (
    <div className="socket-dims">
      {marks.slice(1).map((right, j) => {
        const left = marks[j]!;
        if (left.i < 0 && right.i < 0) return null;
        const key = left.i + '/' + right.i;
        const choices = (forward ? [left, right] : [right, left]).filter((m) => movable(m.i));
        const preferred = right.i > left.i ? right : left;
        const target =
          (edit?.key === key ? choices.find((m) => m.i === edit.moving) : null) ??
          (movable(preferred.i) ? preferred : (choices[0] ?? preferred));
        const anchor = target === right ? left : right;
        const direction = target === right ? 1 : -1;
        const gap = right.x - left.x;
        const mid = (left.x + right.x) / 2;
        const towardTools = (face.y > 100 ? -1 : 1) * sign * dx > 0;
        let height = !first && towardTools ? 118 : 38;
        let center = pos(mid, height);
        const toolbarY = face.y + (face.y > 100 ? -74 : 50);
        if (!first && !horizontal && Math.abs(center.y - toolbarY) < 40) {
          height = 165;
          center = pos(mid, height);
        }
        while (labels.some((p) => Math.abs(p.x - center.x) < 70 && Math.abs(p.y - center.y) < 25)) {
          height += 28;
          center = pos(mid, height);
        }
        labels.push(center);
        const p = pos(left.x, height),
          q = pos(right.x, height);
        const start = pos(left.x, 14),
          finish = pos(right.x, 14);
        const style = { left: center.x, top: center.y };
        const gapLabel = first
          ? t('row.dimension', { number: target.i + 1 })
          : t(
              right.i === 0
                ? leftLimit === 0
                  ? 'row.fromStart'
                  : 'row.fromPrevious'
                : rightLimit === length
                  ? 'row.fromEnd'
                  : 'row.fromNext',
            );
        const label = frame ? t('row.frameCenter', { gap: gapLabel }) : gapLabel;
        const value = Number(gap.toFixed(2));
        return (
          <div key={key}>
            <svg width="100%" height="100%">
              <polyline
                points={[start, p, q, finish].map((v) => [v.x, v.y].join(',')).join(' ')}
                fill="none"
                stroke="#087560"
              />
            </svg>
            {edit?.key === key ? (
              <>
                {choices.length === 2 && (
                  <div
                    className="dimension-choice"
                    style={{ left: center.x, top: center.y - 34 }}
                    role="group"
                    aria-label={t('row.moveSide')}
                  >
                    {t('row.moveSide')}
                    {choices.map((m, i) => (
                      <button
                        type="button"
                        key={m.i}
                        tabIndex={-1}
                        aria-pressed={target.i === m.i}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setEdit({ ...edit, moving: m.i, invalid: false })}
                      >
                        {t(
                          'dimension.side.' +
                            (horizontal ? (i ? 'right' : 'left') : i ? 'bottom' : 'top'),
                        )}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  autoFocus
                  aria-label={label}
                  aria-invalid={edit.invalid}
                  inputMode="decimal"
                  style={style}
                  value={edit.value}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => setEdit(null)}
                  onChange={(e) => setEdit({ ...edit, value: e.target.value, invalid: false })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (
                      choices.length === 2 &&
                      e.altKey &&
                      ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)
                    ) {
                      e.preventDefault();
                      setEdit({
                        ...edit,
                        moving: choices[e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 0 : 1]!.i,
                        invalid: false,
                      });
                      return;
                    }
                    if (e.key === 'Escape') setEdit(null);
                    if (e.key !== 'Enter') return;
                    const mm = toNumber(edit.value);
                    const offset = anchor.x + direction * mm;
                    if (
                      !edit.value.trim() ||
                      !Number.isFinite(mm) ||
                      mm < 0 ||
                      !applyOffset(target.i, offset)
                    ) {
                      setEdit({ ...edit, invalid: true });
                      return;
                    }
                    setEdit(null);
                  }}
                />
              </>
            ) : (
              <button
                type="button"
                aria-label={label}
                disabled={!choices.length || (!first && source.locked)}
                title={label}
                style={style}
                onClick={() =>
                  setEdit({ key, moving: target.i, value: formatNumber(value), invalid: false })
                }
              >
                {value} mm
              </button>
            )}
            {edit?.key === key && edit.invalid && (
              <span role="alert" style={{ ...style, top: center.y + 26 }}>
                {t(first ? 'row.invalidGap' : 'row.invalidMove')}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
