import type { Id, Point, Project } from '@ed/core';
import { acceptReview, resolveDevice, resolveFloorRooms } from '@ed/geometry';
import { useMemo } from 'react';
import { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { type Selection, useProjectStore } from '../store';

interface ReviewItem {
  kind: Exclude<NonNullable<Selection>['kind'], 'cable' | 'zone'>;
  id: Id;
  label: string;
  reason: string | null;
  confidence: number | null;
  /** Body pro přiblížení (souřadnice podlaží). */
  points: Point[];
}

const lerp = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** Návrhy čekající na kontrolu na podlaží, nejméně jisté nahoře (M1c §4.8, Q7). */
function pendingItems(project: Project, floorId: Id, t: TFunction): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const w of Object.values(project.walls)) {
    if (w.floorId !== floorId || w.review !== 'pending') continue;
    const a = project.wallNodes[w.startNode]!;
    const b = project.wallNodes[w.endNode]!;
    items.push({
      kind: 'wall',
      id: w.id,
      label: t('review.wall', { thickness: w.thicknessMm, type: t(`wallType.${w.type}`) }),
      reason: w.reason,
      confidence: w.confidence,
      points: [a, b],
    });
  }
  for (const o of Object.values(project.openings)) {
    const w = project.walls[o.wallId];
    if (!w || w.floorId !== floorId || o.review !== 'pending') continue;
    const a = project.wallNodes[w.startNode]!;
    const b = project.wallNodes[w.endNode]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    items.push({
      kind: 'opening',
      id: o.id,
      label: t('review.opening', {
        kind: t(`openingKind.${o.kind}`),
        code: o.code ?? t('import.noCode'),
      }),
      reason: o.reason,
      confidence: o.confidence,
      points: [
        lerp(a, b, (o.offsetMm - o.widthMm / 2) / len),
        lerp(a, b, (o.offsetMm + o.widthMm / 2) / len),
      ],
    });
  }
  const rooms = Object.values(project.rooms).filter(
    (r) => r.floorId === floorId && r.review === 'pending',
  );
  if (rooms.length > 0) {
    const polygons = new Map(
      resolveFloorRooms(project, floorId).rooms.map((r) => [r.id, r.polygon]),
    );
    for (const r of rooms) {
      const seed = r.boundary.kind === 'auto' ? [r.boundary.seed] : r.boundary.polygon;
      items.push({
        kind: 'room',
        id: r.id,
        label: r.number
          ? t('review.room', { number: r.number, name: r.name })
          : t('review.roomUnnumbered'),
        reason: r.reason,
        confidence: r.confidence,
        points: polygons.get(r.id) ?? seed,
      });
    }
  }
  for (const d of Object.values(project.devices)) {
    if (d.floorId !== floorId || d.review !== 'pending') continue;
    const pose = resolveDevice(project, d)?.pose;
    items.push({
      kind: 'device',
      id: d.id,
      label: t('review.device', { label: d.label || d.catalogCode }),
      reason: d.reason,
      confidence: d.confidence,
      points: pose ? [pose] : [],
    });
  }
  const order = {
    room: 0,
    wall: 1,
    opening: 2,
    wallNode: 3,
    device: 4,
    assembly: 5,
    routeNode: 6,
    routeEdge: 7,
    unit: 8,
  };
  return items.sort(
    (p, q) => (p.confidence ?? 0) - (q.confidence ?? 0) || order[p.kind] - order[q.kind],
  );
}

/**
 * Panel „Ke kontrole“: návrhy z importu (stav pending) a varování importu. Klik vybere
 * entitu a přiblíží na ni; přijetí ji jen potvrdí (nezamyká, M1 Q7), Delete ji smaže.
 */
export function ReviewPanel() {
  const { t } = useTranslation();
  const { project, floorId, selection, select, dispatch, requestFocus, review, setReviewOpen } =
    useProjectStore();
  const items = useMemo(
    () => (floorId ? pendingItems(project, floorId, t) : []),
    [project, floorId, t],
  );
  const notes = review.floorId === floorId ? review.notes : [];
  if (!floorId || (items.length === 0 && notes.length === 0)) return null;

  if (!review.open) {
    return (
      <section className="panel review-panel">
        <button data-testid="review-open" onClick={() => setReviewOpen(true)}>
          {t('review.open', { count: items.length })}
        </button>
      </section>
    );
  }

  return (
    <section className="panel review-panel" data-testid="review-panel">
      <header className="review-head">
        <h3>{t('review.title', { count: items.length })}</h3>
        <button aria-label={t('review.hide')} onClick={() => setReviewOpen(false)}>
          ×
        </button>
      </header>
      {notes.length > 0 && (
        <ul className="review-notes" data-testid="review-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {items.length > 0 ? (
        <>
          <button
            data-testid="review-accept-all"
            onClick={() => dispatch(acceptReview({ floorId }))}
          >
            {t('review.acceptAll')}
          </button>
          <ul className="review-list">
            {items.map((it) => {
              const sel = selection?.kind === it.kind && selection.id === it.id;
              return (
                <li
                  key={it.id}
                  data-testid="review-item"
                  data-kind={it.kind}
                  aria-current={sel || undefined}
                >
                  <button
                    className="review-pick"
                    onClick={() => {
                      // stěny se upravují (a vybírají) jen v nástroji Stěna
                      if (it.kind === 'wall' && useProjectStore.getState().tool !== 'wall')
                        useProjectStore.getState().setTool('wall');
                      select({ kind: it.kind, id: it.id });
                      requestFocus(it.points);
                    }}
                  >
                    <span className="review-label">{it.label}</span>
                    <span className="review-reason">
                      {[
                        it.confidence !== null
                          ? t('review.confidence', { pct: Math.round(it.confidence * 100) })
                          : null,
                        it.reason,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </button>
                  <button
                    data-testid="review-accept"
                    onClick={() => dispatch(acceptReview({ ids: [it.id] }))}
                  >
                    {t('review.accept')}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="hint">{t('review.hint')}</p>
        </>
      ) : (
        <p className="hint">{t('review.done')}</p>
      )}
    </section>
  );
}
