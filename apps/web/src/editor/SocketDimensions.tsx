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
  const [edit, setEdit] = useState<{ key: string; value: string; invalid: boolean } | null>(null);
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
      ? [other.offsetMm]
      : [];
  });
  const leftLimit = Math.max(0, ...neighbors.filter((x) => x < pl.offsetMm));
  const rightLimit = Math.min(length, ...neighbors.filter((x) => x > pl.offsetMm));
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
    if (pl.kind !== 'wall' || offsetMm <= leftLimit || offsetMm >= rightLimit) return false;
    if (Math.abs(offsetMm - pl.offsetMm) < 1e-6) return true;
    const placement = { ...pl, offsetMm };
    const next = resolvePlacement(project, placement);
    if (!next) return false;
    const ids = frame?.members ?? [source.id];
    const half = frame?.orientation === 'horizontal' ? ((ids.length - 1) * frame.pitchMm) / 2 : 0;
    if (offsetMm - half <= 0 || offsetMm + half >= length) return false;
    if (
      Object.values(project.openings).some(
        (o) =>
          o.wallId === pl.wallId && Math.abs(o.offsetMm - offsetMm) < half + o.widthMm / 2 + 100,
      )
    )
      return false;
    const others = Object.values(project.devices)
      .filter((d) => !ids.includes(d.id) && d.floorId === source.floorId)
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
            z.floorId === source.floorId && applies(z, target) && hitsZone(z, pose, pose, heightMm),
        )
      )
        return false;
      if (others.some((other) => other && distance(other, pose) < 200 - 1e-6)) return false;
    }
    dispatch(
      frame ? moveAssembly({ id: frame.id, placement }) : moveDevice({ id: source.id, placement }),
    );
    return true;
  }
  const labels: Point[] = [];
  return (
    <div className="socket-dims">
      {marks.slice(1).map((right, j) => {
        const left = marks[j]!;
        if (left.i < 0 && right.i < 0) return null;
        const target = right.i > left.i ? right : left;
        const anchor = target === right ? left : right;
        const direction = target === right ? 1 : -1;
        const gap = right.x - left.x;
        const key = left.i + '/' + right.i;
        const mid = (left.x + right.x) / 2;
        const towardTools = (face.y > 100 ? -1 : 1) * sign * dx > 0;
        let height = !first && towardTools ? 118 : 38;
        let center = pos(mid, height);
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
              direction === 1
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
              <input
                autoFocus
                aria-label={label}
                aria-invalid={edit.invalid}
                inputMode="decimal"
                style={style}
                value={edit.value}
                onFocus={(e) => e.target.select()}
                onBlur={() => setEdit(null)}
                onChange={(e) => setEdit({ key, value: e.target.value, invalid: false })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') setEdit(null);
                  if (e.key !== 'Enter') return;
                  const mm = Number(edit.value.replace(',', '.'));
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
            ) : (
              <button
                type="button"
                aria-label={label}
                title={label}
                style={style}
                onClick={() => setEdit({ key, value: String(value), invalid: false })}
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
