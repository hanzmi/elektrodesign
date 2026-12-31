import type { Id, Point } from '@ed/core';
import {
  FLOOR_TRADES,
  type FloorDrawing,
  type FloorTrade,
  floorHasTrade,
  nearestMark,
} from '@ed/electrical';
import { placeAt, resolveDevice, resolveFloorRooms, roomFinder } from '@ed/geometry';
import { VECTOR_FONT, VECTOR_STROKES } from '@ed/io';
import {
  ClipboardTaskRegular,
  DismissRegular,
  DrawImageRegular,
  HomeRegular,
  NotebookRegular,
  WarningRegular,
  ZoomFitRegular,
  ZoomInRegular,
  ZoomOutRegular,
} from '@fluentui/react-icons';
import { memo, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSiteTabs } from '../access';
import { useCatalog } from '../catalog';
import { floorDrawingOf } from '../export/floor-drawing';
import { type SiteTab, openArea, useNavStore } from '../navigate';
import { setOnSite, useOnSite } from '../onSite';
import { useQuickSearch } from '../QuickSearch';
import { type Selection, useProjectStore } from '../store';
import { Action, IconAction } from '../ui/controls';
import { formatNumber } from '../ui/number';
import { shortLabels, useCircuitLabels } from './circuit-labels';
import { FoundationBrowse } from './FoundationBrowse';
import { SiteDiary } from './SiteDiary';
import { roomName } from './SelectionCard';
import { ZOOM_STEP, drawingScale, useBoxSize, usePanZoom } from './usePanZoom';
import { type View, fitView, toWorld } from './view';
import './onsite.css';

/** Horní lišta: hledání a cesta zpět do celé aplikace. */
export function OnSiteBar({ saveState, disabled }: { saveState: string; disabled: boolean }) {
  const { t } = useTranslation();
  const name = useProjectStore((s) => s.project.name);
  const search = useQuickSearch({ simple: true, disabled, planOnly: true });
  return (
    <header className="onsite-bar">
      <div>
        <strong>{name}</strong>
        <small data-state={saveState} data-testid="save-state">
          {t('buildings.' + saveState)}
        </small>
      </div>
      {search.trigger}
      <Action data-testid="onsite-leave" onClick={() => setOnSite(false)}>
        {t('onsite.leave')}
      </Action>
      {search.dialog}
    </header>
  );
}

const TABS: [SiteTab, typeof HomeRegular][] = [
  ['overview', HomeRegular],
  ['stages', ClipboardTaskRegular],
  ['defects', WarningRegular],
  ['entries', NotebookRegular],
];
const TAB_KEYS = TABS.map(([k]) => k);

/** Spodní přepínač na dosah palce: výkres a části Řízení, které jsou na stavbě potřeba. */
export function OnSiteNav() {
  const { t } = useTranslation();
  const mainView = useProjectStore((s) => s.mainView);
  const setMainView = useProjectStore((s) => s.setMainView);
  const tab = useNavStore((s) => s.siteTab);
  const allowed = useSiteTabs(TAB_KEYS);
  return (
    <nav className="onsite-nav" aria-label={t('onsite.title')}>
      <button
        type="button"
        {...(mainView === 'plan' && { 'aria-current': 'page' as const })}
        data-testid="onsite-plan"
        onClick={() => setMainView('plan')}
      >
        <DrawImageRegular aria-hidden />
        {t('onsite.plan')}
      </button>
      {TABS.filter(([k]) => allowed.includes(k)).map(([k, Icon]) => (
        <button
          key={k}
          type="button"
          {...(mainView === 'site' && tab === k && { 'aria-current': 'page' as const })}
          data-mcp-private=""
          data-testid={`onsite-${k}`}
          onClick={() => openArea({ kind: 'site', tab: k })}
        >
          <Icon aria-hidden />
          {t(`onsite.tab.${k}`)}
        </button>
      ))}
    </nav>
  );
}

/** Klepnutí prstem se smí od značky lišit o tolik px. */
const FINGER_PX = 26;

const DrawingItems = memo(function DrawingItems({ drawing }: { drawing: FloorDrawing }) {
  return (
    <>
      {drawing.sheet.items.map((i, n) => {
        if (i.layer === 'sheet') return null;
        if (i.kind === 'text')
          return (
            <text
              key={n}
              x={i.x}
              y={i.y}
              fontSize={i.size}
              textAnchor={i.anchor}
              {...(i.bold && { fontWeight: 700 })}
              {...(i.angle && { transform: `rotate(${i.angle} ${i.x} ${i.y})` })}
            >
              {i.text}
            </text>
          );
        const s = VECTOR_STROKES[i.stroke];
        const look = {
          stroke: s.color,
          strokeWidth: s.width,
          fill: i.fill ? s.color : 'none',
          ...(s.dash && { strokeDasharray: s.dash.join(' ') }),
        };
        if (i.kind === 'circle') return <circle key={n} cx={i.x} cy={i.y} r={i.r} {...look} />;
        if (i.kind === 'rect')
          return <rect key={n} x={i.x} y={i.y} width={i.w} height={i.h} {...look} />;
        const points = i.pts.map((p) => p.join(',')).join(' ');
        return i.closed ? (
          <polygon key={n} points={points} {...look} />
        ) : (
          <polyline key={n} points={points} {...look} />
        );
      })}
    </>
  );
});

/** Co výkres ukazuje: profese podlaží, nebo plány základů. */
function Content({ value, has }: { value: FloorTrade | 'foundation'; has: readonly FloorTrade[] }) {
  const { t } = useTranslation();
  const base = useProjectStore((s) => !!s.project.foundation);
  return (
    <select
      aria-label={t('onsite.content')}
      data-testid="onsite-content"
      value={value}
      onChange={(e) => {
        const v = e.target.value as typeof value;
        useOnSite.setState(
          v === 'foundation' ? { foundation: true } : { foundation: false, trade: v },
        );
      }}
    >
      {has.map((x) => (
        <option key={x} value={x}>
          {t(`floorDrawing.trade.${x}`)}
        </option>
      ))}
      {base && <option value="foundation">{t('onsite.base.title')}</option>}
    </select>
  );
}

export function OnSitePlan() {
  const base = useProjectStore((s) => !!s.project.foundation);
  const { foundation } = useOnSite();
  const focus = useProjectStore((s) => s.focusRequest);
  const floorId = useProjectStore((s) => s.floorId);
  const project = useProjectStore((s) => s.project);
  // hledaný prvek je na podlaží
  const seen = useRef(focus?.n);
  useEffect(() => {
    if (focus && focus.n !== seen.current) useOnSite.setState({ foundation: false });
    seen.current = focus?.n;
  }, [focus]);
  if (!foundation || !base) return <OnSiteFloor />;
  const has = FLOOR_TRADES.filter((x) => floorId && floorHasTrade(project, floorId, x));
  return <FoundationBrowse tools={<Content value="foundation" has={has} />} />;
}

/** Výkres podlaží jen ke čtení: posun prstem, přiblížení dvěma, klepnutí ukáže údaje. */
function OnSiteFloor() {
  const { t } = useTranslation();
  const { project, floorId, selection, select, setFloor } = useProjectStore();
  const focus = useProjectStore((s) => s.focusRequest);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const { trade, view: kept } = useOnSite();
  const box = useRef<HTMLDivElement>(null);
  const size = useBoxSize(box);

  const fitted = useMemo(() => {
    if (!floorId) return null;
    const points: Point[] = [
      ...Object.values(project.wallNodes).filter((n) => n.floorId === floorId),
      ...Object.values(project.units).filter((u) => u.floorId === floorId),
      ...Object.values(project.devices).flatMap((d) => {
        const at = d.floorId === floorId ? resolveDevice(project, d)?.pose : null;
        return at ? [at] : [];
      }),
    ];
    return points.length ? fitView(points, size.width, size.height, 24) : null;
  }, [project, floorId, size]);
  const view = (kept?.floorId === floorId && kept?.at) || fitted;
  const setView = (at: View | null) => {
    follow.current.on = false;
    useOnSite.setState({ view: at && floorId ? { floorId, at } : null });
  };
  const { zoom, handlers } = usePanZoom(box, size, view, setView, {
    onTap: tap,
    onEscape: () => select(null),
  });

  // nalezený prvek nebo štítek s QR kódem: na střed a zblízka
  /** Hledaný objekt drží střed, i když údaje pod výkresem plochu zmenší; posun ho pustí. */
  const follow = useRef<{ n: number; on: boolean }>({ n: 0, on: false });
  useEffect(() => {
    if (!focus?.points.length || !size.width) return;
    if (follow.current.n !== focus.n) follow.current = { n: focus.n, on: true };
    if (!follow.current.on) return;
    const near = focus.points.flatMap(({ x, y }) => [
      { x: x - 1500, y: y - 1500 },
      { x: x + 1500, y: y + 1500 },
    ]);
    if (floorId)
      useOnSite.setState({
        view: { floorId, at: fitView(near, size.width, size.height, 8) },
      });
  }, [focus, size]);

  const scale = view ? drawingScale(view) : 100;
  const has = FLOOR_TRADES.filter((x) => floorId && floorHasTrade(project, floorId, x));
  const content = has.includes(trade) ? trade : 'electrical';
  const drawing = useMemo(
    () =>
      floorId
        ? floorDrawingOf(
            project,
            floorId,
            { scale, format: 'A3', trade: content },
            byCode,
            shortLabels(labels),
            t,
          )
        : null,
    [project, floorId, scale, content, byCode, labels, t],
  );
  const paper = drawing?.toModel;
  /** Bod plochy v mm papíru. */
  const onPaper = (m: Point) => ({
    x: paper!.ox + (m.x - paper!.cx) / paper!.scale,
    y: paper!.oy + (m.y - paper!.cy) / paper!.scale,
  });

  function tap(px: Point) {
    if (!view || !drawing || !floorId) return;
    const at = toWorld(view, px);
    const q = onPaper(at);
    const mark = nearestMark(drawing, q.x, q.y, FINGER_PX / (view.scale * scale));
    if (mark) return select({ kind: mark.kind, id: mark.id });
    const place = placeAt(project, floorId, at, 0);
    select(
      place.wallId
        ? { kind: 'wall', id: place.wallId }
        : place.roomId
          ? { kind: 'room', id: place.roomId }
          : null,
    );
  }

  const mark = drawing?.marks.find((m) => m.id === selection?.id);
  const room =
    selection?.kind === 'room' && floorId
      ? resolveFloorRooms(project, floorId).rooms.find((r) => r.id === selection.id)?.polygon
      : null;
  const wall = selection?.kind === 'wall' ? project.walls[selection.id] : undefined;
  const ends = wall && [project.wallNodes[wall.startNode]!, project.wallNodes[wall.endNode]!];
  return (
    <section className="onsite-plan" aria-label={t('onsite.plan')}>
      <div className="onsite-tools">
        <div role="group" aria-label={t('photo.floor')}>
          {project.floorOrder.map((id) => (
            <Action
              key={id}
              aria-pressed={id === floorId}
              onClick={() => {
                setFloor(id);
                select(null);
              }}
            >
              {project.floors[id]!.name}
            </Action>
          ))}
        </div>
        <Content value={content} has={has} />
      </div>
      <div
        ref={box}
        className="onsite-view"
        role="application"
        tabIndex={0}
        aria-label={t('onsite.canvas')}
        data-testid="onsite-view"
        {...(view && { 'data-scale': view.scale, 'data-ox': view.x, 'data-oy': view.y })}
        {...handlers}
      >
        {view && paper && drawing ? (
          <svg width={size.width} height={size.height} aria-hidden>
            <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
              {room && (
                <polygon
                  className="onsite-area"
                  points={room.map((q) => `${q.x},${q.y}`).join(' ')}
                />
              )}
            </g>
            <g
              fontFamily={VECTOR_FONT}
              fill="#101828"
              strokeLinejoin="round"
              strokeLinecap="round"
              transform={`translate(${view.x + view.scale * (paper.cx - paper.ox * scale)} ${
                view.y + view.scale * (paper.cy - paper.oy * scale)
              }) scale(${view.scale * scale})`}
            >
              <DrawingItems drawing={drawing} />
              {mark && <circle className="onsite-mark" cx={mark.x} cy={mark.y} r={4.5} />}
            </g>
            {ends && (
              <line
                className="onsite-mark"
                x1={view.x + ends[0]!.x * view.scale}
                y1={view.y + ends[0]!.y * view.scale}
                x2={view.x + ends[1]!.x * view.scale}
                y2={view.y + ends[1]!.y * view.scale}
              />
            )}
          </svg>
        ) : (
          <p>{t('photo.noPlan')}</p>
        )}
      </div>
      <div className="onsite-zoom">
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
          label={t('onsite.fit')}
          icon={<ZoomFitRegular />}
          onClick={() => setView(null)}
        />
      </div>
      {selection && <ObjectSheet of={selection} labels={labels} close={() => select(null)} />}
    </section>
  );
}

/** Údaje o objektu, na který uživatel klepnul, a zápis přímo k jeho místu. */
function ObjectSheet({
  of,
  labels,
  close,
}: {
  of: NonNullable<Selection>;
  labels: ReadonlyMap<Id, string>;
  close: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const about = describe();
  if (!about) return null;
  const { title, facts, floorId, roomId, wallId, point } = about;
  return (
    <aside className="onsite-sheet" aria-label={title} data-testid="onsite-sheet">
      <div>
        <strong>{title}</strong>
        <IconAction label={t('onsite.close')} icon={<DismissRegular />} onClick={close} />
      </div>
      <ul>
        {facts.filter(Boolean).map((x) => (
          <li key={String(x)}>{x}</li>
        ))}
      </ul>
      <div className="onsite-actions">
        <Action
          kind="primary"
          data-mcp-private=""
          onClick={() =>
            openArea({ kind: 'site', tab: 'defects', defect: { floorId, roomId, wallId, point } })
          }
        >
          {t('onsite.defect')}
        </Action>
        {(wallId || roomId) && <SiteDiary place={wallId ? { wallId } : { roomId: roomId! }} />}
      </div>
    </aside>
  );

  function describe() {
    const floor = (id: Id) => p.floors[id]?.name;
    const roomText = (id: Id | null) => (id && p.rooms[id] ? roomName(t, p, p.rooms[id]!) : '');
    if (of.kind === 'device') {
      const d = p.devices[of.id];
      if (!d) return null;
      const at = resolveDevice(p, d);
      const item = byCode.get(d.catalogCode);
      const name = item?.name ?? d.catalogCode;
      const panel = Object.values(p.panels).find((x) => x.deviceId === d.id);
      const mark = panel?.label || d.label;
      const roomId = roomFinder(p)(d.id);
      return {
        title: mark || name,
        facts: [
          mark && name,
          [roomText(roomId), floor(d.floorId)].filter(Boolean).join(' · '),
          at?.heightMm != null && t('onsite.height', { mm: formatNumber(at.heightMm) }),
          labels.get(d.id) && t('onsite.circuit', { label: labels.get(d.id) }),
        ],
        floorId: d.floorId,
        roomId,
        wallId: at?.pose.wallId ?? null,
        point: at ? { x: Math.round(at.pose.x), y: Math.round(at.pose.y) } : null,
      };
    }
    if (of.kind === 'unit') {
      const u = p.units[of.id];
      if (!u) return null;
      const place = placeAt(p, u.floorId, u, 0);
      const kind = t(`services.kind.${u.kind}`);
      return {
        title: u.name || kind,
        facts: [
          u.name && kind,
          [roomText(place.roomId), floor(u.floorId)].filter(Boolean).join(' · '),
          u.radiator,
        ],
        ...place,
        wallId: null,
      };
    }
    if (of.kind === 'room') {
      const r = p.rooms[of.id];
      if (!r) return null;
      const area = resolveFloorRooms(p, r.floorId).rooms.find((x) => x.id === r.id)?.areaM2;
      return {
        title: roomName(t, p, r),
        facts: [floor(r.floorId), area != null && t('onsite.area', { m2: formatNumber(area) })],
        floorId: r.floorId,
        roomId: r.id,
        wallId: null,
        point: null,
      };
    }
    const w = of.kind === 'wall' ? p.walls[of.id] : null;
    if (!w) return null;
    return {
      title: t('site.wall'),
      facts: [floor(w.floorId), t('onsite.thickness', { mm: formatNumber(w.thicknessMm) })],
      floorId: w.floorId,
      roomId: null,
      wallId: w.id,
      point: null,
    };
  }
}
