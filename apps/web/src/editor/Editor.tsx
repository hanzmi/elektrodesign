import { type Id, type Point, type Project, execute } from '@ed/core';
import {
  type PolylinePoint,
  type SnapResult,
  addOpening,
  addRoom,
  addWalls,
  distance,
  floorWalls,
  interiorPoint,
  lerp,
  moveAssembly,
  moveDevice,
  moveWall,
  moveWallNode,
  placeDevice,
  normalize,
  perpLeft,
  occupiedOnWall,
  openingSpanLayout,
  panelSpansMm,
  offsetForClearance,
  openingDefaults,
  openingClearance,
  openingEdges,
  placeOpeningOnWalls,
  pointInPolygon,
  projectOnSegment,
  resizeOpeningEdge,
  STANDARD_OPENING_WIDTHS_MM,
  resolveFloorRooms,
  resizeFaceSpan,
  type SpanSide,
  roomAt,
  straightRun,
  snapPoint,
  updateOpening,
  wallJoints,
  wallOutlines,
} from '@ed/geometry';
import type Konva from 'konva';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  Arc,
  Arrow,
  Circle,
  Group,
  Image as KImage,
  Layer,
  Line,
  Rect,
  Stage,
  Text,
} from 'react-konva';
import { proposeDevicePlacement } from '@ed/electrical';
import { DEVICE_DRAG_TYPE, useCatalog } from '../catalog';
import { useProjectStore, userCtx } from '../store';
import { type DeviceView, DeviceShape, floorDeviceViews } from './DeviceLayer';
import { type ClearanceSide, OpeningDimensions } from './OpeningDimensions';
import { usePdfPage } from '../import/pdf-lazy';
import { useImageFromBytes } from './useImage';
import { WallDimensions } from './WallDimensions';
import {
  type View,
  INITIAL_VIEW,
  fitView,
  localToWorld,
  toWorld,
  worldToLocal,
  zoomAt,
} from './view';

const SNAP_PX = 10;
/** Měřítko podkladu před kalibrací: 10 mm na pixel obrázku. */
export const DEFAULT_MM_PER_UNIT = 10;

interface DraftPoint {
  pp: PolylinePoint;
  pos: Point;
}

/** Pomocné body pro kalibraci a zarovnání, které panel nástroje zpracuje. */
export interface PickState {
  points: Point[];
}

export function Editor(props: {
  picks: Point[];
  onPick: (p: Point) => void;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const {
    project: model,
    floorId,
    tool,
    selection,
    settings,
    assets,
    dispatch,
    batch,
    select,
    commandError,
    multi,
    toggleMulti,
  } = useProjectStore();
  const { byCode } = useCatalog();
  const setCommandError = (message: string) => useProjectStore.setState({ commandError: message });
  /** Náhled prvku pod kurzorem s nástrojem Prvek. */
  const [ghost, setGhost] = useState<DeviceView | null>(null);
  /** Rozpracovaný posun stěny tažením (kolmo k ose, mm). */
  const [dragWall, setDragWall] = useState<{ id: Id; start: Point; offsetMm: number } | null>(null);
  // náhled posunu: stejný příkaz nad kopií modelu (bez zápisu do historie)
  const preview = useMemo(() => {
    if (!dragWall || dragWall.offsetMm === 0) return { project: model, ok: true };
    try {
      const cmd = moveWall({ id: dragWall.id, offsetMm: dragWall.offsetMm });
      return { project: execute(model, cmd, userCtx).state, ok: true };
    } catch {
      return { project: model, ok: false };
    }
  }, [model, dragWall]);
  const project = preview.project;
  const wallGrab = useRef<Point | null>(null);
  /** Naposledy zvolená strana posunu při přepisu kóty (pamatuje se mezi úpravami). */
  const lastSpanSide = useRef<SpanSide>('end');
  const [view, setView] = useState<View>(INITIAL_VIEW);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [snap, setSnap] = useState<SnapResult | null>(null);
  const [draft, setDraft] = useState<DraftPoint[]>([]);
  const [roomDraft, setRoomDraft] = useState<Point[]>([]);
  const [dragNode, setDragNode] = useState<{ id: Id; pos: Point } | null>(null);
  const [dragOpening, setDragOpening] = useState<{
    id: Id;
    wallId: Id;
    offsetMm: number;
    widthMm: number;
  } | null>(null);
  /** Rozpracovaný zápis do kóty: pole nad plátnem a co se s hodnotou stane. */
  const [editDim, setEditDim] = useState<{
    screen: Point;
    value: string;
    /** U kót stěn: kterou stranu posunout a jak se strany jmenují na obrazovce. */
    sides?: { start: string; end: string; startFirst: boolean; value: SpanSide };
    apply: (valueMm: number, side: SpanSide) => void;
  } | null>(null);
  const panning = useRef<{ start: Point; view: View } | null>(null);
  const stageRef = useRef<Konva.Stage>(null);

  const floor = floorId ? project.floors[floorId] : undefined;
  const placement = floor?.placement ?? { offsetMm: { x: 0, y: 0 }, rotationDeg: 0 };

  const plan = usePlan(project, floorId);

  // po importu (nebo jiné žádosti) zobrazit celý půdorys podlaží
  const fitRequest = useProjectStore((s) => s.fitRequest);
  useEffect(() => {
    if (!fitRequest || !floorId) return;
    const pts = Object.values(useProjectStore.getState().project.wallNodes)
      .filter((n) => n.floorId === floorId)
      .map((n) => localToWorld(n, placement));
    setView(fitView(pts, props.width, props.height));
    // jen na novou žádost, ne při každé změně plátna
  }, [fitRequest]);

  // přiblížení na místo (kontrola návrhu): okolí bodů s rezervou, aby byl vidět i kontext
  const focusRequest = useProjectStore((s) => s.focusRequest);
  useEffect(() => {
    if (!focusRequest || focusRequest.points.length === 0) return;
    const pad = FOCUS_PAD_MM;
    const pts = focusRequest.points.flatMap((p) => [
      { x: p.x - pad, y: p.y - pad },
      { x: p.x + pad, y: p.y + pad },
    ]);
    setView(
      fitView(
        pts.map((p) => localToWorld(p, placement)),
        props.width,
        props.height,
      ),
    );
  }, [focusRequest]);
  const reference = useMemo(() => {
    if (tool !== 'align' || !floorId) return null;
    const other = project.floorOrder.find((f) => f !== floorId);
    if (!other) return null;
    const pl = project.floors[other]!.placement;
    return floorWalls(project, other).map(
      (w) => [localToWorld(w.a, pl), localToWorld(w.b, pl)] as const,
    );
  }, [tool, project, floorId]);

  // přerušení rozpracovaného kreslení při změně nástroje / podlaží
  useEffect(() => {
    setDraft([]);
    setRoomDraft([]);
  }, [tool, floorId]);

  const tolMm = SNAP_PX / view.scale;
  /** Dosah přichycení prvku ke stěně: aspoň 400 mm, při oddálení víc. */
  const deviceTolMm = Math.max(400, 3 * tolMm);

  /** Vloží položku katalogu na bod (souřadnice podlaží) – klik nebo přetažení (C3). */
  const placeAt = (local: Point, code: string | null) => {
    const item = code ? byCode.get(code) : undefined;
    if (!floorId || !item) return;
    const prop = proposeDevicePlacement(project, floorId, item, local, deviceTolMm);
    if (!prop.ok) {
      setCommandError(t(`device.${prop.reason}`));
      return;
    }
    dispatch(
      placeDevice({
        floorId,
        catalogCode: item.code,
        placement: prop.placement,
        mounting: prop.mounting,
        heightMm: prop.heightMm,
      }),
    );
  };

  /** Prvek (nebo jeho rámeček) přetažený v plánu: nová poloha podle stejných pravidel. */
  const moveDeviceTo = (v: DeviceView, local: Point) => {
    if (!floorId) return;
    const asmId = v.device.placement.kind === 'assembly' ? v.device.placement.assemblyId : null;
    const item = v.item;
    if (!item) return;
    const prop = proposeDevicePlacement(project, floorId, item, local, deviceTolMm);
    if (!prop.ok) {
      setCommandError(t(`device.${prop.reason}`));
      return;
    }
    if (asmId) dispatch(moveAssembly({ id: asmId, placement: prop.placement }));
    else dispatch(moveDevice({ id: v.device.id, placement: prop.placement }));
  };

  /** Stěny, u kterých kreslíme vnitřní a venkovní kóty (jedna stěna za každý přímý běh). */
  const dimensionWalls = useMemo(() => {
    if (tool !== 'select') return [];
    if (!dragWall)
      return selection?.kind === 'wall' && project.walls[selection.id] ? [selection.id] : [];
    const own = straightRun(project, dragWall.id);
    if (!own) return [];
    const out: Id[] = [dragWall.id];
    const seen = new Set(own.walls);
    for (const w of Object.values(project.walls)) {
      if (seen.has(w.id) || !(own.nodes.has(w.startNode) || own.nodes.has(w.endNode))) continue;
      const run = straightRun(project, w.id);
      run?.walls.forEach((id) => seen.add(id));
      out.push(w.id);
    }
    return out;
  }, [tool, dragWall, selection, project]);

  /**
   * Přichycení bodu. `chain` jsou dosud zadané body kreslení: poslední je kotva, předposlední
   * určuje směr předchozího úseku pro magnet na pravý úhel. Shift vynutí pravý úhel.
   */
  const snapAt = (
    local: Point,
    chain: readonly Point[] = [],
    ignore?: Set<Id>,
    shift = false,
  ): SnapResult => {
    if (!settings.snapping) return { point: local, kind: 'none' };
    const anchor = chain.at(-1);
    const prev = chain.at(-2);
    return snapPoint(local, plan.snapTarget, {
      toleranceMm: tolMm,
      anchor,
      referenceDir: anchor && prev ? { x: anchor.x - prev.x, y: anchor.y - prev.y } : undefined,
      forceOrtho: shift,
      gridMm: settings.gridMm,
      ignoreIds: ignore,
    });
  };

  const pointer = (): { world: Point; local: Point } | null => {
    const px = stageRef.current?.getPointerPosition();
    if (!px) return null;
    const world = toWorld(view, px);
    return { world, local: worldToLocal(world, placement) };
  };

  const finishWalls = (closed: boolean) => {
    if (floorId && draft.length >= 2) {
      dispatch(
        addWalls({
          floorId,
          points: draft.map((d) => d.pp),
          closed,
          thicknessMm: settings.wallThicknessMm,
          type: settings.wallType,
        }),
      );
    }
    setDraft([]);
  };

  /** Zapíše hodnotu kóty: posune otvor tak, aby měl zadaný odstup od líce stěny. */
  const commitDimension = (side?: SpanSide) => {
    if (!editDim) return;
    setEditDim(null);
    const value = Number(editDim.value.replace(',', '.'));
    if (Number.isFinite(value)) editDim.apply(value, side ?? editDim.sides?.value ?? 'end');
  };

  /** Otevře pole pro zápis kóty na místě `at` (souřadnice podlaží). */
  const openDimensionEdit = (
    at: Point,
    valueMm: number,
    apply: (v: number, side: SpanSide) => void,
    sides?: { start: string; end: string; startFirst: boolean; value: SpanSide },
  ) => {
    const w = localToWorld(at, placement);
    setEditDim({
      screen: { x: view.x + w.x * view.scale, y: view.y + w.y * view.scale },
      value: String(Math.round(valueMm)),
      apply,
      ...(sides && { sides }),
    });
  };

  /** Názvy konců úseku podle jeho směru na obrazovce (levá/pravá, horní/dolní stěna). */
  const spanSideLabels = (a: Point, b: Point) => {
    const wa = localToWorld(a, placement);
    const wb = localToWorld(b, placement);
    const dx = wb.x - wa.x;
    const dy = wb.y - wa.y;
    const [first, second] = Math.abs(dx) >= Math.abs(dy) ? ['left', 'right'] : ['top', 'bottom'];
    const startIsFirst = Math.abs(dx) >= Math.abs(dy) ? dx > 0 : dy > 0;
    return {
      start: t(`dimension.side.${startIsFirst ? first : second}`),
      end: t(`dimension.side.${startIsFirst ? second : first}`),
      startFirst: startIsFirst,
    };
  };

  /** Zadaný odstup otvoru od líce stěny: posune otvor. */
  const applyClearance = (openingId: Id, side: ClearanceSide, value: number) => {
    const o = project.openings[openingId];
    const c = openingClearance(project, openingId);
    if (!o || !c) return;
    const offsetMm = offsetForClearance({ ...c, widthMm: o.widthMm, side, valueMm: value });
    if (offsetMm !== o.offsetMm) dispatch(updateOpening({ id: o.id, offsetMm }));
  };

  const finishRoom = () => {
    if (floorId && roomDraft.length >= 3) {
      dispatch(addRoom({ floorId, boundary: { kind: 'manual', polygon: roomDraft } }));
    }
    setRoomDraft([]);
  };

  // klávesy: Enter dokončí, Esc zruší
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, select, textarea')) return;
      if (e.key === 'Enter') {
        if (tool === 'wall') finishWalls(false);
        if (tool === 'room') finishRoom();
      }
      if (e.key === 'Escape') {
        setDraft([]);
        setRoomDraft([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onMove = (e?: Konva.KonvaEventObject<MouseEvent>) => {
    const ptr = pointer();
    if (!ptr) return;
    if (panning.current) {
      const px = stageRef.current!.getPointerPosition()!;
      const { start, view: v0 } = panning.current;
      setView({ ...v0, x: v0.x + px.x - start.x, y: v0.y + px.y - start.y });
      return;
    }
    const chain = tool === 'wall' ? draft.map((d) => d.pos) : tool === 'room' ? roomDraft : [];
    const s = snapAt(ptr.local, chain, undefined, e?.evt.shiftKey ?? false);
    setSnap(s);
    setCursor(s.point);
    if (tool === 'device' && floorId) {
      const item = settings.deviceCode ? byCode.get(settings.deviceCode) : undefined;
      const prop = item
        ? proposeDevicePlacement(project, floorId, item, ptr.local, deviceTolMm)
        : null;
      if (item && prop?.ok) {
        const device = {
          id: 'ghost' as Id,
          origin: 'manual' as const,
          locked: false,
          floorId,
          catalogCode: item.code,
          placement: prop.placement,
          mounting: prop.mounting,
          heightMm: prop.heightMm,
          label: '',
          confidence: null,
          reason: null,
          review: null,
        };
        const v = floorDeviceViews(
          { ...project, devices: { ['ghost' as Id]: device } },
          floorId,
          byCode,
        )[0];
        setGhost(v ?? null);
      } else setGhost(null);
    } else if (ghost) setGhost(null);
  };

  const onDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    // pravé tlačítko během kreslení stěn ukončí lomenou čáru (zadané úseky zůstanou)
    if (e.evt.button === 2 && tool === 'wall' && draft.length > 0) {
      e.evt.preventDefault();
      finishWalls(false);
      return;
    }
    // posun pohledu: prostřední / pravé tlačítko, nebo mezerník + levé
    if (e.evt.button === 1 || e.evt.button === 2) {
      e.evt.preventDefault();
      panning.current = { start: stageRef.current!.getPointerPosition()!, view };
    }
  };

  const onUp = () => {
    panning.current = null;
  };

  const onClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0 || !floorId) return;
    const ptr = pointer();
    if (!ptr) return;
    switch (tool) {
      case 'wall': {
        const s = snapAt(
          ptr.local,
          draft.map((d) => d.pos),
          undefined,
          e.evt.shiftKey,
        );
        // klik na první bod uzavře obrys
        if (draft.length >= 3 && distance(s.point, draft[0]!.pos) <= tolMm) {
          finishWalls(true);
          return;
        }
        if (e.evt.detail >= 2) {
          finishWalls(false);
          return;
        }
        setDraft([...draft, { pp: toPolylinePoint(s), pos: s.point }]);
        return;
      }
      case 'opening': {
        // nový otvor na nejbližší stěnu, do nejbližší volné mezery mezi ostatními otvory
        const kind = settings.openingKind;
        const width = openingDefaults(kind).widthMm;
        // i s případným pouzdrem (výchozí strana začátek, jako u nových dveří)
        const span = openingSpanLayout({
          kind,
          widthMm: width,
          swing: { hinge: 'start', side: 'left' },
        });
        const place = placeOpeningOnWalls(plan.walls, ptr.local, span.spanWidthMm, tolMm, (wid) =>
          occupiedOnWall(project, wid),
        );
        if (!place) return;
        dispatch(addOpening({ ...place, offsetMm: place.offsetMm + span.centerShiftMm, kind }));
        return;
      }
      case 'room': {
        const s = snapAt(ptr.local, roomDraft, undefined, e.evt.shiftKey);
        if (roomDraft.length === 0) {
          const area = roomAt(plan.rooms.detected, ptr.local);
          const taken =
            area &&
            plan.rooms.rooms.some(
              (r) =>
                r.polygon &&
                pointInPolygon(interiorPoint(r.polygon) ?? ptr.local, area.axisPolygon),
            );
          if (area && !taken) {
            dispatch(addRoom({ floorId, boundary: { kind: 'auto', seed: ptr.local } }));
            return;
          }
        }
        if (roomDraft.length >= 3 && distance(s.point, roomDraft[0]!) <= tolMm) {
          finishRoom();
          return;
        }
        setRoomDraft([...roomDraft, s.point]);
        return;
      }
      case 'device':
        placeAt(ptr.local, settings.deviceCode);
        return;
      case 'calibrate':
      case 'align':
        props.onPick(
          tool === 'calibrate' ? ptr.world : props.picks.length < 2 ? ptr.local : ptr.world,
        );
        return;
      case 'select':
        if (e.target === e.target.getStage()) select(null);
        return;
    }
  };

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const px = stageRef.current!.getPointerPosition()!;
    if (e.evt.ctrlKey || !e.evt.shiftKey) {
      setView(zoomAt(view, px, e.evt.deltaY < 0 ? 1.15 : 1 / 1.15));
    }
  };

  const underlay = floor?.underlay;
  const underlayBytes = underlay ? assets[underlay.assetId] : undefined;
  const isPdfUnderlay = underlay?.kind === 'pdf';
  const bitmap = useImageFromBytes(
    isPdfUnderlay ? undefined : underlayBytes,
    mimeOf(underlay?.assetId),
  );
  const pdfPage = usePdfPage(underlayBytes, underlay?.page ?? 1, isPdfUnderlay);
  // PDF se vykreslí do plátna s pxPerPt pixely na bod; jednotkou podkladu je bod
  const img = isPdfUnderlay ? (pdfPage?.canvas ?? null) : bitmap;
  const pxPerUnit = isPdfUnderlay ? (pdfPage?.pxPerPt ?? 1) : 1;
  const selectable = tool === 'select';
  const px = (n: number) => n / view.scale; // velikost v mm pro n pixelů

  const status = `${t('plan.stats', {
    walls: plan.walls.length,
    openings: plan.openings.length,
    rooms: plan.rooms.rooms.length,
    devices: floorId
      ? Object.values(project.devices).filter((d) => d.floorId === floorId).length
      : 0,
  })}`;

  return (
    <div
      className="editor"
      data-testid="editor"
      data-scale={view.scale}
      data-ox={view.x}
      data-oy={view.y}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DEVICE_DRAG_TYPE)) e.preventDefault();
      }}
      onDrop={(e) => {
        const code = e.dataTransfer.getData(DEVICE_DRAG_TYPE);
        if (!code) return;
        e.preventDefault();
        stageRef.current?.setPointersPositions(e.nativeEvent);
        const ptr = pointer();
        if (ptr) placeAt(ptr.local, code);
      }}
    >
      <Stage
        ref={stageRef}
        width={props.width}
        height={props.height}
        x={view.x}
        y={view.y}
        scaleX={view.scale}
        scaleY={view.scale}
        onMouseMove={onMove}
        onMouseDown={onDown}
        onMouseUp={onUp}
        onClick={onClick}
        onWheel={onWheel}
      >
        {/* podklad */}
        <Layer listening={false}>
          {underlay && underlay.visible && img && (
            <Group
              x={placement.offsetMm.x}
              y={placement.offsetMm.y}
              rotation={placement.rotationDeg}
            >
              <KImage
                image={img}
                x={underlay.offsetMm.x}
                y={underlay.offsetMm.y}
                scaleX={(underlay.mmPerUnit ?? DEFAULT_MM_PER_UNIT) / pxPerUnit}
                scaleY={(underlay.mmPerUnit ?? DEFAULT_MM_PER_UNIT) / pxPerUnit}
                rotation={underlay.rotationDeg}
                opacity={underlay.opacity}
              />
            </Group>
          )}
          {reference?.map(([a, b], i) => (
            <Line
              key={i}
              points={[a.x, a.y, b.x, b.y]}
              stroke="#7a5af8"
              strokeWidth={px(2)}
              dash={[px(6), px(4)]}
            />
          ))}
        </Layer>

        {/* půdorys podlaží */}
        <Layer>
          <Group x={placement.offsetMm.x} y={placement.offsetMm.y} rotation={placement.rotationDeg}>
            {plan.rooms.rooms.map((r) => {
              const room = project.rooms[r.id]!;
              if (!r.polygon) return null;
              const sel = selection?.kind === 'room' && selection.id === r.id;
              const pending = room.review === 'pending';
              const label = interiorPoint(r.polygon);
              return (
                <Group key={r.id}>
                  <Line
                    points={r.polygon.flatMap((p) => [p.x, p.y])}
                    closed
                    fill={sel ? 'rgba(23,92,211,0.18)' : 'rgba(23,92,211,0.07)'}
                    stroke={sel ? '#175cd3' : pending ? PENDING_COLOR : 'rgba(0,0,0,0)'}
                    strokeWidth={px(1.5)}
                    dash={pending && !sel ? [px(6), px(4)] : []}
                    listening={selectable}
                    onClick={() => select({ kind: 'room', id: r.id })}
                  />
                  {label && (
                    <Text
                      x={label.x}
                      y={label.y}
                      text={roomLabel(room, r.areaM2, t)}
                      fontSize={px(12)}
                      fill="#344054"
                      align="center"
                      listening={false}
                      offsetX={px(40)}
                      width={px(80)}
                    />
                  )}
                </Group>
              );
            })}

            {plan.joints.map((j, i) => (
              <Line
                key={`j${i}`}
                points={j.flatMap((p) => [p.x, p.y])}
                closed
                fill="#475467"
                listening={false}
              />
            ))}
            {plan.walls.map((w) => {
              const outline = plan.outlines.get(w.id);
              if (!outline) return null;
              const sel = selection?.kind === 'wall' && selection.id === w.id;
              const auto = project.walls[w.id]!.origin === 'auto';
              const pending = project.walls[w.id]!.review === 'pending';
              return (
                <Line
                  key={w.id}
                  points={outline.flatMap((p) => [p.x, p.y])}
                  closed
                  fill={sel ? '#175cd3' : auto ? '#98a2b3' : '#475467'}
                  stroke={pending && !sel ? PENDING_COLOR : '#1d2939'}
                  strokeWidth={pending && !sel ? px(1.5) : px(0.75)}
                  dash={pending && !sel ? [px(6), px(4)] : []}
                  listening={selectable}
                  onClick={() => select({ kind: 'wall', id: w.id })}
                  draggable={selectable}
                  onMouseDown={() => {
                    // místo uchopení: dragstart přijde až po pár pixelech pohybu
                    wallGrab.current = pointer()?.local ?? null;
                  }}
                  onDragStart={() => {
                    select({ kind: 'wall', id: w.id });
                    const start = wallGrab.current ?? pointer()?.local;
                    if (start) setDragWall({ id: w.id, start, offsetMm: 0 });
                  }}
                  onDragMove={(e) => {
                    // tvar kreslíme z náhledu modelu, Konva ho nesmí posouvat sama
                    e.target.position({ x: 0, y: 0 });
                    const ptr = pointer();
                    const mw = model.walls[w.id]!;
                    const a = model.wallNodes[mw.startNode]!;
                    const b = model.wallNodes[mw.endNode]!;
                    if (!ptr || !dragWall) return;
                    const n = perpLeft(normalize({ x: b.x - a.x, y: b.y - a.y }));
                    const along =
                      (ptr.local.x - dragWall.start.x) * n.x +
                      (ptr.local.y - dragWall.start.y) * n.y;
                    setDragWall({ ...dragWall, offsetMm: Math.round(along / 10) * 10 });
                  }}
                  onDragEnd={(e) => {
                    e.target.position({ x: 0, y: 0 });
                    if (dragWall && dragWall.offsetMm !== 0) {
                      dispatch(moveWall({ id: dragWall.id, offsetMm: dragWall.offsetMm }));
                    }
                    setDragWall(null);
                  }}
                  data-testid="wall"
                />
              );
            })}

            {plan.openings.map((o) => (
              <OpeningShape
                key={o.id}
                project={project}
                openingId={o.id}
                selected={selection?.kind === 'opening' && selection.id === o.id}
                listening={selectable}
                onSelect={() => select({ kind: 'opening', id: o.id })}
                px={px}
                override={dragOpening?.id === o.id ? dragOpening : null}
                dragTo={(p) => {
                  // nejbližší stěna v dosahu (i jiná než současná), mimo ostatní otvory
                  const span = openingSpanLayout(o);
                  const fit = placeOpeningOnWalls(plan.walls, p, span.spanWidthMm, tolMm, (wid) =>
                    occupiedOnWall(project, wid, o.id),
                  );
                  if (!fit) return null;
                  const place = { ...fit, offsetMm: fit.offsetMm + span.centerShiftMm };
                  setDragOpening({ id: o.id, widthMm: o.widthMm, ...place });
                  const w = project.walls[place.wallId]!;
                  const a = project.wallNodes[w.startNode]!;
                  const b = project.wallNodes[w.endNode]!;
                  return lerp(a, b, place.offsetMm / distance(a, b));
                }}
                onMoveEnd={() => {
                  if (
                    dragOpening?.id === o.id &&
                    (dragOpening.offsetMm !== o.offsetMm || dragOpening.wallId !== o.wallId)
                  ) {
                    dispatch(
                      updateOpening({
                        id: o.id,
                        wallId: dragOpening.wallId,
                        offsetMm: dragOpening.offsetMm,
                      }),
                    );
                  }
                  setDragOpening(null);
                }}
              />
            ))}

            {/* prvky (M2): značky na líci stěny, u okna, v rámečku nebo volně */}
            {floorId &&
              floorDeviceViews(project, floorId, byCode).map((v) => {
                const asmId =
                  v.device.placement.kind === 'assembly' ? v.device.placement.assemblyId : null;
                const sel =
                  (selection?.kind === 'device' && selection.id === v.device.id) ||
                  (selection?.kind === 'assembly' && selection.id === asmId) ||
                  multi.includes(v.device.id);
                return (
                  <DeviceShape
                    key={v.device.id}
                    view={v}
                    selected={sel}
                    px={px}
                    showLabel={settings.showDeviceLabels}
                    heightText={
                      v.device.mounting === 'wall'
                        ? t('device.heightLabel', { height: v.heightMm ?? '?' })
                        : null
                    }
                    draggable={selectable && !v.device.locked}
                    onClick={(e) => {
                      if (!selectable) return;
                      e.cancelBubble = true;
                      if (e.evt.shiftKey) {
                        // přidání do výběru pro rámeček (i dosud vybraný prvek)
                        const cur = selection?.kind === 'device' ? selection.id : null;
                        if (cur && multi.length === 0 && cur !== v.device.id) {
                          toggleMulti(cur);
                        }
                        toggleMulti(v.device.id);
                        return;
                      }
                      select({ kind: 'device', id: v.device.id });
                    }}
                    onDragEnd={(local) => moveDeviceTo(v, local)}
                  />
                );
              })}
            {tool === 'device' && ghost && (
              <DeviceShape
                view={ghost}
                selected={false}
                px={px}
                showLabel={false}
                heightText={null}
                draggable={false}
                ghost
                onClick={() => undefined}
                onDragEnd={() => undefined}
              />
            )}

            {/* úchyty na krajích otvorů pro změnu šířky (jen ve výběru) */}
            {selectable &&
              plan.openings.flatMap((o) => {
                const w = project.walls[o.wallId]!;
                const a = project.wallNodes[w.startNode]!;
                const b = project.wallNodes[w.endNode]!;
                const len = distance(a, b);
                // při přetahování na jinou stěnu úchyty skryjeme
                if (len === 0 || (dragOpening?.id === o.id && dragOpening.wallId !== o.wallId))
                  return [];
                const span =
                  dragOpening?.id === o.id
                    ? { wallLengthMm: len, ...dragOpening }
                    : { wallLengthMm: len, offsetMm: o.offsetMm, widthMm: o.widthMm };
                const edges = openingEdges(span);
                return (['start', 'end'] as const).map((edge) => {
                  const pos = lerp(a, b, (edge === 'start' ? edges.startMm : edges.endMm) / len);
                  return (
                    <Rect
                      key={`${o.id}-${edge}`}
                      name={`opening-handle-${edge}`}
                      x={pos.x}
                      y={pos.y}
                      offsetX={px(4)}
                      offsetY={px(4)}
                      width={px(8)}
                      height={px(8)}
                      fill="#fff"
                      stroke="#f79009"
                      strokeWidth={px(1.5)}
                      draggable
                      onDragMove={(e) => {
                        const pr = projectOnSegment({ x: e.target.x(), y: e.target.y() }, a, b);
                        const next = resizeOpeningEdge({
                          wallLengthMm: len,
                          offsetMm: o.offsetMm,
                          widthMm: o.widthMm,
                          edge,
                          positionMm: pr.t * len,
                          occupied: occupiedOnWall(project, o.wallId, o.id),
                          // drobný odpor u standardních šířek dveří: ~10 px na obrazovce
                          ...(settings.snapping &&
                            (o.kind === 'door' || o.kind === 'pocketDoor') && {
                              snapWidthsMm: STANDARD_OPENING_WIDTHS_MM,
                              snapTolMm: px(10),
                            }),
                        });
                        const e2 = openingEdges({ wallLengthMm: len, ...next });
                        e.target.position(
                          lerp(a, b, (edge === 'start' ? e2.startMm : e2.endMm) / len),
                        );
                        setDragOpening({ id: o.id, wallId: o.wallId, ...next });
                      }}
                      onDragEnd={() => {
                        if (
                          dragOpening &&
                          (dragOpening.widthMm !== o.widthMm || dragOpening.offsetMm !== o.offsetMm)
                        ) {
                          dispatch(
                            updateOpening({
                              id: o.id,
                              offsetMm: dragOpening.offsetMm,
                              widthMm: dragOpening.widthMm,
                            }),
                          );
                        }
                        setDragOpening(null);
                        select({ kind: 'opening', id: o.id });
                      }}
                    />
                  );
                });
              })}

            {/* uzly pro posun (jen ve výběru) */}
            {selectable &&
              plan.nodes.map((n) => {
                const pos = dragNode?.id === n.id ? dragNode.pos : n;
                return (
                  <Circle
                    key={n.id}
                    x={pos.x}
                    y={pos.y}
                    radius={px(4)}
                    fill="#fff"
                    stroke="#175cd3"
                    strokeWidth={px(1.5)}
                    draggable
                    onDragMove={(e) => {
                      const s = snapAt(
                        { x: e.target.x(), y: e.target.y() },
                        undefined,
                        new Set([n.id]),
                      );
                      e.target.position(s.point);
                      setDragNode({ id: n.id, pos: s.point });
                    }}
                    onDragEnd={() => {
                      if (dragNode)
                        dispatch(moveWallNode({ id: n.id, x: dragNode.pos.x, y: dragNode.pos.y }));
                      setDragNode(null);
                    }}
                    onClick={() => select({ kind: 'wallNode', id: n.id })}
                  />
                );
              })}

            {/* vnitřní a venkovní kóty: vybraná stěna, při tažení stěny i ty, které mění délku */}
            {floorId &&
              dimensionWalls.map((id) => (
                <WallDimensions
                  key={id}
                  project={project}
                  floorId={floorId}
                  wallId={id}
                  isInside={(p) =>
                    plan.rooms.detected.some((r) => pointInPolygon(p, r.axisPolygon))
                  }
                  px={px}
                  editable={!dragWall}
                  onEdit={(span, at) =>
                    openDimensionEdit(
                      at,
                      span.lengthMm,
                      (v, side) => {
                        const cmds = resizeFaceSpan(project, id, span, v, side);
                        if (cmds.length === 1) dispatch(cmds[0]!);
                        else if (cmds.length > 1) batch(cmds, 'wall.resizeSpan');
                      },
                      { ...spanSideLabels(span.a, span.b), value: lastSpanSide.current },
                    )
                  }
                />
              ))}

            {/* kóty odstupů vybraného / taženého otvoru */}
            {(() => {
              const id =
                dragOpening?.id ??
                (selectable && selection?.kind === 'opening' ? selection.id : null);
              if (!id || !project.openings[id]) return null;
              return (
                <OpeningDimensions
                  project={project}
                  openingId={id}
                  override={dragOpening?.id === id ? dragOpening : null}
                  px={px}
                  onEdit={(side, at, valueMm) =>
                    openDimensionEdit(at, valueMm, (v) => applyClearance(id, side, v))
                  }
                />
              );
            })()}

            {/* velikost posunu stěny během tažení */}
            {dragWall &&
              dragWall.offsetMm !== 0 &&
              (() => {
                const w = project.walls[dragWall.id]!;
                const a = project.wallNodes[w.startNode]!;
                const b = project.wallNodes[w.endNode]!;
                const c = lerp(a, b, 0.5);
                return (
                  <Text
                    x={c.x}
                    y={c.y - w.thicknessMm / 2 - px(22)}
                    text={t(preview.ok ? 'wall.moveLabel' : 'wall.moveBlocked', {
                      offset: Math.abs(dragWall.offsetMm),
                    })}
                    fontSize={px(13)}
                    fill={preview.ok ? '#f79009' : '#d92d20'}
                    fontStyle="bold"
                    listening={false}
                  />
                );
              })()}

            {/* šířka otvoru během tažení úchytu */}
            {dragOpening &&
              (() => {
                const w = project.walls[dragOpening.wallId]!;
                const a = project.wallNodes[w.startNode]!;
                const b = project.wallNodes[w.endNode]!;
                const len = distance(a, b);
                const c = lerp(a, b, dragOpening.offsetMm / len);
                return (
                  <Text
                    x={c.x}
                    y={c.y - w.thicknessMm / 2 - px(22)}
                    text={t('opening.widthLabel', { width: Math.round(dragOpening.widthMm) })}
                    fontSize={px(13)}
                    fill="#f79009"
                    fontStyle="bold"
                    listening={false}
                    data-testid="opening-width-label"
                  />
                );
              })()}

            {/* rozpracovaná stěna / místnost */}
            {tool === 'wall' && draft.length > 0 && cursor && (
              <Line
                points={[...draft.map((d) => d.pos), cursor].flatMap((p) => [p.x, p.y])}
                stroke="#175cd3"
                strokeWidth={settings.wallThicknessMm}
                opacity={0.35}
                lineCap="square"
                listening={false}
              />
            )}
            {tool === 'room' && roomDraft.length > 0 && cursor && (
              <Line
                points={[...roomDraft, cursor].flatMap((p) => [p.x, p.y])}
                stroke="#175cd3"
                strokeWidth={px(1.5)}
                dash={[px(6), px(4)]}
                listening={false}
              />
            )}
            {(tool === 'wall' || tool === 'room' || tool === 'opening') &&
              cursor &&
              snap &&
              snap.kind !== 'none' && (
                <Rect
                  x={cursor.x - px(5)}
                  y={cursor.y - px(5)}
                  width={px(10)}
                  height={px(10)}
                  stroke="#f79009"
                  strokeWidth={px(1.5)}
                  listening={false}
                />
              )}
          </Group>

          {/* body kalibrace / zarovnání */}
          {props.picks.map((p, i) => {
            const w = tool === 'align' && i < 2 ? localToWorld(p, placement) : p;
            return (
              <Circle key={i} x={w.x} y={w.y} radius={px(5)} fill="#f04438" listening={false} />
            );
          })}
        </Layer>
      </Stage>
      {editDim?.sides && (
        <div
          className="dimension-sides"
          role="radiogroup"
          aria-label={t('dimension.moveSide')}
          style={{ left: editDim.screen.x, top: editDim.screen.y }}
        >
          {(editDim.sides.startFirst
            ? (['start', 'both', 'end'] as const)
            : (['end', 'both', 'start'] as const)
          ).map((side) => (
            <button
              key={side}
              role="radio"
              aria-checked={editDim.sides!.value === side}
              // nepřebírat fokus z pole, jinak by se hodnota zapsala dřív, než se zvolí strana
              onMouseDown={(e) => e.preventDefault()}
              // klik na stranu zadanou hodnotu rovnou zapíše posunem té strany
              onClick={() => {
                lastSpanSide.current = side;
                commitDimension(side);
              }}
            >
              {side === 'both' ? t('dimension.side.both') : editDim.sides![side]}
            </button>
          ))}
        </div>
      )}
      {editDim && (
        <input
          className="dimension-input"
          data-testid="dimension-input"
          aria-label={t('opening.clearanceEdit')}
          autoFocus
          inputMode="decimal"
          style={{ left: editDim.screen.x, top: editDim.screen.y }}
          value={editDim.value}
          onChange={(e) => setEditDim({ ...editDim, value: e.target.value })}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDimension();
            if (e.key === 'Escape') setEditDim(null);
            e.stopPropagation();
          }}
          onBlur={() => commitDimension()}
        />
      )}
      <div className="editor-status" data-testid="plan-stats">
        {status}
        {cursor && ` · x ${Math.round(cursor.x)} mm, y ${Math.round(cursor.y)} mm`}
        {snap && snap.kind !== 'none' && ` · ${t(`snap.${snap.kind}`)}`}
        {commandError && (
          <span className="editor-error" role="alert">
            {' · '}
            {t('editor.commandRejected', { message: commandError })}
          </span>
        )}
      </div>
    </div>
  );
}

function usePlan(project: Project, floorId: Id | null) {
  return useMemo(() => {
    if (!floorId) {
      return {
        walls: [],
        outlines: new Map(),
        joints: [],
        nodes: [],
        openings: [],
        rooms: { rooms: [], detected: [], outlines: [] },
        snapTarget: { nodes: [], walls: [] },
      } as unknown as ReturnType<typeof compute>;
    }
    return compute(project, floorId);
  }, [project, floorId]);
}

function compute(project: Project, floorId: Id) {
  const walls = floorWalls(project, floorId);
  const wallIds = new Set(walls.map((w) => w.id));
  const nodes = Object.values(project.wallNodes).filter((n) => n.floorId === floorId);
  const outlines = wallOutlines(walls);
  return {
    walls,
    outlines,
    joints: wallJoints(walls, outlines),
    nodes,
    openings: Object.values(project.openings).filter((o) => wallIds.has(o.wallId)),
    rooms: resolveFloorRooms(project, floorId),
    snapTarget: { nodes, walls: walls.map((w) => ({ id: w.id, a: w.a, b: w.b })) },
  };
}

function toPolylinePoint(s: SnapResult): PolylinePoint {
  if (s.kind === 'node' && s.refId) return { nodeId: s.refId };
  if (s.refId && s.t !== undefined && s.t > 0 && s.t < 1) return { wallId: s.refId, t: s.t };
  return { x: Math.round(s.point.x), y: Math.round(s.point.y) };
}

function mimeOf(name?: string): string {
  return name && /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png';
}

function roomLabel(room: Project['rooms'][Id], areaM2: number | null, t: TFunction): string {
  const head = [room.number, room.name].filter(Boolean).join(' ') || t('room.unnamed');
  const area =
    areaM2 === null
      ? ''
      : `\n${t('room.area', { area: areaM2.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}`;
  return head + area;
}

/** Návrh čekající na kontrolu (stěna, otvor, místnost z importu). */
const PENDING_COLOR = '#dc6803';
/** Rezerva kolem entity při přiblížení z kontroly návrhu (mm). */
const FOCUS_PAD_MM = 1500;

function OpeningShape(props: {
  project: Project;
  openingId: Id;
  selected: boolean;
  listening: boolean;
  onSelect: () => void;
  px: (n: number) => number;
  /** Rozpracovaná stěna, šířka a poloha během tažení. */
  override: { wallId?: Id; offsetMm: number; widthMm: number } | null;
  /** Tažení otvoru: vrátí nový střed (na stěně), nebo null, když otvor nemá kam. */
  dragTo: (p: Point) => Point | null;
  onMoveEnd: () => void;
}) {
  const o = { ...props.project.openings[props.openingId]!, ...props.override };
  const w = props.project.walls[o.wallId]!;
  const a = props.project.wallNodes[w.startNode]!;
  const b = props.project.wallNodes[w.endNode]!;
  const len = distance(a, b);
  if (len === 0) return null;
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const c = lerp(a, b, o.offsetMm / len);
  const half = o.widthMm / 2;
  const th = w.thicknessMm;
  const pending = props.project.openings[props.openingId]!.review === 'pending';
  const color = props.selected ? '#175cd3' : pending ? PENDING_COLOR : '#1d2939';
  return (
    <Group
      name="opening"
      x={c.x}
      y={c.y}
      rotation={angle}
      listening={props.listening}
      onClick={props.onSelect}
      draggable={props.listening}
      onDragStart={props.onSelect}
      onDragMove={(e) => {
        const to = props.dragTo({ x: e.target.x(), y: e.target.y() });
        e.target.position(to ?? c);
      }}
      onDragEnd={props.onMoveEnd}
    >
      <Rect
        x={-half}
        y={-th / 2}
        width={o.widthMm}
        height={th}
        fill="#fff"
        stroke={color}
        strokeWidth={props.px(0.75)}
      />
      {o.kind === 'window' && (
        <>
          <Line points={[-half, -th / 6, half, -th / 6]} stroke={color} strokeWidth={props.px(1)} />
          <Line points={[-half, th / 6, half, th / 6]} stroke={color} strokeWidth={props.px(1)} />
        </>
      )}
      {o.kind === 'door' && o.swing && (
        <Arc
          x={o.swing.hinge === 'start' ? -half : half}
          y={o.swing.side === 'left' ? -th / 2 : th / 2}
          innerRadius={0}
          outerRadius={o.widthMm}
          angle={90}
          rotation={doorArcRotation(o.swing)}
          stroke={color}
          strokeWidth={props.px(1)}
        />
      )}
      {o.kind === 'frenchDoor' && o.swing && (
        <>
          {/* dvě křídla po polovině šířky, prosklení naznačené tenkou čarou v ose */}
          <Line points={[-half, 0, half, 0]} stroke={color} strokeWidth={props.px(0.5)} />
          {(['start', 'end'] as const).map((hinge) => (
            <Arc
              key={hinge}
              x={hinge === 'start' ? -half : half}
              y={o.swing!.side === 'left' ? -th / 2 : th / 2}
              innerRadius={0}
              outerRadius={half}
              angle={90}
              rotation={doorArcRotation({ hinge, side: o.swing!.side })}
              stroke={color}
              strokeWidth={props.px(1)}
            />
          ))}
        </>
      )}
      {(o.kind === 'liftSlide' || o.kind === 'tiltSlide') && o.panels && (
        <>
          {/* dílce od začátku otvoru: fixní v jedné rovině, posuvné v druhé s přesahem
              na souseda ve směru posunu; šipka ukazuje směr posunu, čárkovaně PSK */}
          {panelSpansMm(o.widthMm, o.panels).map(({ startMm, endMm, panel }, i) => {
            const x0 = startMm - half;
            const x1 = endMm - half;
            const lap = Math.min(o.widthMm * 0.05, (x1 - x0) * 0.25);
            // posuvná rovina na straně swing.side (left = záporné y), fixní na druhé straně
            const sign = (o.swing?.side ?? 'left') === 'left' ? -1 : 1;
            const y = panel.slide ? (sign * th) / 6 : (-sign * th) / 6;
            const ay = sign * (th / 2 + props.px(6));
            const inset = (x1 - x0) * 0.2;
            return (
              <Group key={i}>
                {i > 0 && (
                  <Line
                    points={[x0, -th / 3, x0, th / 3]}
                    stroke={color}
                    strokeWidth={props.px(0.75)}
                  />
                )}
                <Line
                  points={[
                    panel.slide === 'start' ? x0 - lap : x0,
                    y,
                    panel.slide === 'end' ? x1 + lap : x1,
                    y,
                  ]}
                  stroke={color}
                  strokeWidth={props.px(1.5)}
                  dash={panel.slide && o.kind === 'tiltSlide' ? [props.px(5), props.px(3)] : []}
                />
                {panel.slide && (
                  <Arrow
                    points={
                      panel.slide === 'end'
                        ? [x0 + inset, ay, x1 - inset, ay]
                        : [x1 - inset, ay, x0 + inset, ay]
                    }
                    stroke={color}
                    fill={color}
                    strokeWidth={props.px(1)}
                    pointerLength={props.px(6)}
                    pointerWidth={props.px(5)}
                  />
                )}
              </Group>
            );
          })}
        </>
      )}
      {o.kind === 'pocketDoor' && o.swing && (
        <>
          {/* pouzdro ve stěně vedle otvoru (čárkovaně), křídlo zajeté zčásti do pouzdra a šipka posunu */}
          <Rect
            x={o.swing.hinge === 'start' ? -half - o.widthMm : half}
            y={-th / 4}
            width={o.widthMm}
            height={th / 2}
            fill="#fff"
            stroke={color}
            strokeWidth={props.px(0.75)}
            dash={[props.px(4), props.px(3)]}
          />
          <Line
            points={
              o.swing.hinge === 'start'
                ? [-half - o.widthMm * 0.9, 0, -half + o.widthMm * 0.2, 0]
                : [half - o.widthMm * 0.2, 0, half + o.widthMm * 0.9, 0]
            }
            stroke={color}
            strokeWidth={props.px(2.5)}
          />
          <Arrow
            points={
              o.swing.hinge === 'start'
                ? [half * 0.6, -th / 2 - props.px(6), -half * 0.6, -th / 2 - props.px(6)]
                : [-half * 0.6, -th / 2 - props.px(6), half * 0.6, -th / 2 - props.px(6)]
            }
            stroke={color}
            fill={color}
            strokeWidth={props.px(1)}
            pointerLength={props.px(6)}
            pointerWidth={props.px(5)}
          />
        </>
      )}
      {o.kind === 'gate' && (
        <Line
          points={[-half, 0, half, 0]}
          stroke={color}
          strokeWidth={props.px(1)}
          dash={[props.px(6), props.px(4)]}
        />
      )}
    </Group>
  );
}

/** Oblouk dveří: od roviny stěny ke straně otevírání (osa y míří dolů, „left“ = záporné y). */
function doorArcRotation(swing: { hinge: 'start' | 'end'; side: 'left' | 'right' }): number {
  if (swing.hinge === 'start') return swing.side === 'left' ? 270 : 0;
  return swing.side === 'left' ? 180 : 90;
}
