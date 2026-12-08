import type { Id, Point, Project } from '@ed/core';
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
  moveWallNode,
  occupiedOnWall,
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
  roomAt,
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
import { useProjectStore } from '../store';
import { type ClearanceSide, OpeningDimensions } from './OpeningDimensions';
import { useImageFromBytes } from './useImage';
import { type View, INITIAL_VIEW, localToWorld, toWorld, worldToLocal, zoomAt } from './view';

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
  const { project, floorId, tool, selection, settings, assets, dispatch, select, commandError } =
    useProjectStore();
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
  const [editDim, setEditDim] = useState<{
    openingId: Id;
    side: ClearanceSide;
    screen: Point;
    value: string;
  } | null>(null);
  const panning = useRef<{ start: Point; view: View } | null>(null);
  const stageRef = useRef<Konva.Stage>(null);

  const floor = floorId ? project.floors[floorId] : undefined;
  const placement = floor?.placement ?? { offsetMm: { x: 0, y: 0 }, rotationDeg: 0 };

  const plan = usePlan(project, floorId);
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

  const snapAt = (local: Point, anchor?: Point, ignore?: Set<Id>): SnapResult => {
    if (!settings.snapping) return { point: local, kind: 'none' };
    return snapPoint(local, plan.snapTarget, {
      toleranceMm: tolMm,
      anchor,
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
  const commitDimension = () => {
    if (!editDim) return;
    setEditDim(null);
    const value = Number(editDim.value.replace(',', '.'));
    const o = project.openings[editDim.openingId];
    const c = openingClearance(project, editDim.openingId);
    if (!o || !c || !Number.isFinite(value)) return;
    const offsetMm = offsetForClearance({
      ...c,
      widthMm: o.widthMm,
      side: editDim.side,
      valueMm: value,
    });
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

  const onMove = () => {
    const ptr = pointer();
    if (!ptr) return;
    if (panning.current) {
      const px = stageRef.current!.getPointerPosition()!;
      const { start, view: v0 } = panning.current;
      setView({ ...v0, x: v0.x + px.x - start.x, y: v0.y + px.y - start.y });
      return;
    }
    const anchor =
      tool === 'wall' ? draft.at(-1)?.pos : tool === 'room' ? roomDraft.at(-1) : undefined;
    const s = snapAt(ptr.local, anchor);
    setSnap(s);
    setCursor(s.point);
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
        const anchor = draft.at(-1)?.pos;
        const s = snapAt(ptr.local, anchor);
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
        const width = openingDefaults(settings.openingKind).widthMm;
        const place = placeOpeningOnWalls(plan.walls, ptr.local, width, tolMm, (wid) =>
          occupiedOnWall(project, wid),
        );
        if (!place) return;
        dispatch(addOpening({ ...place, kind: settings.openingKind }));
        return;
      }
      case 'room': {
        const s = snapAt(ptr.local, roomDraft.at(-1));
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
  const img = useImageFromBytes(
    underlay ? assets[underlay.assetId] : undefined,
    mimeOf(underlay?.assetId),
  );
  const selectable = tool === 'select';
  const px = (n: number) => n / view.scale; // velikost v mm pro n pixelů

  const status = `${t('plan.stats', {
    walls: plan.walls.length,
    openings: plan.openings.length,
    rooms: plan.rooms.rooms.length,
  })}`;

  return (
    <div
      className="editor"
      data-testid="editor"
      data-scale={view.scale}
      data-ox={view.x}
      data-oy={view.y}
      onContextMenu={(e) => e.preventDefault()}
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
                scaleX={underlay.mmPerUnit ?? DEFAULT_MM_PER_UNIT}
                scaleY={underlay.mmPerUnit ?? DEFAULT_MM_PER_UNIT}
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
              const label = interiorPoint(r.polygon);
              return (
                <Group key={r.id}>
                  <Line
                    points={r.polygon.flatMap((p) => [p.x, p.y])}
                    closed
                    fill={sel ? 'rgba(23,92,211,0.18)' : 'rgba(23,92,211,0.07)'}
                    stroke={sel ? '#175cd3' : 'rgba(0,0,0,0)'}
                    strokeWidth={px(1.5)}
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
              return (
                <Line
                  key={w.id}
                  points={outline.flatMap((p) => [p.x, p.y])}
                  closed
                  fill={sel ? '#175cd3' : auto ? '#98a2b3' : '#475467'}
                  stroke="#1d2939"
                  strokeWidth={px(0.75)}
                  listening={selectable}
                  onClick={() => select({ kind: 'wall', id: w.id })}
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
                  const place = placeOpeningOnWalls(plan.walls, p, o.widthMm, tolMm, (wid) =>
                    occupiedOnWall(project, wid, o.id),
                  );
                  if (!place) return null;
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
                            o.kind === 'door' && {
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
                  onEdit={(side, at, valueMm) => {
                    const w = localToWorld(at, placement);
                    setEditDim({
                      openingId: id,
                      side,
                      screen: { x: view.x + w.x * view.scale, y: view.y + w.y * view.scale },
                      value: String(Math.round(valueMm)),
                    });
                  }}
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
          onBlur={commitDimension}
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
  const color = props.selected ? '#175cd3' : '#1d2939';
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
      {(o.kind === 'liftSlide' || o.kind === 'tiltSlide') && (
        <>
          {/* pevné a posuvné křídlo v různých rovinách, šipka ukazuje směr posunu */}
          <Line
            points={[0 - o.widthMm * 0.05, th / 6, half, th / 6]}
            stroke={color}
            strokeWidth={props.px(1.5)}
          />
          <Line
            points={[-half, -th / 6, o.widthMm * 0.05, -th / 6]}
            stroke={color}
            strokeWidth={props.px(1.5)}
            dash={o.kind === 'tiltSlide' ? [props.px(5), props.px(3)] : []}
          />
          <Arrow
            points={[-half * 0.7, -th / 6 - props.px(6), half * 0.4, -th / 6 - props.px(6)]}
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
