import { saveUnit } from '@ed/services';
import { UnitLayer } from './UnitLayer';
import { stripSettings } from '../stripTypes';
import { updateDevice } from '@ed/geometry';
import { ZoomFitRegular, ZoomInRegular, ZoomOutRegular } from '@fluentui/react-icons';
import { createPortal } from 'react-dom';
import { disciplineOf } from '@ed/lowvoltage';
import { realSizeMm, symbolScaleRange, symbolSizeMm } from './symbol-size';
import { deviceBoxes, roomLabelAt } from './label-layout';
import { arrows, nudge } from './nudge';
import { transferDevices } from './deviceTransfer';
import { SocketDimensions } from './SocketDimensions';
import { EquipmentTools } from './EquipmentTools';
import { StairLayer } from './StairLayer';
import { openPlanMenu } from './ObjectMenu';
import { useBulkStore } from '../bulkEdit';
import { openPlanDetail, planActions, removeObjects, selectedTargets } from '../objectActions';
import { Clearances, EquipmentHandles, alignEdges, clearanceAreas } from './EquipmentHandles';
import { type Equipment, moveEquipment, withGroups } from '@ed/core';
import { Furniture } from './Furniture';
import {
  type AnchorPlacement,
  type Assembly,
  type Command,
  type CommandContext,
  type Id,
  type Point,
  type Project,
  execute,
} from '@ed/core';
import {
  type PolylinePoint,
  type RoutePoint,
  type SnapResult,
  addOpening,
  addRiser,
  addRoutePath,
  moveRouteNode,
  splitRouteEdge,
  vertices,
  bbox,
  footprint,
  groupCollisions,
  translatedEquipment,
  alignEquipment,
  equipmentCollisions,
  equipmentIssues,
  equipmentOutline,
  doorSwings,
  saveEquipment,
  saveProtection,
  addRoom,
  addWalls,
  distance,
  findFrameJoin,
  floorWalls,
  interiorPoint,
  joinFrame,
  lerp,
  moveAssembly,
  moveDevice,
  moveWall,
  moveWallNode,
  placeDevice,
  normalize,
  perpLeft,
  planWallMove,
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
  resolveDevice,
  resolveFloorRooms,
  resolvePlacement,
  rotate,
  resizeFaceSpan,
  type SpanSide,
  roomAt,
  straightRun,
  snapNodeMove,
  snapPoint,
  updateOpening,
  wallJoints,
  wallOutlines,
} from '@ed/geometry';
import type Konva from 'konva';
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { usePlanView } from './planView';
import { useStable } from './useStable';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Arc, Circle, Group, Image as KImage, Layer, Stage, Text } from 'react-konva';
import { Arrow, Line, Rect } from './planShapes';
import type { CatalogItem } from '@ed/catalog';
import {
  type RoutedCable,
  planConnectBehind,
  keyBinding,
  planBusLink,
  planControl,
  planTraveller,
  setCableBends,
  createPanel,
  frameJoinRule,
  labelTarget,
  proposeDevicePlacement,
  snapDevice,
  type DeviceSnap,
  isSearchKind,
  objectPoints,
} from '@ed/electrical';
import { ConnectPopover, controlFunctionFor } from './ConnectPopover';
import { shortLabels, useCircuitLabels } from './circuit-labels';
import { LinkLayer } from './LinkLayer';
import { SwitchTerminals, terminalPoints } from './SwitchTerminals';
import { cableColorKey, cableColors, highlightedCircuit } from './cable-colors';
import { RouteBendHandles, RouteLayer } from './RouteLayer';
import { useAssemblyBridge } from './bridges';
import { AutoRouteLayer } from './AutoRouteLayer';
import {
  cableKey,
  edgeOccupancy,
  useLiveCables,
  useCircuitRoutes,
  useRoutingOptions,
} from './routing';
import { nextPanelLabel } from './PanelProperties';
import { DEVICE_DRAG_TYPE, catalogDrag, useCatalog } from '../catalog';
import { ignoresProjectShortcuts, isPlanShortcutTarget } from '../shortcuts';
import { catalogGroupOf } from '../catalog-groups';
import { type Selection, type Tool, useProjectStore, userCtx } from '../store';
import {
  type DeviceView,
  symbolCenter,
  AssemblyFrame,
  DeviceShape,
  floorDeviceViews,
  frameSlots,
} from './DeviceLayer';
import { type ClearanceSide, OpeningDimensions } from './OpeningDimensions';
import { usePdfPage } from '../import/pdf-lazy';
import { planCamera, useNavStore } from '../navigate';
import { useImageFromBytes } from './useImage';
import { WallDimensions } from './WallDimensions';
import {
  type View,
  keepVisible,
  screenScale,
  mmPerPx,
  fitView,
  localToWorld,
  toWorld,
  worldToLocal,
  zoomAt,
} from './view';
import { formatNumber, parseNumber } from '../ui/number';

const SNAP_PX = 10;
const NO_OCCUPANCY: Map<Id, number> = new Map();
/** Náhled sloučení do rámečku nad kopií modelu: pevné id nového rámečku. */
const GHOST_CTX: CommandContext = { ids: { next: () => 'ghost-frame' as Id }, actor: 'user' };
/** Co jde v kterém nástroji vybrat kliknutím (bez nástroje cokoli). */
type PickKind =
  'wall' | 'opening' | 'room' | 'device' | 'assembly' | 'cable' | 'routeEdge' | 'riser';
const TOOL_PICKS: Partial<Record<Tool, PickKind[]>> = {
  wall: ['wall'],
  opening: ['opening'],
  room: ['room'],
  // s nástrojem Prvek jdou vybírat i vodiče a otevřít „Připojit k“ – prvky se tak hned propojí
  device: ['device', 'assembly', 'cable'],
  route: ['routeEdge'],
  riser: ['riser'],
};

const GHOST_ID = 'ghost' as Id;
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

/** Krok zoomu tlačítkem a klávesou. */
const ZOOM_STEP = 1.25;

export function Editor(props: {
  legendHost: HTMLDivElement | null;
  /** Spodní lišta: měřítko a krok posunu. */
  toolsHost: HTMLDivElement | null;
  picks: Point[];
  onPick: (p: Point) => void;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const {
    elevationTarget,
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
    pick,
    setPick,
    connectFor,
    updateSettings,
    setTool,
    socketPreview,
    repeatDevice,
    equipmentKind,
    placingEquipment,
    placingModel,
    placementTool,
    equipmentIds,
    zoneShape,
    wallDrawing,
    setWallDrawing,
  } = useProjectStore();
  const circuitLabelMap = useCircuitLabels();
  const planLabels = useMemo(() => shortLabels(circuitLabelMap), [circuitLabelMap]);
  const proposal = useProjectStore((s) => s.proposal);
  const proposalPreview = useMemo(() => {
    if (!proposal) return undefined;
    const devices = new Set<Id>();
    const links = new Set<string>();
    for (const c of proposal.changes) {
      if (c.kind === 'connect') devices.add(c.deviceId);
      if (c.kind === 'addControlLink') links.add(`${c.controllerId}|${JSON.stringify(c.target)}`);
    }
    return { devices, links };
  }, [proposal]);
  const { catalog, byCode } = useCatalog();
  const bridgeOf = useAssemblyBridge();
  const setCommandError = (message: string) => useProjectStore.setState({ commandError: message });
  /** Náhled prvku pod kurzorem s nástrojem Prvek (při sloučení celý budoucí rámeček). */
  const [ghost, setGhost] = useState<DeviceView[] | null>(null);
  /** Náhled ukazuje místo, kam prvek nejde (nástěnný prvek daleko od stěny). */
  const [ghostInvalid, setGhostInvalid] = useState(false);
  const showGhost = (g: { views: DeviceView[]; invalid: boolean } | null) => {
    setGhost(g?.views ?? null);
    setGhostInvalid(g?.invalid ?? false);
  };
  /** Rozpracovaný posun stěny tažením (kolmo k ose, mm). */
  const [dragWall, setDragWall] = useState<{ id: Id; start: Point; offsetMm: number } | null>(null);
  /** Rozpracovaný posun uzlu (rohu) tažením. */
  const [dragNode, setDragNode] = useState<{ id: Id; pos: Point } | null>(null);
  // náhled posunu stěny nebo uzlu: stejný příkaz nad kopií modelu (bez zápisu do historie),
  // aby se napojené stěny překreslovaly už během tažení
  const preview = useMemo(() => {
    const cmd =
      dragWall && dragWall.offsetMm !== 0
        ? moveWall({ id: dragWall.id, offsetMm: dragWall.offsetMm, join: false })
        : dragNode
          ? moveWallNode({ id: dragNode.id, x: dragNode.pos.x, y: dragNode.pos.y, join: false })
          : null;
    if (!cmd) return { project: model, ok: true };
    try {
      return { project: execute(model, cmd, userCtx).state, ok: true };
    } catch {
      return { project: model, ok: false };
    }
  }, [model, dragWall, dragNode]);
  const project = preview.project;
  const wallGrab = useRef<Point | null>(null);
  /** Naposledy zvolená strana posunu při přepisu kóty (pamatuje se mezi úpravami). */
  const lastSpanSide = useRef<SpanSide>('end');
  const stageRef = useRef<Konva.Stage>(null);
  const { view, drawn, setView, moveView, settle } = usePlanView(stageRef, props);
  // levý panel se u některých nástrojů skryje a plátno se posune: výkres zůstane na obrazovce na místě
  const rootRef = useRef<HTMLDivElement>(null);
  const lastSize = useRef({ width: props.width, height: props.height });
  /** Vybraný prvek nebo stěna: po změně panelu nesmí zmizet z plátna. */
  const anchor = useRef<Point | null>(null);
  const lastPos = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const r = rootRef.current?.getBoundingClientRect();
    if (!r) return;
    const prev = lastPos.current;
    lastPos.current = { left: r.left, top: r.top };
    const before = lastSize.current;
    const size = { width: props.width, height: props.height };
    lastSize.current = size;
    if (!prev) return;
    setView((v) => {
      const moved = { ...v, x: v.x + prev.left - r.left, y: v.y + prev.top - r.top };
      return anchor.current ? keepVisible(v, moved, anchor.current, before, size) : moved;
    });
  }, [props.width, props.height]);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [snap, setSnap] = useState<SnapResult | null>(null);
  const [draft, setDraft] = useState<DraftPoint[]>([]);
  const [roomDraft, setRoomDraft] = useState<Point[]>([]);
  /** Rozpracovaná trasa (M4): body nové nebo existující uzly. */
  const [routeDraft, setRouteDraft] = useState<{ pt: RoutePoint; pos: Point }[]>([]);
  const cables = useLiveCables();
  const occupancy = useMemo(() => edgeOccupancy(cables.list), [cables]);
  // otevřený panel Kabelové trasy: trasy obvodů (návrh nebo současné) kreslí vlastní vrstva
  const circuitRoutes = useCircuitRoutes();
  const routePlan = useProjectStore((s) => s.routePlan);
  const hiddenCircuits = useProjectStore((s) => s.hiddenCircuits);
  const inRouteLayer = useMemo(
    () =>
      circuitRoutes
        ? new Set(
            circuitRoutes.routes.circuits.flatMap((c) =>
              c.cables
                .filter((x) => x.edgeIds.length)
                .map((x) =>
                  // silová linka téhož prvku se kvůli jeho datovému kabelu neskrývá
                  x.kind === 'power' || x.kind === 'signal'
                    ? x.deviceId
                    : x.kind + ':' + x.deviceId,
                ),
            ),
          )
        : undefined,
    [circuitRoutes],
  );
  // barvy kabelů podle typu nebo obvodu (M4b C9) – jen kabely zobrazené vrstvy
  const legend = useMemo(() => {
    const layer = settings.linkLayer;
    const shown = cables.list.filter((c) =>
      c.kind === 'power' || c.kind === 'signal'
        ? layer === 'power' || layer === 'all'
        : layer === 'all' || (layer === 'knx' && c.kind === 'bus'),
    );
    return cableColors(project, shown, settings.cableColors);
  }, [project, cables, settings.linkLayer, settings.cableColors]);
  const colorOf = useCallback(
    (c: RoutedCable) => {
      const k = cableColorKey(project, c, settings.cableColors);
      return k === null ? null : (legend.get(k) ?? null);
    },
    [project, settings.cableColors, legend],
  );
  const hotCircuit =
    selection?.kind === 'device' ? highlightedCircuit(project, selection.id) : null;
  const { profile } = useRoutingOptions();
  const [dragOpening, setDragOpening] = useState<{
    id: Id;
    wallId: Id;
    offsetMm: number;
    widthMm: number;
  } | null>(null);
  /** Rozpracovaný zápis do kóty: pole nad plátnem a co se s hodnotou stane. */
  const [editDim, setEditDim] = useState<{
    invalid?: boolean;
    screen: Point;
    value: string;
    /** U kót stěn: kterou stranu posunout a jak se strany jmenují na obrazovce. */
    sides?: { start: string; end: string; startFirst: boolean; value: SpanSide };
    apply: (valueMm: number, side: SpanSide) => void;
  } | null>(null);
  const boxStart = useRef<Point | null>(null);
  const skipBoxClick = useRef(false);
  const [selectionBox, setSelectionBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  function cancelBox() {
    boxStart.current = null;
    setSelectionBox(null);
  }
  useEffect(cancelBox, [tool, floorId]);
  function boxAt(end: Point) {
    const start = boxStart.current;
    if (!start || Math.hypot(start.x - end.x, start.y - end.y) * view.scale < 5) return null;
    return {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x),
      height: Math.abs(start.y - end.y),
    };
  }
  const panning = useRef<{ start: Point; view: View } | null>(null);

  const floor = floorId ? project.floors[floorId] : undefined;
  const placement = floor?.placement ?? { offsetMm: { x: 0, y: 0 }, rotationDeg: 0 };

  const plan = usePlan(project, floorId);

  // Po přechodu na telefon nenechat půdorys mimo viditelnou část plátna.
  const compact = props.width <= 460;
  useEffect(() => {
    if (!compact || !floorId) return;
    const points = Object.values(project.wallNodes)
      .filter((node) => node.floorId === floorId)
      .map((node) => localToWorld(node, placement));
    if (points.length > 1) setView(fitView(points, props.width, props.height - 78, 28));
  }, [compact, floorId]);
  // po importu (nebo jiné žádosti) zobrazit celý půdorys podlaží
  const fitRequest = useProjectStore((s) => s.fitRequest);
  useEffect(() => {
    if (!fitRequest || !floorId) return;
    // i prvky mimo stěny (zahrada, fasáda)
    const pts = [
      ...Object.values(useProjectStore.getState().project.wallNodes).filter(
        (n) => n.floorId === floorId,
      ),
      ...deviceViews.map((v) => v.pose),
    ].map((p) => localToWorld(p, placement));
    setView(fitView(pts, props.width, props.height));
    // jen na novou žádost, ne při každé změně plátna
  }, [fitRequest]);

  // návrat ze souvisejícího modulu na stejné místo výkresu
  useEffect(() => {
    planCamera.current = view;
  }, [view]);
  const camera = useNavStore((s) => s.camera);
  useEffect(() => {
    if (camera) setView(camera.view);
  }, [camera, setView]);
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
    setRouteDraft([]);
  }, [tool, floorId, zoneShape, placementTool]);

  const tolMm = SNAP_PX / view.scale;
  const [equipmentGaps, setEquipmentGaps] = useState<DeviceSnap['gaps']>();
  const [guides, setGuides] = useState<number[][]>([]);
  const [movingItem, setMovingItem] = useState<Equipment | null>(null);
  const [dragFree, setDragFree] = useState<{ id: Id; point: Point } | null>(null);
  useEffect(() => {
    showGhost(null);
  }, [tool, floorId, placementTool]);
  const selectedEquipment = equipmentIds[0];
  const group = equipmentIds.length > 1;
  const movingGroup =
    group && movingItem && equipmentIds.includes(movingItem.id)
      ? translatedEquipment(project, equipmentIds, movingItem)
      : null;
  const collision =
    tool === 'equipment' && movingItem && movingItem.floorId === floorId
      ? movingGroup
        ? groupCollisions(project, movingGroup)
        : equipmentCollisions(project, movingItem)
      : null;
  const [equipmentDraft, setEquipmentDraft] = useState<Equipment | null>(null);
  const found = useMemo(
    () =>
      tool === 'equipment' && floorId
        ? equipmentIssues(project, floorId, (d) => byCode.get(d.catalogCode)?.category === 'socket')
        : [],
    [tool, floorId, project, byCode],
  );
  function alignBox(box: Point & Pick<Equipment, 'widthMm' | 'heightMm'>, shift: boolean) {
    return settings.snapping && !shift
      ? alignEdges(box, project, floorId, Math.min(150, tolMm))
      : { x: box.x, y: box.y, lockX: false, lockY: false };
  }
  /** Obrys vkládaného kusu; model se staví svým bodem vložení. */
  function stamp(pt: Point, byAnchor = false) {
    const m = placingModel && project.visual?.models?.find((x) => x.id === placingModel);
    if (!m) return footprint(equipmentKind, pt);
    const at = byAnchor ? m.anchorMm : { x: m.widthMm / 2, y: m.depthMm / 2 };
    return {
      ...{ kind: equipmentKind, widthMm: m.widthMm, heightMm: m.depthMm },
      ...{ x: pt.x - at.x, y: pt.y - at.y, modelId: m.id, elevationMm: m.heightMm },
      name: m.name.slice(0, 80),
    };
  }
  function equipmentCenter(pt: Point, shift: boolean) {
    const box = stamp(pt, true);
    const pos = alignBox(box, shift);
    return { x: pos.x + box.widthMm / 2, y: pos.y + box.heightMm / 2 };
  }

  /** Náhled napojení při tažení: kde po puštění vznikne roh, T-styk nebo křížení. */
  const joinMarks = useMemo((): Point[] => {
    if (!preview.ok || !settings.snapping) return [];
    const thick = (ids: Id[]) =>
      Math.max(tolMm, ...ids.map((id) => model.walls[id]?.thicknessMm ?? 0));
    const cmd =
      dragWall && dragWall.offsetMm !== 0
        ? moveWall({
            id: dragWall.id,
            offsetMm: dragWall.offsetMm,
            joinTolMm: thick([dragWall.id]),
          })
        : dragNode
          ? moveWallNode({
              id: dragNode.id,
              x: dragNode.pos.x,
              y: dragNode.pos.y,
              joinTolMm: thick(
                Object.values(model.walls)
                  .filter((w) => w.startNode === dragNode.id || w.endNode === dragNode.id)
                  .map((w) => w.id),
              ),
            })
          : null;
    if (!cmd) return [];
    try {
      const joined = execute(model, cmd, userCtx).state;
      const before = preview.project.wallNodes;
      return Object.values(joined.wallNodes)
        .filter((n) => {
          const b = before[n.id];
          return !b || Math.hypot(b.x - n.x, b.y - n.y) > 0.5;
        })
        .map((n) => ({ x: n.x, y: n.y }));
    } catch {
      return [];
    }
  }, [model, preview, dragWall, dragNode, settings.snapping, tolMm, userCtx]);
  const [magnet, setMagnet] = useState<DeviceSnap | null>(null);
  const spacingGuides = magnet?.gaps ?? (collision?.blocked ? undefined : equipmentGaps);
  const lastDrag = useRef<{ raw: Point; snap: DeviceSnap | null } | null>(null);
  const alignDrag = (id: Id, item: CatalogItem | null | undefined, raw: Point, shift: boolean) => {
    const prop =
      floorId && item && settings.snapping && !shift
        ? proposeDevicePlacement(project, floorId, item, raw, deviceTolMm)
        : null;
    const snap =
      prop?.ok && floorId ? snapDevice(project, floorId, id, prop.placement, tolMm) : null;
    lastDrag.current = { raw, snap };
    setMagnet(snap);
    return snap?.point ?? raw;
  };
  const finishDrag = (local: Point, shift: boolean) => {
    const last = lastDrag.current;
    lastDrag.current = null;
    setMagnet(null);
    return { raw: last?.raw ?? local, snap: shift ? null : last?.snap };
  };
  /** Dosah přichycení prvku ke stěně: aspoň 400 mm, při oddálení víc. */
  const deviceTolMm = Math.max(400, 3 * tolMm);

  /** Přiblížení pro velikost značek; mimo rozsah, kde se mění, zůstává stejné. */
  const symbolMmPerPx = symbolScaleRange(mmPerPx(drawn));
  const allViews = useMemo(
    () => (floorId ? floorDeviceViews(project, floorId, byCode, symbolMmPerPx) : []),
    [project, floorId, byCode, symbolMmPerPx],
  );
  /** Prvky skupin skrytých v Zobrazení; vybraný prvek zůstává vidět (nález, výběr v rozvaděči). */
  const hiddenIds = useMemo(() => {
    const shown = new Set(selection?.kind === 'device' ? [selection.id, ...multi] : multi);
    return new Set(
      allViews
        .filter(
          (v) =>
            v.item &&
            settings.hiddenGroups.includes(catalogGroupOf(v.item)) &&
            !shown.has(v.device.id),
        )
        .map((v) => v.device.id),
    );
  }, [allViews, settings.hiddenGroups, selection, multi]);
  const deviceViews = useMemo(
    () => (hiddenIds.size ? allViews.filter((v) => !hiddenIds.has(v.device.id)) : allViews),
    [allViews, hiddenIds],
  );
  const editedView =
    selection?.kind === 'wall' && elevationTarget
      ? deviceViews.find((v) => v.device.id === elevationTarget && v.pose.wallId === selection.id)
      : undefined;
  /** Prvky jiné profese než ve filtru (v2 S1 Q61). */
  const mutedIds = useMemo(() => {
    const d = settings.discipline;
    if (d === 'all') return new Set<Id>();
    return new Set(
      deviceViews
        .filter((v) => v.item && disciplineOf(v.item.category) !== d)
        .map((v) => v.device.id),
    );
  }, [deviceViews, settings.discipline]);

  const clip = useRef<Project['devices'][Id][] | null>(null);
  useEffect(() => {
    clip.current = null;
  }, [floorId]);
  const cancelledGroup = useRef(false);
  const [groupPreview, setGroupPreview] = useState<ReturnType<typeof transferDevices> | null>(null);
  const categoryOf = (code: string) => byCode.get(code)?.category ?? 'other';
  const selectedDevices = multi.map((id) => project.devices[id]!).filter(Boolean);
  function transferAt(v: DeviceView, point: Point) {
    return transferDevices(
      project,
      selectedDevices,
      { x: point.x - v.pose.x, y: point.y - v.pose.y },
      false,
      categoryOf,
    );
  }
  function duplicateGroup(key: string) {
    const devices = key === 'v' ? clip.current : selectedDevices;
    if (!devices?.length || devices.some((d) => d.floorId !== floorId)) return;
    if (key === 'c') {
      clip.current = devices;
      return;
    }
    for (let n = 1; n <= 40; n++) {
      const s = n * 300;
      for (const delta of [
        { x: s, y: 0 },
        { x: -s, y: 0 },
        { x: 0, y: s },
        { x: 0, y: -s },
      ]) {
        const result = transferDevices(project, devices, delta, true, categoryOf).items;
        if (!result) continue;
        const ids = result.map(() => userCtx.ids.next());
        batch(
          result.flatMap(({ device: d, placement }, i) => [
            placeDevice({
              id: ids[i]!,
              catalogCode: d.catalogCode,
              floorId: d.floorId,
              mounting: d.mounting,
              heightMm: d.heightMm,
              placement,
            }),
            ...(d.socketLoad ? [updateDevice({ id: ids[i]!, socketLoad: d.socketLoad })] : []),
          ]),
          t('bulk.duplicate'),
        );
        if (ids.every((id) => useProjectStore.getState().project.devices[id]))
          useProjectStore.setState({ multi: ids, selection: null, connectFor: null });
        return;
      }
    }
    setCommandError(t('bulk.transferError'));
  }

  /**
   * Sloučení do rámečku: padne-li prvek na líci stěny na značku jiného prvku nebo vedle ní,
   * přidá se do jeho rámečku (před ni nebo za ni podle strany). Alt sloučení vypne.
   */
  const frameJoinAt = (item: CatalogItem, placement: AnchorPlacement, exclude?: Id) => {
    if (placement.kind !== 'wall') return null;
    const at = resolvePlacement(project, placement);
    if (!at) return null;
    const slots = frameSlots(allViews, placement.wallId, at.rotationDeg);
    const reach = 1.25 * symbolSizeMm(symbolMmPerPx, realSizeMm(item, null));
    const hit = findFrameJoin(slots, at, reach, exclude);
    if (!hit) return null;
    const asm = project.assemblies[hit.targetId];
    const memberIds = asm ? asm.members.filter((m) => m !== exclude) : [hit.targetId];
    const members = memberIds.flatMap((m) => {
      const it = byCode.get(project.devices[m]?.catalogCode ?? '');
      return it ? [it] : [];
    });
    if (members.length !== memberIds.length) return null;
    return { ...hit, rule: frameJoinRule(catalog, item, members) };
  };
  type FrameJoin = NonNullable<ReturnType<typeof frameJoinAt>>;
  const joinCommand = (deviceId: Id, j: FrameJoin & { rule: { ok: true } }) =>
    joinFrame({
      deviceId,
      targetId: j.targetId,
      index: j.index,
      pitchMm: j.rule.pitchMm,
      maxSlots: j.rule.maxSlots,
    });
  const isOk = (j: FrameJoin | null): j is FrameJoin & { rule: { ok: true } } =>
    j !== null && j.rule.ok;
  /** Jiná řada než rámeček: prvek se položí samostatně a uživatel se dozví proč. */
  const noteSeries = (j: FrameJoin | null) => {
    if (j && !j.rule.ok && j.rule.reason === 'series') setCommandError(t('frame.series'));
  };

  /** Vloží položku katalogu na bod (souřadnice podlaží) – klik nebo přetažení (C3). */
  const placeAt = (local: Point, code: string | null, noJoin = false) => {
    const item = code ? byCode.get(code) : undefined;
    if (!floorId || !item) return;
    const prop = proposeDevicePlacement(
      project,
      floorId,
      item,
      local,
      deviceTolMm,
      noJoin ? undefined : { profile, snapMm: tolMm },
    );
    if (!prop.ok) {
      setCommandError(t(`device.${prop.reason}`));
      return;
    }
    const place = {
      floorId,
      catalogCode: item.code,
      placement: prop.placement,
      mounting: prop.mounting,
      heightMm: prop.heightMm,
    };
    const join = noJoin ? null : frameJoinAt(item, prop.placement);
    if (isOk(join)) {
      const id = userCtx.ids.next();
      batch(
        [placeDevice({ ...place, id }), joinCommand(id, join), bridgeOf(id)],
        t('frame.undoJoin'),
      );
      return;
    }
    if (item.category === 'panel') {
      // rozvaděč: prvek v půdorysu + rozvaděč pro přístroje v jednom kroku zpět
      const id = userCtx.ids.next();
      batch(
        [
          placeDevice({ ...place, id }),
          createPanel({ deviceId: id, label: nextPanelLabel(project) }),
        ],
        t('panelBoard.undoPlace'),
      );
      return;
    }
    if (item.stripProfile) {
      const id = userCtx.ids.next();
      batch(
        [placeDevice({ ...place, id }), updateDevice({ id, ...stripSettings(item, 1) })],
        'Vložit LED pásek',
      );
      return;
    }
    dispatch(placeDevice(place));
    noteSeries(join);
  };

  /**
   * Náhled prvku tak, jak bude ve výkresu (značka, přichycení ke stěně, rámeček) – pro nástroj
   * Prvek i pro přetahování z katalogu.
   */
  const ghostAt = (
    local: Point,
    code: string | null,
    noJoin: boolean,
  ): { views: DeviceView[]; invalid: boolean } | null => {
    const item = code ? byCode.get(code) : undefined;
    if (!floorId || !item) return null;
    const found = proposeDevicePlacement(
      project,
      floorId,
      item,
      local,
      deviceTolMm,
      noJoin ? undefined : { profile, snapMm: tolMm },
    );
    if (!found.ok && found.reason !== 'noWall') return null;
    // mimo stěnu: značka u kurzoru červeně – je vidět, jak bude vypadat, a že ji je třeba ke stěně
    const prop = found.ok
      ? found
      : {
          placement: { kind: 'free' as const, x: local.x, y: local.y, rotationDeg: 0 },
          mounting: item.mounting,
          heightMm: null,
        };
    const device = {
      id: GHOST_ID,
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
    let pv: Project = { ...project, devices: { ...project.devices, [GHOST_ID]: device } };
    const join = noJoin || !found.ok ? null : frameJoinAt(item, prop.placement);
    if (isOk(join)) {
      try {
        pv = execute(pv, joinCommand(GHOST_ID, join), GHOST_CTX).state;
      } catch {
        // plný rámeček: náhled samostatného prvku, chybu ukáže až vložení
      }
    }
    const views = floorDeviceViews(pv, floorId, byCode, symbolMmPerPx);
    const g = views.find((v) => v.device.id === GHOST_ID);
    const frameId = g?.frame?.assembly.id;
    if (!g) return null;
    return {
      views: frameId ? views.filter((v) => v.frame?.assembly.id === frameId) : [g],
      invalid: !found.ok,
    };
  };

  /**
   * Výběr cíle v půdorysu pro okno „Připojit k“: připojení za klepnutý prvek (u svítidla za
   * spínač rovnou i ovládací vazba – klasické světlo), nebo nová ovládací vazba.
   */
  const connectBus = (id: Id, prev: Id, line?: Id) => {
    const plan = planBusLink(
      project,
      id,
      prev,
      (code) => byCode.get(code) ?? null,
      userCtx.ids,
      line,
    );
    if ('error' in plan) {
      setCommandError(plan.error);
      return;
    }
    batch(plan.commands, 'Ruční propojení KNX');
    setPick(null);
    if (settings.linkLayer === 'power' || settings.linkLayer === 'off')
      updateSettings({ linkLayer: 'all' });
  };
  const pickTarget = (targetId: Id) => {
    if (!pick || targetId === pick.deviceId) return;
    const src = project.devices[pick.deviceId];
    const dst = project.devices[targetId];
    if (!src || !dst) return;
    const dstItem = byCode.get(dst.catalogCode) ?? null;
    if (pick.mode === 'bus') return connectBus(src.id, targetId);
    if (pick.mode === 'connect') {
      const panel = Object.values(project.panels).find((x) => x.deviceId === targetId);
      if (panel) {
        setCommandError(t('link.pickPanel'));
        return;
      }
    }
    const itemOf = (code: string) => byCode.get(code) ?? null;
    const plan =
      pick.mode === 'control'
        ? planControl(
            project,
            itemOf,
            src.id,
            targetId,
            controlFunctionFor(dstItem),
            pick.output,
            pick.keyPress
              ? keyBinding(pick.keyPress.key, pick.keyPress.long, controlFunctionFor(dstItem))
              : undefined,
          )
        : pick.mode === 'traveller'
          ? planTraveller(project, itemOf, src.id, targetId)
          : planConnectBehind(project, itemOf, src.id, targetId);
    if (!plan.ok) {
      setCommandError(t(`link.refusal.${plan.reason}`));
      return;
    }
    batch(plan.commands, t(pick.mode === 'control' ? 'link.undoControl' : 'link.undoConnect'));
    setPick(null);
  };

  /**
   * Prvek přetažený v plánu: na značku jiného prvku se přidá do jeho rámečku, jinak se
   * přesune (člen rámečku z něj vypadne, ostatní zůstanou na místě).
   */
  const moveDeviceTo = (v: DeviceView, local: Point, noJoin = false, shift = false) => {
    setDragFree(null);
    if (multi.length > 1 && multi.includes(v.device.id)) {
      setGroupPreview(null);
      if (cancelledGroup.current) {
        cancelledGroup.current = false;
        return;
      }
      const { items: result, error } = transferAt(v, local);
      if (!result) {
        setCommandError(t('bulk.' + error));
        return;
      }
      if (result.some((r) => r.device.id === v.device.id && distance(r.point, v.pose) > 1e-6))
        batch(
          result.map((r) => moveDevice({ id: r.device.id, placement: r.placement })),
          t('bulk.move'),
        );
      return;
    }
    if (!floorId || !v.item) return;
    const { raw, snap } = finishDrag(local, shift);
    const prop = proposeDevicePlacement(project, floorId, v.item, raw, deviceTolMm);
    if (!prop.ok) {
      setCommandError(t(`device.${prop.reason}`));
      return;
    }
    const placement = snap?.placement ?? prop.placement;
    const join = noJoin ? null : frameJoinAt(v.item, placement, v.device.id);
    if (isOk(join)) {
      batch([joinCommand(v.device.id, join), bridgeOf(v.device.id)], t('frame.undoJoin'));
      return;
    }
    dispatch(moveDevice({ id: v.device.id, placement }));
    noteSeries(join);
  };

  /** Rámeček přetažený za obrys: nová poloha podle pravidel prvního člena. */
  const moveAssemblyTo = (assemblyId: Id, local: Point, shift: boolean) => {
    const a = project.assemblies[assemblyId];
    const item = a ? byCode.get(project.devices[a.members[0]!]?.catalogCode ?? '') : undefined;
    if (!floorId || !a || !item) return;
    const { raw, snap } = finishDrag(local, shift);
    const prop = proposeDevicePlacement(project, floorId, item, raw, deviceTolMm);
    if (!prop.ok) {
      setCommandError(t(`device.${prop.reason}`));
      return;
    }
    dispatch(moveAssembly({ id: a.id, placement: snap?.placement ?? prop.placement }));
  };

  const frameLabel = (a: Assembly) =>
    a.orientation === 'horizontal' && settings.showHeights
      ? t('frame.labelHeight', { count: a.members.length, height: a.heightMm ?? '?' })
      : t('frame.label', { count: a.members.length });

  /** Rámečky podlaží s polohou kotvy (pro obrysy). */
  const floorAssemblies = useMemo(() => {
    const seen = new Map<Id, DeviceView>();
    for (const v of deviceViews) if (v.frame) seen.set(v.frame.assembly.id, v);
    return [...seen.values()].flatMap((v) => {
      const base = resolvePlacement(project, v.frame!.assembly.placement);
      return base ? [{ assembly: v.frame!.assembly, base, size: v.size }] : [];
    });
  }, [deviceViews, project]);

  /** Stěny, u kterých kreslíme vnitřní a venkovní kóty (jedna stěna za každý přímý běh). */
  const dimensionWalls = useMemo(() => {
    // kóty ve výběru a v úpravách stěn (nástroj Stěna bez kreslení)
    if (tool !== 'select' && !(tool === 'wall' && !wallDrawing)) return [];
    // posun rohu: kóty stěn napojených na posouvaný roh
    if (dragNode)
      return Object.values(project.walls)
        .filter((w) => w.startNode === dragNode.id || w.endNode === dragNode.id)
        .map((w) => w.id);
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
  }, [tool, wallDrawing, dragWall, dragNode, selection, project]);

  /**
   * Přichycení bodu. `chain` jsou dosud zadané body kreslení: poslední je kotva, předposlední
   * určuje směr předchozího úseku pro magnet na pravý úhel. Shift vynutí pravý úhel.
   */
  /**
   * Posun stěny tažením: krok 10 mm; dojede-li posunutý konec k cizímu uzlu (v toleranci),
   * posun se dorovná přesně na něj, aby se konce při puštění napojily.
   */
  const snapWallOffset = (wallId: Id, along: number): number => {
    const raw = Math.round(along / 10) * 10;
    if (!settings.snapping) return raw;
    const moves = planWallMove(model, wallId, along);
    const mw = model.walls[wallId];
    if (!moves || !mw) return raw;
    const a = model.wallNodes[mw.startNode]!;
    const b = model.wallNodes[mw.endNode]!;
    const nrm = perpLeft(normalize({ x: b.x - a.x, y: b.y - a.y }));
    const moved = new Set(moves.map((m) => m.nodeId));
    let best: { d: number; offset: number } | null = null;
    for (const m of moves)
      for (const o of plan.nodes) {
        if (moved.has(o.id)) continue;
        const d = Math.hypot(o.x - m.x, o.y - m.y);
        if (d <= tolMm && (!best || d < best.d))
          best = { d, offset: along + (o.x - m.x) * nrm.x + (o.y - m.y) * nrm.y };
      }
    return best ? Math.round(best.offset) : raw;
  };

  /** Posun uzlu: přichycení k uzlům a magnet na pravý úhel k sousedním rohům (Shift vynutí). */
  const snapNode = (nodeId: Id, local: Point, shift: boolean): SnapResult => {
    if (!settings.snapping) return { point: local, kind: 'none' };
    const own = Object.values(model.walls).filter(
      (w) => w.startNode === nodeId || w.endNode === nodeId,
    );
    const neighbors = own
      .map((w) => model.wallNodes[w.startNode === nodeId ? w.endNode : w.startNode])
      .filter((x): x is NonNullable<typeof x> => !!x);
    return snapNodeMove(local, neighbors, plan.snapTarget, {
      toleranceMm: tolMm,
      forceOrtho: shift,
      ignoreIds: new Set<Id>([nodeId, ...own.map((w) => w.id)]),
    });
  };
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
  /** Bod pod ukazatelem s přichycením (tažení kuliček zalomení). */
  const snapPointer = (): Point | null => {
    const ptr = pointer();
    return ptr ? snapAt(ptr.local).point : null;
  };
  /** Hrana trasy pod ukazatelem v tomto podlaží (nejbližší v toleranci klikání). */
  const routeEdgeAtPointer = (): Id | null => {
    const ptr = pointer();
    if (!ptr || !floorId) return null;
    let best: { id: Id; d: number } | null = null;
    for (const e of Object.values(project.routeEdges)) {
      const a = project.routeNodes[e.a];
      const b = project.routeNodes[e.b];
      if (!a || !b || e.laying === 'riser' || a.floorId !== floorId) continue;
      const d = projectOnSegment(ptr.local, a, b).distance;
      if (d < Math.max(10 / view.scale, 60) && (!best || d < best.d)) best = { id: e.id, d };
    }
    return best?.id ?? null;
  };

  /** Tolerance napojení stěn při puštění: tloušťka stěny, aspoň tolerance přichycení. */
  const joinTol = (thicknessMm: number) => (settings.snapping ? Math.max(tolMm, thicknessMm) : 0);

  const finishWalls = (closed: boolean) => {
    if (floorId && draft.length >= 2) {
      dispatch(
        addWalls({
          floorId,
          points: draft.map((d) => d.pp),
          closed,
          thicknessMm: settings.wallThicknessMm,
          type: settings.wallType,
          ...(settings.snapping
            ? { autoJoin: { tolMm: Math.max(tolMm, settings.wallThicknessMm) } }
            : {}),
        }),
      );
    }
    setDraft([]);
  };

  /** Zapíše hodnotu kóty: posune otvor tak, aby měl zadaný odstup od líce stěny. */
  const commitDimension = (side?: SpanSide) => {
    if (!editDim) return;
    const r = parseNumber(editDim.value, 'mm');
    // nečitelný zápis zůstane v poli k opravě, zavře ho Escape
    if (!r.ok) return setEditDim({ ...editDim, invalid: true });
    setEditDim(null);
    const value = r.value;
    if (value !== null) editDim.apply(value, side ?? editDim.sides?.value ?? 'end');
  };

  /** Otevře pole pro zápis kóty na místě `at` (souřadnice podlaží). */
  const openDimensionEdit = (
    at: Point,
    valueMm: number,
    apply: (v: number, side: SpanSide) => void,
    sides?: { start: string; end: string; startFirst: boolean; value: SpanSide },
    precise = false,
  ) => {
    const w = localToWorld(at, placement);
    setEditDim({
      screen: { x: view.x + w.x * view.scale, y: view.y + w.y * view.scale },
      value: formatNumber(precise ? valueMm : Math.round(valueMm)),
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

  /** Uzel trasy podlaží pod kurzorem (přichycení konců trasy a výběr pro stoupačku). */
  const routeNodeAt = (local: Point) => {
    let best: { id: Id; d: number } | null = null;
    for (const n of Object.values(project.routeNodes)) {
      if (n.floorId !== floorId) continue;
      const d = distance(n, local);
      if (d <= Math.max(tolMm * 1.5, 150) && (!best || d < best.d)) best = { id: n.id, d };
    }
    return best ? project.routeNodes[best.id]! : null;
  };
  const snapRoute = (local: Point, shift: boolean): { pt: RoutePoint; pos: Point } => {
    const node = routeNodeAt(local);
    if (node) return { pt: { nodeId: node.id }, pos: { x: node.x, y: node.y } };
    const s = snapAt(
      local,
      routeDraft.map((d) => d.pos),
      undefined,
      shift,
    );
    const pos = { x: Math.round(s.point.x), y: Math.round(s.point.y) };
    return { pt: pos, pos };
  };
  const finishRoute = () => {
    if (floorId && floor && routeDraft.length >= 2) {
      dispatch(
        addRoutePath({
          floorId,
          points: routeDraft.map((d) => d.pt),
          laying: settings.routeLaying,
          zMm:
            settings.routeZMm ??
            (settings.routeLaying === 'floorConduit' ? 0 : floor.clearHeightMm),
          ...(settings.routeTargetId && project.routes[settings.routeTargetId]
            ? { routeId: settings.routeTargetId }
            : settings.routePipe
              ? { pipe: settings.routePipe }
              : {}),
        }),
      );
    }
    setRouteDraft([]);
  };
  /** Stoupačka z uzlu do zvoleného (jinak dalšího) podlaží: nahoru k podlaze, dolů pod strop. */
  const riserFrom = (local: Point) => {
    const node = routeNodeAt(local);
    if (!node || !floorId) {
      setCommandError(t('route.pickNode'));
      return;
    }
    const order = project.floorOrder;
    const i = order.indexOf(floorId);
    const target =
      settings.riserFloorId &&
      settings.riserFloorId !== floorId &&
      project.floors[settings.riserFloorId]
        ? settings.riserFloorId
        : (order[i + 1] ?? order[i - 1] ?? null);
    if (!target) {
      setCommandError(t('route.noOtherFloor'));
      return;
    }
    const up = (project.floors[target]!.elevationMm ?? 0) > (floor?.elevationMm ?? 0);
    dispatch(
      addRiser({
        nodeId: node.id,
        toFloorId: target,
        zMm: up ? 0 : project.floors[target]!.clearHeightMm,
      }),
    );
  };

  const finishRoom = () => {
    if (floorId && roomDraft.length >= 3) {
      dispatch(addRoom({ floorId, boundary: { kind: 'manual', polygon: roomDraft } }));
    }
    setRoomDraft([]);
  };

  const [step, setStep] = useState(10);
  const [bendIndex, setBendIndex] = useState<number>();
  const [slotIndex, setSlotIndex] = useState<number>();
  const cable =
    selection?.kind === 'cable'
      ? cables.byKey.get(cableKey(selection.id, selection.cable))
      : undefined;
  const activeCable =
    cable?.status === 'free' &&
    (cable.planPoints ?? cable.points).length > 2 &&
    cable.points.every((p) => p.floorId === floorId) &&
    !proposal &&
    settings.linkLayer !== 'off'
      ? cable
      : null;
  useEffect(() => {
    setBendIndex(undefined);
    setSlotIndex(undefined);
  }, [selection, tool, floorId]);
  useEffect(() => {
    if (!socketPreview.length) setSlotIndex(undefined);
  }, [socketPreview.length]);
  const activeSlot =
    slotIndex === undefined ? undefined : socketPreview[slotIndex]?.payload.placement;
  const [travel, setTravel] = useState(0);
  const exactInput = useRef<HTMLInputElement>(null);
  const heldArrow = useRef<{ exact: boolean; key: string; group: symbol; mm: number } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      setTravel(0);
      heldArrow.current = null;
    };
    const release = (event: KeyboardEvent) => {
      if (event.key !== heldArrow.current?.key) return;
      heldArrow.current = null;
      timer = window.setTimeout(clear, 1400);
    };
    const reset = (event: KeyboardEvent) => {
      if (event.key === 'Alt' || event.key === 'Shift') return;
      if (!event.repeat || event.key !== heldArrow.current?.key) clear();
    };
    window.addEventListener('keydown', reset, true);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', clear);
    window.addEventListener('pointerdown', clear, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', reset, true);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', clear);
      window.removeEventListener('pointerdown', clear, true);
    };
  }, []);
  const canNudge =
    !!floorId &&
    !pick &&
    !editDim &&
    !dragWall &&
    !dragNode &&
    !dragOpening &&
    !movingItem &&
    !groupPreview &&
    !magnet &&
    !selectionBox &&
    (!socketPreview.length || !!activeSlot) &&
    !draft.length &&
    !roomDraft.length &&
    !routeDraft.length &&
    (tool === 'equipment'
      ? equipmentIds.length > 0
      : tool === 'protect'
        ? selection?.kind === 'zone'
        : tool === 'wall'
          ? !wallDrawing && (selection?.kind === 'wall' || selection?.kind === 'wallNode')
          : (tool === 'select' || tool === 'device') && multi.length > 0
            ? true
            : selection &&
              (selection.kind !== 'cable' || !!activeCable) &&
              (tool === 'select' ||
                (tool === 'device' && ['device', 'assembly', 'cable'].includes(selection.kind)) ||
                (tool === 'route' && ['routeNode', 'routeEdge'].includes(selection.kind)) ||
                (tool === 'riser' && selection.kind === 'routeEdge') ||
                (tool === 'service' && selection.kind === 'unit') ||
                selection.kind === tool));
  // klávesy: Enter dokončí, Esc zruší
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { importOpen, mainView } = useProjectStore.getState();
      const direction = arrows[e.key];
      const field = exactInput.current;
      const exact = field && e.target === field ? field : null;
      const planTarget = !ignoresProjectShortcuts(e) && isPlanShortcutTarget(e);
      if (
        field &&
        planTarget &&
        mainView === 'plan' &&
        !importOpen &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        /^[0-9]$/.test(e.key)
      ) {
        e.preventDefault();
        field.focus({ preventScroll: true });
        field.value = e.key;
        return;
      }
      if (
        direction &&
        canNudge &&
        floorId &&
        mainView === 'plan' &&
        !importOpen &&
        !e.ctrlKey &&
        !e.metaKey &&
        (planTarget || (exact && !e.defaultPrevented && !e.isComposing))
      ) {
        e.preventDefault();
        if (e.repeat && (exact || heldArrow.current?.exact)) return;
        if (exact && !exact.reportValidity()) return;
        if (!e.repeat || heldArrow.current?.key !== e.key)
          heldArrow.current = { exact: !!exact, key: e.key, group: Symbol(), mm: 0 };
        const gesture = heldArrow.current;
        const amount = exact ? Number(exact.value) : e.altKey ? 1 : e.shiftKey ? 100 : step;
        const record = () => {
          if (exact) rootRef.current?.focus({ preventScroll: true });
          gesture.mm += amount;
          setTravel(gesture.mm);
        };
        const move = (commands: Command[]) => {
          const before = useProjectStore.getState().project;
          batch(commands, t('nudge.move'), userCtx, gesture.group);
          if (useProjectStore.getState().project !== before) record();
        };
        const local = rotate(direction, (-placement.rotationDeg * Math.PI) / 180);
        if (activeSlot?.kind === 'wall' && slotIndex !== undefined) {
          const wall = project.walls[activeSlot.wallId]!;
          const a = project.wallNodes[wall.startNode]!,
            b = project.wallNodes[wall.endNode]!;
          const dot = local.x * (b.x - a.x) + local.y * (b.y - a.y);
          if (Math.abs(dot) < 1e-6) setCommandError(t('nudge.along'));
          else if (
            !Number.isFinite(
              useProjectStore
                .getState()
                .dragSocket?.(
                  slotIndex,
                  activeSlot.offsetMm + amount * Math.sign(dot),
                  distance(a, b),
                  true,
                ),
            )
          )
            setCommandError(t('row.invalidGap'));
          else {
            useProjectStore.setState({ commandError: null });
            record();
          }
          return;
        }
        if (activeCable) {
          if (
            Object.values(project.cables).some(
              (c) => c.deviceId === activeCable.deviceId && c.kind === activeCable.kind && c.locked,
            )
          ) {
            setCommandError(t('nudge.locked'));
            return;
          }
          const bends = (activeCable.planPoints ?? activeCable.points)
            .slice(1, -1)
            .map((pt, i) =>
              bendIndex === undefined || bendIndex === i + 1
                ? { x: pt.x + local.x * amount, y: pt.y + local.y * amount }
                : { x: pt.x, y: pt.y },
            );
          move([setCableBends({ deviceId: activeCable.deviceId, kind: activeCable.kind, bends })]);
          return;
        }
        const actions = nudge(
          project,
          floorId,
          selection,
          tool === 'select' || tool === 'device' ? multi : [],
          tool === 'equipment' ? equipmentIds : [],
          direction,
          amount,
          categoryOf,
        );
        if (typeof actions === 'string') setCommandError(t(actions));
        else if (actions.length) move(actions);
        return;
      }
      if (
        mainView === 'plan' &&
        !importOpen &&
        tool === 'select' &&
        !pick &&
        !e.altKey &&
        (e.ctrlKey || e.metaKey) &&
        !ignoresProjectShortcuts(e) &&
        isPlanShortcutTarget(e)
      ) {
        const key = e.key.toLowerCase();
        if ((key === 'v' && clip.current) || ((key === 'c' || key === 'd') && multi.length > 1)) {
          e.preventDefault();
          if (!e.repeat) duplicateGroup(key);
          return;
        }
      }
      if (
        mainView !== 'plan' ||
        importOpen ||
        ignoresProjectShortcuts(e) ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (isPlanShortcutTarget(e)) {
        if (e.key === '+') return zoomBy(ZOOM_STEP);
        if (e.key === '-') return zoomBy(1 / ZOOM_STEP);
        if (e.key.toLowerCase() === 'f') return useProjectStore.getState().requestFit();
      }
      if (e.key === 'Enter' && isPlanShortcutTarget(e)) {
        if (tool === 'wall') finishWalls(false);
        if (tool === 'room') finishRoom();
        if (tool === 'route') finishRoute();
        if (calm && !e.repeat) openPlanDetail();
      }
      if (
        (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) &&
        calm &&
        isPlanShortcutTarget(e) &&
        (selection || multi.length || (tool === 'equipment' && equipmentIds.length))
      ) {
        e.preventDefault();
        keyMenu();
      }
      if (e.key === 'Escape') {
        if (groupPreview) {
          cancelledGroup.current = true;
          setGroupPreview(null);
          stageRef.current?.findOne((node: Konva.Node) => node.isDragging())?.stopDrag();
          return;
        }
        // Esc bez rozkreslené věci: kreslení stěn → úpravy stěn, jinak nástroj vypne
        if (idle && !pick && !connectFor && tool === 'wall' && wallDrawing) setWallDrawing(false);
        else if (
          idle &&
          !pick &&
          !connectFor &&
          placementTool &&
          (placementTool !== 'equipment' || placingEquipment)
        ) {
          useProjectStore.setState({ placementTool: null, placingEquipment: false });
          showGhost(null);
        } else if (idle && !pick && !connectFor && tool !== 'select') setTool('select');
        setDraft([]);
        setRoomDraft([]);
        setRouteDraft([]);
        if (pick) setPick(null);
        else if (connectFor) useProjectStore.getState().setConnectFor(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** Kurzor: ruka nad věcí, kterou jde vybrat nebo táhnout; křížek při kreslení stěn. */
  const updateCursor = (target: Konva.Node | undefined) => {
    const stage = stageRef.current;
    if (!stage) return;
    const editable =
      !!target &&
      target !== stage &&
      target.listening() &&
      (target.draggable() || (target.eventListeners['click']?.length ?? 0) > 0);
    const c = tool === 'wall' && wallDrawing ? 'crosshair' : editable ? 'pointer' : '';
    if (stage.container().style.cursor !== c) stage.container().style.cursor = c;
  };

  const onMove = (e?: Konva.KonvaEventObject<MouseEvent>) => {
    updateCursor(e?.target);
    const ptr = pointer();
    if (!ptr) return;
    if (boxStart.current) {
      setSelectionBox(boxAt(ptr.local));
      return;
    }
    if (panning.current) {
      const px = stageRef.current!.getPointerPosition()!;
      const { start, view: v0 } = panning.current;
      moveView({ ...v0, x: v0.x + px.x - start.x, y: v0.y + px.y - start.y });
      return;
    }
    if (tool === 'route' || tool === 'riser') {
      const r = snapRoute(ptr.local, e?.evt.shiftKey ?? false);
      setSnap(null);
      setCursor(r.pos);
      return;
    }
    const chain = tool === 'wall' ? draft.map((d) => d.pos) : tool === 'room' ? roomDraft : [];
    const s = snapAt(ptr.local, chain, undefined, e?.evt.shiftKey ?? false);
    setSnap(s);
    setCursor(tool === 'equipment' ? equipmentCenter(s.point, e?.evt.shiftKey ?? false) : s.point);
    if (tool === 'device' && (repeatDevice || placementTool === 'device') && floorId) {
      showGhost(ghostAt(ptr.local, settings.deviceCode, repeatDevice || (e?.evt.altKey ?? false)));
    } else if (ghost) setGhost(null);
  };

  /** Posun výkresu pravým tlačítkem; počítá se i tah, který skončí na stejném místě. */
  const rightDrag = useRef<(Point & { moved: boolean; held: boolean; menu: boolean }) | null>(null);
  /** Zda stisk pravého tlačítka už něco udělal. */
  const rightDown = useRef<{ used: boolean } | null>(null);
  const onDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    skipBoxClick.current = false;
    if (e.evt.button === 2)
      rightDown.current = {
        used: draft.length > 0 || routeDraft.length > 0 || (tool === 'wall' && wallDrawing),
      };
    if (
      ((tool === 'select' && !pick) || (tool === 'equipment' && !placingEquipment)) &&
      e.evt.button === 0 &&
      e.target === stageRef.current
    ) {
      boxStart.current = pointer()?.local ?? null;
      return;
    }
    // pravé tlačítko během kreslení stěn ukončí lomenou čáru (zadané úseky zůstanou)
    if (e.evt.button === 2 && tool === 'wall' && draft.length > 0) {
      e.evt.preventDefault();
      finishWalls(false);
      return;
    }
    // pravé tlačítko bez rozkreslené stěny kreslení vypne (zpět na úpravy stěn)
    if (e.evt.button === 2 && tool === 'wall' && wallDrawing) {
      e.evt.preventDefault();
      setWallDrawing(false);
      return;
    }
    // totéž u trasy (M4): pravé tlačítko ji dokončí
    if (e.evt.button === 2 && tool === 'route' && routeDraft.length > 0) {
      e.evt.preventDefault();
      finishRoute();
      return;
    }
    // posun pohledu: prostřední / pravé tlačítko, nebo mezerník + levé
    if (e.evt.button === 1 || e.evt.button === 2) {
      e.evt.preventDefault();
      panning.current = { start: stageRef.current!.getPointerPosition()!, view };
    }
  };

  const onUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
    panning.current = null;
    if (!boxStart.current) return;
    const end = pointer()?.local;
    const box = end && boxAt(end);
    cancelBox();
    if (box && tool === 'select') {
      skipBoxClick.current = true;
      const inside = deviceViews.filter((v) => {
        const { x, y } = symbolCenter(v);
        return (
          !mutedIds.has(v.device.id) &&
          x >= box.x &&
          x <= box.x + box.width &&
          y >= box.y &&
          y <= box.y + box.height
        );
      });
      // přesun skupiny zamčené a vázané prvky neunese, do výběru jdou přidat dodatečně
      const free = (v: (typeof inside)[number]) =>
        !v.device.locked && !v.frame && v.device.placement.kind !== 'opening';
      const ids = inside.filter(free).map((v) => v.device.id);
      const old = multi.length ? multi : selection?.kind === 'device' ? [selection.id] : [];
      const next = e.evt.shiftKey ? [...new Set([...old, ...ids])] : ids;
      if (next.length <= 1) select(next.length ? { kind: 'device', id: next[0]! } : null);
      else useProjectStore.setState({ multi: next, selection: null, connectFor: null });
      useBulkStore.setState({ skipped: inside.filter((v) => !free(v)).map((v) => v.device.id) });
      return;
    }
    if (!box || tool !== 'equipment') return;
    skipBoxClick.current = true;
    const ids = Object.values(project.equipment)
      .filter(
        (item) =>
          item.floorId === floorId &&
          item.x >= box.x &&
          item.y >= box.y &&
          item.x + item.widthMm <= box.x + box.width &&
          item.y + item.heightMm <= box.y + box.height,
      )
      .map((item) => item.id);
    useProjectStore.setState({
      equipmentIds: e.evt.ctrlKey || e.evt.metaKey ? [...new Set([...equipmentIds, ...ids])] : ids,
    });
  };

  const onClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (skipBoxClick.current || e.evt.button !== 0 || !floorId) return;
    const ptr = pointer();
    if (!ptr) return;
    // Klik mimo objekt zruší výběr. Vkládání vyžaduje aktivní položku.
    if (selection && tool !== 'select' && tool !== 'calibrate' && tool !== 'align') select(null);
    switch (tool) {
      case 'wall': {
        // úpravy stěn: klik vedle jen zruší výběr, nové stěny až po volbě typu stěny
        if (!wallDrawing) return;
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
        if (placementTool !== 'opening') return;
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
      case 'equipment': {
        if (!placingEquipment && !(placementTool === 'equipment' && e.evt.ctrlKey)) {
          useProjectStore.setState({ equipmentIds: [] });
          return;
        }
        const pt = snapAt(ptr.local, [], undefined, e.evt.shiftKey).point;
        dispatch(
          saveEquipment({
            floorId,
            ...stamp(equipmentCenter(pt, e.evt.shiftKey)),
          }),
        );
        if (!useProjectStore.getState().commandError)
          useProjectStore.setState({ placingEquipment: false, equipmentIds: [] });
        return;
      }
      case 'protect': {
        const pt = snapAt(ptr.local, [], undefined, e.evt.shiftKey).point;
        const a = roomDraft[0];
        if (!a) {
          setRoomDraft([pt]);
          return;
        }
        if (zoneShape === 'polygon' && (roomDraft.length < 3 || distance(pt, a) > tolMm)) {
          if (distance(pt, roomDraft.at(-1)!) >= 1) setRoomDraft([...roomDraft, pt]);
          return;
        }
        const r = distance(a, pt);
        const box = bbox(zoneShape === 'polygon' ? roomDraft : [a, pt]);
        const x = zoneShape === 'circle' ? a.x - r : box.minX,
          y = zoneShape === 'circle' ? a.y - r : box.minY;
        const widthMm = zoneShape === 'circle' ? 2 * r : box.maxX - x,
          heightMm = zoneShape === 'circle' ? 2 * r : box.maxY - y;
        if (widthMm < 1 || heightMm < 1) {
          setCommandError(t('protect.invalid'));
          return;
        }
        const names = new Set(Object.values(project.protectionZones).map((z) => z.name));
        let n = 1;
        while (names.has(t('protect.default', { n }))) n++;
        dispatch(
          saveProtection({
            floorId,
            name: t('protect.default', { n }),
            x,
            y,
            shape: zoneShape,
            ...(zoneShape === 'polygon'
              ? {
                  vertices: roomDraft.map((v) => ({
                    x: (v.x - x) / widthMm,
                    y: (v.y - y) / heightMm,
                  })),
                }
              : {}),
            widthMm,
            heightMm,
          }),
        );
        setRoomDraft([]);
        return;
      }
      case 'room': {
        if (placementTool !== 'room') return;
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
        // při výběru cíle pro „Připojit k“ klik vedle nic nevkládá
        if (pick) return;
        if (repeatDevice) {
          const before = useProjectStore.getState().project;
          placeAt(ptr.local, settings.deviceCode, true);
          if (useProjectStore.getState().project !== before) {
            setTool('select');
            showGhost(null);
          }
          return;
        }
        if (placementTool === 'device') placeAt(ptr.local, settings.deviceCode, e.evt.altKey);
        return;
      case 'route': {
        if (e.evt.detail >= 2) {
          finishRoute();
          return;
        }
        const r = snapRoute(ptr.local, e.evt.shiftKey);
        const last = routeDraft.at(-1);
        if (last && distance(last.pos, r.pos) < 1) return;
        setRouteDraft([...routeDraft, r]);
        return;
      }
      case 'service': {
        // klik mimo vybrané zařízení jen zruší výběr
        if (selection?.kind === 'unit') return;
        const s = snapAt(ptr.local, [], undefined, e.evt.shiftKey).point;
        dispatch(
          saveUnit({
            floorId,
            x: Math.round(s.x),
            y: Math.round(s.y),
            kind: settings.unitKind,
            name: '',
          }),
        );
        return;
      }
      case 'riser':
        riserFrom(ptr.local);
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

  /** Zoom tlačítkem nebo klávesou kolem středu plátna. */
  function zoomBy(factor: number) {
    setView((v) => zoomAt(v, { x: props.width / 2, y: props.height / 2 }, factor));
  }

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const px = stageRef.current!.getPointerPosition()!;
    if (e.evt.ctrlKey || !e.evt.shiftKey) {
      moveView(zoomAt(view, px, e.evt.deltaY < 0 ? 1.15 : 1 / 1.15));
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
  // bez nástroje jde vybrat cokoli; kreslicí nástroj vybírá jen existující věci svého typu, a to jen
  // když se zrovna nekreslí.
  const idle = draft.length === 0 && roomDraft.length === 0 && routeDraft.length === 0;
  const wallEdit = !pick && (selectable || (tool === 'wall' && !wallDrawing));
  const picks = (k: PickKind) =>
    k === 'wall'
      ? wallEdit
      : selectable || (tool !== 'wall' && idle && (TOOL_PICKS[tool] ?? []).includes(k));
  /** Klik na existující věc: vybere ji a nepustí klik dál ke kreslení (Ctrl+klik kreslí). */
  const pickClick = (e: Konva.KonvaEventObject<MouseEvent>, s: NonNullable<Selection>) => {
    if (
      !selectable &&
      e.evt.ctrlKey &&
      (placementTool === tool || tool === 'route' || tool === 'riser')
    )
      return false;
    if (placementTool) useProjectStore.setState({ placementTool: null });
    e.cancelBubble = true;
    select(s);
    return true;
  };
  const px = usePx(mmPerPx(drawn)); // velikost v mm pro n pixelů
  // vrstvy s nejmenší velikostí v mm: od určitého přiblížení se nemění a nepřekreslují
  const routePx = usePx(mmPerPx(drawn, 5));
  const linkPx = usePx(mmPerPx(drawn, 2.3));
  const devicePx = usePx(mmPerPx(drawn, 2.3));
  /** Popisky obvodů kreslí vrstva silnoproudu. */
  const circuitsShown =
    settings.showDeviceLabels && (settings.linkLayer === 'power' || settings.linkLayer === 'all');
  // značky a popisky prvků, kterým se vyhnou názvy místností a hodnoty kót
  const takenBoxes = useMemo(
    () =>
      deviceBoxes(deviceViews, planLabels, devicePx, {
        circuits: circuitsShown,
        heights: settings.showHeights,
      }),
    [deviceViews, planLabels, devicePx, circuitsShown, settings.showHeights],
  );
  const roomLabels = useMemo(
    () =>
      new Map(
        plan.rooms.rooms.flatMap((r) => {
          const inner = r.polygon && interiorPoint(r.polygon);
          if (!r.polygon || !inner) return [];
          const text = roomLabel(project.rooms[r.id]!, r.areaM2, t);
          return [[r.id, { text, at: roomLabelAt(inner, r.polygon, text, px(12), takenBoxes) }]];
        }),
      ),
    [plan, project, t, px, takenBoxes],
  );

  /** Stisk i puštění tlačítka musí zasáhnout to, co je na obrazovce, i když gesto ještě dojíždí. */
  const settleBeforeHit = () => {
    if (drawn !== view) flushSync(settle);
  };

  // stálá obsluha pro vrstvy, které se bez změny vstupů nepřekreslují
  const pickRoute = useStable(pickClick);
  const stableSnapPointer = useStable(snapPointer);
  const dragRouteNode = useStable(() => {
    const ptr = pointer();
    return ptr && snapAt(ptr.local).point;
  });
  const endRouteNodeDrag = useStable((id: Id, pos: Point) =>
    dispatch(moveRouteNode({ id, x: Math.round(pos.x), y: Math.round(pos.y) })),
  );
  const moveUnit = useStable((id: Id, pos: Point) => {
    const u = project.units[id]!;
    dispatch(saveUnit({ id, floorId: u.floorId, ...pos, kind: u.kind, name: u.name }));
  });
  const selectCable = useStable((id: Id, kind: RoutedCable['kind']) => {
    // druhý klik na vybraný vodič vybere trasu pod ním (vodič leží na trase)
    if (selection?.kind === 'cable' && selection.id === id && selection.cable === kind) {
      const edge = routeEdgeAtPointer();
      if (edge) return select({ kind: 'routeEdge', id: edge });
    }
    select({ kind: 'cable', id, cable: kind });
  });
  const bendCable = useStable((c: RoutedCable, bends: Point[]) => {
    setBendIndex(undefined);
    dispatch(setCableBends({ deviceId: c.deviceId, kind: c.kind, bends }));
  });
  const selectedCable = useMemo(
    () => (selection?.kind === 'cable' ? { deviceId: selection.id, kind: selection.cable } : null),
    [selection],
  );
  const openDeviceMenu = useStable((ev: Konva.KonvaEventObject<MouseEvent>, v: DeviceView) => {
    if (!picks('device') || pick || repeatDevice) return;
    ev.cancelBubble = true;
    ev.evt.preventDefault();
    if (!multi.includes(v.device.id)) select({ kind: 'device', id: v.device.id });
    useProjectStore.getState().setConnectFor(null);
    openPlanMenu({ x: ev.evt.clientX, y: ev.evt.clientY });
  });
  const clickDevice = useStable((e: Konva.KonvaEventObject<MouseEvent>, v: DeviceView) => {
    if (!picks('device') || e.evt.button !== 0) return;
    if (repeatDevice) {
      e.cancelBubble = true;
      return;
    }
    if (pick) {
      // výběr cíle pro „Připojit k“ / ovládání – i se zapnutým nástrojem Prvek
      e.cancelBubble = true;
      pickTarget(v.device.id);
      return;
    }
    if (!selectable) {
      pickClick(e, { kind: 'device', id: v.device.id });
      return;
    }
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
  });
  /** Prvek na místě z modelu; značka tažené skupiny dostává už posunutý náhled. */
  const placedView = (v: DeviceView) => deviceViews.find((x) => x.device.id === v.device.id) ?? v;
  const snapDraggedDevice = useStable((shown: DeviceView, raw: Point, shift: boolean) => {
    const v = placedView(shown);
    const group = multi.length > 1 && multi.includes(v.device.id);
    if (!group) {
      const point = alignDrag(v.device.id, v.item, raw, shift);
      if (v.device.placement.kind === 'free') setDragFree({ id: v.device.id, point });
      return point;
    }
    cancelledGroup.current = false;
    if (commandError) useProjectStore.setState({ commandError: null });
    const result = transferAt(v, raw);
    setGroupPreview(result);
    return { x: v.pose.x + result.shift.x, y: v.pose.y + result.shift.y };
  });
  const endDeviceDrag = useStable(
    (shown: DeviceView, local: Point, noJoin: boolean, shift: boolean) =>
      moveDeviceTo(placedView(shown), local, noJoin, shift),
  );

  // okno „Připojit k“ v rohu plátna, aby nezakrývalo prvky, na které se v něm klepe
  const showPopover =
    (tool === 'select' || tool === 'device') &&
    !!connectFor &&
    deviceViews.some((x) => x.device.id === connectFor);

  const selectedViews =
    (tool === 'select' || tool === 'device') && !pick && !repeatDevice
      ? deviceViews.filter((v) =>
          multi.length
            ? multi.includes(v.device.id)
            : selection?.kind === 'device' && selection.id === v.device.id,
        )
      : [];
  useLayoutEffect(() => {
    const wall = selection?.kind === 'wall' ? project.walls[selection.id] : undefined;
    const [a, b] = wall ? [project.wallNodes[wall.startNode], project.wallNodes[wall.endNode]] : [];
    const at =
      selectedViews[0]?.pose ?? (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);
    anchor.current = at && localToWorld(at, placement);
  });
  const single = selectedViews.length === 1 ? selectedViews[0] : undefined;
  const dimensionSource =
    selection?.kind === 'assembly' ? project.assemblies[selection.id] : single?.device;
  const measuredDevices = dragFree
    ? deviceViews.filter((v) => v.device.id === dragFree.id)
    : selectedViews;
  /** Volně umístěné prvky, u kterých se kreslí kóty od stěn. */
  const measuredFree =
    selectable &&
    !pick &&
    !socketPreview.length &&
    measuredDevices.every((v) => v.device.placement.kind === 'free')
      ? measuredDevices.map((v) => ({
          x: dragFree?.point.x ?? v.pose.x + (groupPreview?.shift.x ?? 0),
          y: dragFree?.point.y ?? v.pose.y + (groupPreview?.shift.y ?? 0),
          widthMm: 0,
          heightMm: 0,
          floorId: v.device.floorId,
          locked: v.device.locked,
        }))
      : [];
  /** Plochy kót na obrazovce, aby je nezakryla plovoucí lišta. */
  const dimensionBoxes = (items: Parameters<typeof clearanceAreas>[0]) =>
    clearanceAreas(items, project, px).map((corners) => {
      const pts = corners.map((c) => localToWorld(c, placement));
      const xs = pts.map((p) => view.x + p.x * view.scale);
      const ys = pts.map((p) => view.y + p.y * view.scale);
      return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
    });
  const measuredEquipment =
    movingGroup ??
    (movingItem
      ? [movingItem]
      : equipmentDraft
        ? [equipmentDraft]
        : equipmentIds.map((id) => project.equipment[id]!).filter(Boolean));
  const editGap =
    (apply: (delta: Point) => void) =>
    (at: Point, length: number, move: (v: number) => Point | null) =>
      openDimensionEdit(
        at,
        length,
        (v) => {
          const delta = move(v);
          if (!delta) {
            setCommandError(t('equipment.invalidDistance'));
            return;
          }
          if (v !== length) apply(delta);
        },
        undefined,
        true,
      );
  function deviceCommand(key: string) {
    const store = useProjectStore.getState();
    if (key === 'duplicate') {
      duplicateGroup('d');
      return;
    }
    if (key === 'delete') {
      removeObjects(selectedTargets());
      return;
    }
    if (key === 'zoom') {
      store.setConnectFor(null);
      store.requestFocus(selectedViews.map((v) => v.pose));
      return;
    }
    if (!single) return;
    if (key === 'connect') {
      store.setConnectFor(connectFor === single.device.id ? null : single.device.id);
      return;
    }
    if (key === 'repeat') {
      select(null);
      setTool('device');
      updateSettings({ deviceCode: single.device.catalogCode });
      useProjectStore.setState({ repeatDevice: true, commandError: null });
    }
  }
  useEffect(() => {
    planActions.duplicate = () => deviceCommand('duplicate');
    planActions.repeat = () => deviceCommand('repeat');
  });
  /** Nic se nekreslí ani nevkládá, takže Enter, dvojklik a nabídka patří vybranému objektu. */
  const calm = idle && !pick && !placementTool && !(tool === 'wall' && wallDrawing);
  /** Pravé tlačítko nad stěnou, místností, trasou…: nejdřív ji vybere jako klik. */
  const contextMenu = (e: ReactMouseEvent) => {
    // při kreslení pravým tlačítkem čára končí
    if (!calm || rightDown.current?.used || !(e.target instanceof HTMLCanvasElement)) return;
    const at = stageRef.current?.getPointerPosition();
    const shape = at && (selectable || tool === 'wall') && stageRef.current!.getIntersection(at);
    if (!shape) return;
    const { clientX, clientY } = e;
    shape.fire('click', { evt: new MouseEvent('click', { clientX, clientY }) }, true);
    if (useProjectStore.getState().selection) openPlanMenu({ x: clientX, y: clientY });
  };
  /** Nabídka z klávesnice se otevře u vybraného objektu. */
  const keyMenu = () => {
    const box = rootRef.current!.getBoundingClientRect();
    const kind = multi.length ? 'device' : selection?.kind;
    const id = multi[0] ?? selection?.id;
    const point =
      kind && id && kind !== 'cable' && isSearchKind(kind)
        ? objectPoints(project, kind, id)[0]
        : undefined;
    const world = point && localToWorld(point, placement);
    const inside = (v: number, max: number) => Math.min(max - 20, Math.max(20, v));
    openPlanMenu({
      x: box.left + inside(world ? view.x + world.x * view.scale : box.width / 2, box.width),
      y: box.top + inside(world ? view.y + world.y * view.scale : box.height / 2, box.height),
    });
  };
  const status = `${t('plan.stats', {
    walls: plan.walls.length,
    openings: plan.openings.length,
    rooms: plan.rooms.rooms.length,
    devices: floorId
      ? Object.values(project.devices).filter((d) => d.floorId === floorId).length
      : 0,
    routes: Object.values(project.routeEdges).filter(
      (e) =>
        project.routeNodes[e.a]?.floorId === floorId ||
        project.routeNodes[e.b]?.floorId === floorId,
    ).length,
  })}`;

  return (
    <div
      ref={rootRef}
      className="editor"
      data-testid="editor"
      data-plan-shortcuts
      tabIndex={0}
      role="region"
      aria-label={t('ribbon.draw')}
      onPointerDownCapture={(e) => {
        rightDrag.current =
          e.button === 2
            ? { x: e.clientX, y: e.clientY, moved: false, held: true, menu: false }
            : null;
        settleBeforeHit();
        if (e.target instanceof HTMLCanvasElement) e.currentTarget.focus({ preventScroll: true });
      }}
      onPointerMoveCapture={(e) => {
        const from = rightDrag.current;
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) from.moved = true;
      }}
      onPointerUpCapture={(e) => {
        settleBeforeHit();
        const drag = rightDrag.current;
        if (!drag || e.button !== 2) return;
        drag.held = false;
        if (!drag.menu) return;
        const { target, clientX, clientY } = e;
        // až po uvolnění, aby posun výkresu skončil dřív, než se nabídka otevře
        setTimeout(() =>
          target.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX,
              clientY,
            }),
          ),
        );
      }}
      onContextMenuCapture={(e) => {
        // macOS a Linux hlásí nabídku už při stisku, tam ještě není jasné, zda nejde o posun
        if (rightDrag.current?.held) {
          rightDrag.current.menu = true;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // po posunu výkresu nabídku neotevře ani prvek, na kterém tah skončil
        if (rightDrag.current?.moved) {
          e.preventDefault();
          e.stopPropagation();
          rightDown.current = null;
        }
        rightDrag.current = null;
      }}
      data-scale={view.scale}
      data-ox={view.x}
      data-oy={view.y}
      data-spacing-mm={spacingGuides?.[0] && Math.round(distance(...spacingGuides[0]))}
      data-device-snap={magnet?.kind}
      data-ghost={ghost?.length ?? 0}
      data-ghost-invalid={ghostInvalid}
      data-wall-drawing={tool === 'wall' && wallDrawing}
      style={tool === 'wall' && wallDrawing ? { cursor: 'crosshair' } : undefined}
      onContextMenu={(e) => {
        // prvek a vybavení otevřely svou nabídku samy
        if (!e.isDefaultPrevented()) contextMenu(e);
        rightDown.current = null;
        e.preventDefault();
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DEVICE_DRAG_TYPE)) return;
        e.preventDefault();
        // během tažení prohlížeč data nevydá; kód drží katalog od začátku tažení
        stageRef.current?.setPointersPositions(e.nativeEvent);
        const ptr = pointer();
        showGhost(ptr ? ghostAt(ptr.local, catalogDrag.code, e.altKey) : null);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGhost(null);
      }}
      onDrop={(e) => {
        const code = e.dataTransfer.getData(DEVICE_DRAG_TYPE);
        setGhost(null);
        if (!code) return;
        e.preventDefault();
        stageRef.current?.setPointersPositions(e.nativeEvent);
        const ptr = pointer();
        if (ptr) placeAt(ptr.local, code, e.altKey);
      }}
    >
      <Stage
        ref={stageRef}
        width={props.width}
        height={props.height}
        x={drawn.x}
        y={drawn.y}
        scaleX={drawn.scale}
        scaleY={drawn.scale}
        onMouseMove={onMove}
        onMouseDown={onDown}
        onMouseUp={onUp}
        onMouseLeave={cancelBox}
        onClick={onClick}
        onDblClick={(e) => {
          // úchyt a kóta mají na klik vlastní úpravu
          if (e.target === stageRef.current || e.target.hasName('handle')) return;
          if (calm && e.evt.button === 0) openPlanDetail();
        }}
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
              const label = roomLabels.get(r.id);
              return (
                <Group key={r.id}>
                  <Line
                    points={r.polygon.flatMap((p) => [p.x, p.y])}
                    closed
                    fill={sel ? 'rgba(23,92,211,0.18)' : 'rgba(23,92,211,0.07)'}
                    stroke={sel ? '#175cd3' : pending ? PENDING_COLOR : 'rgba(0,0,0,0)'}
                    strokeWidth={px(1.5)}
                    dash={pending && !sel ? [px(6), px(4)] : []}
                    listening={picks('room')}
                    onClick={(e) => pickClick(e, { kind: 'room', id: r.id })}
                  />
                  {label && (
                    <Text
                      x={label.at.x}
                      y={label.at.y}
                      name="room-label"
                      text={label.text}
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

            {floorId && (
              <StairLayer
                project={project}
                floorId={floorId}
                px={px}
                active={selectable && !pick}
                snapMm={settings.snapping ? Math.min(150, tolMm) : 0}
              />
            )}
            {Object.values(project.equipment)
              .filter((e) => e.floorId === floorId)
              .map((e) => (
                <Group
                  key={e.id}
                  x={movingGroup?.find((o) => o.id === e.id)?.x ?? e.x}
                  y={movingGroup?.find((o) => o.id === e.id)?.y ?? e.y}
                  listening={tool === 'equipment' || (selectable && !pick)}
                  draggable={tool === 'equipment' && !e.locked}
                  onMouseDown={(ev) => {
                    if (ev.evt.button === 2) ev.cancelBubble = true;
                  }}
                  onContextMenu={(ev) => {
                    ev.evt.preventDefault();
                    ev.cancelBubble = true;
                    if (selectable) setTool('equipment');
                    useProjectStore.setState({
                      placingEquipment: false,
                      equipmentIds: equipmentIds.includes(e.id)
                        ? equipmentIds
                        : withGroups(project, [e.id]),
                    });
                    openPlanMenu({ x: ev.evt.clientX, y: ev.evt.clientY });
                  }}
                  onClick={(ev) => {
                    ev.cancelBubble = true;
                    if (ev.evt.button !== 0) return;
                    if (selectable) setTool('equipment');
                    const toggle = ev.evt.ctrlKey || ev.evt.metaKey;
                    useProjectStore.setState({
                      placingEquipment: false,
                      equipmentIds: toggle
                        ? equipmentIds.includes(e.id)
                          ? equipmentIds.filter((id) => id !== e.id)
                          : [...equipmentIds, e.id]
                        : withGroups(project, [e.id]),
                    });
                  }}
                  onDragStart={() =>
                    useProjectStore.setState({
                      placingEquipment: false,
                      equipmentIds: equipmentIds.includes(e.id)
                        ? equipmentIds
                        : withGroups(project, [e.id]),
                      commandError: null,
                    })
                  }
                  onDragMove={(ev) => {
                    const pos = alignBox(
                      { ...e, x: Math.round(ev.target.x()), y: Math.round(ev.target.y()) },
                      ev.evt.shiftKey,
                    );
                    const aligned =
                      !group && settings.snapping && !ev.evt.shiftKey
                        ? alignEquipment(
                            project,
                            { ...e, x: pos.x, y: pos.y },
                            Math.min(100, tolMm * 0.7),
                            pos,
                          )
                        : { x: pos.x, y: pos.y, guides: [] };
                    const { x, y } = aligned;
                    ev.target.position({ x, y });
                    setEquipmentGaps(aligned.gaps);
                    setGuides(aligned.guides);
                    setMovingItem({ ...e, x, y });
                  }}
                  onDragEnd={(ev) => {
                    setMovingItem(null);
                    setEquipmentGaps(undefined);
                    setGuides([]);
                    ev.cancelBubble = true;
                    const next = { ...e, ...ev.target.position() };
                    const items =
                      group && equipmentIds.includes(e.id)
                        ? translatedEquipment(project, equipmentIds, next)
                        : [next];
                    if (groupCollisions(project, items).blocked) {
                      ev.target.position({ x: e.x, y: e.y });
                      setCommandError(t('equipment.collisionRejected'));
                      return;
                    }
                    dispatch(
                      moveEquipment({
                        ids: items.map((item) => item.id),
                        dx: next.x - e.x,
                        dy: next.y - e.y,
                      }),
                    );
                    if (useProjectStore.getState().commandError)
                      ev.target.position({ x: e.x, y: e.y });
                  }}
                >
                  <Rect width={e.widthMm} height={e.heightMm} fill="transparent" />
                  <Furniture
                    kind={e.kind}
                    w={e.widthMm}
                    h={e.heightMm}
                    turns={e.turns ?? 0}
                    mirrored={!!e.mirrored}
                  />
                  {e.modelId && (
                    <Line
                      listening={false}
                      closed
                      points={equipmentOutline(project, e).flatMap((q) => [q.x - e.x, q.y - e.y])}
                      stroke="#087fc2"
                      strokeWidth={px(1)}
                      dash={[px(5), px(3)]}
                    />
                  )}
                  {found.some((i) => i.equipmentId === e.id || i.otherId === e.id) && (
                    <Rect
                      listening={false}
                      width={e.widthMm}
                      height={e.heightMm}
                      stroke="#d1342f"
                      strokeWidth={px(2.5)}
                      fill="#d1342f1f"
                    />
                  )}
                  {equipmentIds.includes(e.id) && tool === 'equipment' && (
                    <Rect
                      listening={false}
                      width={e.widthMm}
                      height={e.heightMm}
                      stroke="#087fc2"
                      strokeWidth={px(2)}
                      fill="#008cff12"
                    />
                  )}
                  {!group && selectedEquipment === e.id && tool === 'equipment' && !e.locked && (
                    <EquipmentHandles
                      item={e}
                      px={px}
                      preview={setEquipmentDraft}
                      save={(next) => dispatch(saveEquipment(next))}
                    />
                  )}
                </Group>
              ))}
            {found
              .filter((i) => i.kind === 'door')
              .flatMap((i) =>
                doorSwings(project, project.openings[i.otherId]!).map((s, k) => (
                  <Line
                    key={i.equipmentId + i.otherId + k}
                    listening={false}
                    closed
                    points={s.polygon.flatMap((q) => [q.x, q.y])}
                    stroke="#d1342f"
                    strokeWidth={px(1.5)}
                    fill="#d1342f26"
                  />
                )),
              )}
            {equipmentDraft && selectedEquipment === equipmentDraft.id && tool === 'equipment' && (
              <Group listening={false} x={equipmentDraft.x} y={equipmentDraft.y}>
                <Furniture
                  kind={equipmentDraft.kind}
                  w={equipmentDraft.widthMm}
                  h={equipmentDraft.heightMm}
                  turns={equipmentDraft.turns ?? 0}
                />
                <Rect
                  width={equipmentDraft.widthMm}
                  height={equipmentDraft.heightMm}
                  stroke="#0078be"
                  strokeWidth={px(2)}
                />
                <Text
                  y={equipmentDraft.heightMm + px(9)}
                  text={equipmentDraft.widthMm + ' × ' + equipmentDraft.heightMm + ' mm'}
                  fontSize={px(13)}
                  fill="#07588c"
                />
              </Group>
            )}
            {tool === 'equipment' &&
              placingEquipment &&
              cursor &&
              !(selectedEquipment && project.equipment[selectedEquipment]?.floorId === floorId) && (
                <Group listening={false} opacity={0.65} x={stamp(cursor).x} y={stamp(cursor).y}>
                  <Furniture
                    kind={equipmentKind}
                    w={stamp(cursor).widthMm}
                    h={stamp(cursor).heightMm}
                  />
                </Group>
              )}
            {Object.values(project.protectionZones)
              .filter((z) => z.floorId === floorId)
              .map((z) => (
                <Group
                  key={z.id}
                  listening={tool === 'protect' && !roomDraft.length}
                  onClick={(e) => pickClick(e, { kind: 'zone', id: z.id })}
                >
                  <Line
                    closed
                    points={(z.shape === 'polygon'
                      ? vertices(z)
                      : z.shape === 'circle'
                        ? Array.from({ length: 96 }, (_, i) => ({
                            x: z.x + (z.widthMm * (1 + Math.cos((i * Math.PI) / 48))) / 2,
                            y: z.y + (z.heightMm * (1 + Math.sin((i * Math.PI) / 48))) / 2,
                          }))
                        : [
                            z,
                            { x: z.x + z.widthMm, y: z.y },
                            { x: z.x + z.widthMm, y: z.y + z.heightMm },
                            { x: z.x, y: z.y + z.heightMm },
                          ]
                    ).flatMap((pt) => [pt.x, pt.y])}
                    stroke={
                      selection?.kind === 'zone' && selection.id === z.id ? '#175cd3' : '#b91c38'
                    }
                    strokeWidth={px(selection?.kind === 'zone' && selection.id === z.id ? 3 : 1.5)}
                    fill="#f43f5e29"
                    dash={[px(6), px(3)]}
                  />
                  <Text
                    x={z.x + px(3)}
                    y={z.y + px(3)}
                    text={z.name}
                    fontSize={px(12)}
                    fill="#97132c"
                  />
                </Group>
              ))}
            {/* popisky obvodů z výkresu elektroinstalace (M7b); bez přístroje červeně */}
            {Object.values(project.circuitLabels)
              .filter((l) => l.floorId === floorId && l.x !== null && l.y !== null)
              .map((l) => (
                <Text
                  key={l.id}
                  x={l.x!}
                  y={l.y!}
                  text={l.text}
                  fontSize={px(10)}
                  fill={labelTarget(project, l) ? '#0f766e' : '#dc2626'}
                  listening={false}
                />
              ))}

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
                  listening={picks('wall')}
                  onClick={(e) => pickClick(e, { kind: 'wall', id: w.id })}
                  draggable={wallEdit && (!selectable || sel)}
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
                    setDragWall({ ...dragWall, offsetMm: snapWallOffset(w.id, along) });
                  }}
                  onDragEnd={(e) => {
                    e.target.position({ x: 0, y: 0 });
                    if (dragWall && dragWall.offsetMm !== 0) {
                      dispatch(
                        moveWall({
                          id: dragWall.id,
                          offsetMm: dragWall.offsetMm,
                          joinTolMm: joinTol(model.walls[dragWall.id]?.thicknessMm ?? 0),
                        }),
                      );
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
                listening={picks('opening')}
                onSelect={(e) =>
                  e
                    ? pickClick(e, { kind: 'opening', id: o.id })
                    : select({ kind: 'opening', id: o.id })
                }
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

            {/* kabelové trasy, stoupačky a instalační zóny (M4) */}
            {floorId &&
              !routePlan &&
              (settings.showRoutes || circuitRoutes || tool === 'route' || tool === 'riser') && (
                <RouteLayer
                  project={project}
                  floorId={floorId}
                  px={routePx}
                  selection={selection}
                  pickEdges={picks('routeEdge')}
                  pickNodes={selectable}
                  pickRisers={picks('riser')}
                  onPick={pickRoute}
                  occupancy={circuitRoutes ? NO_OCCUPANCY : occupancy}
                  showLabels={!circuitRoutes}
                  showZones={settings.showZones}
                  profile={profile}
                  onNodeDrag={dragRouteNode}
                  onNodeDragEnd={endRouteNodeDrag}
                />
              )}

            {floorId && (settings.showRoutes || tool === 'service') && (
              <UnitLayer
                project={project}
                floorId={floorId}
                px={routePx}
                selection={selection}
                pick={selectable || tool === 'service'}
                onPick={pickRoute}
                onMove={moveUnit}
              />
            )}

            {/* propojení (M3): čáry k rozvaděči, ovládací vazby, stav a štítky obvodů */}
            {floorId && (
              <LinkLayer
                cables={proposal ? undefined : routePlan ? circuitRoutes?.cables : cables.byKey}
                drawnElsewhere={inRouteLayer}
                floorId={floorId}
                colorOf={proposal ? undefined : colorOf}
                selectable={picks('cable') && !proposal && !routePlan}
                ctrlDraws={!selectable}
                bendIndex={bendIndex}
                onPointClick={setBendIndex}
                selectedCable={selectedCable}
                onSelectCable={selectCable}
                onBend={bendCable}
                snap={stableSnapPointer}
                handlePx={selectedCable ? px : null}
                project={proposal?.preview ?? routePlan?.preview ?? project}
                preview={proposalPreview}
                views={allViews}
                hidden={hiddenIds}
                layer={settings.linkLayer}
                selectedId={selection?.kind === 'device' ? selection.id : null}
                labels={planLabels}
                showLabels={settings.showDeviceLabels}
                px={linkPx}
              />
            )}
            {floorId && circuitRoutes && (
              <AutoRouteLayer
                routes={circuitRoutes.routes}
                colors={circuitRoutes.colors}
                hidden={hiddenCircuits}
                floorId={floorId}
                px={px}
                planned={routePlan !== null}
              />
            )}
            {floorId && picks('routeEdge') && !proposal && !routePlan && (
              <RouteBendHandles
                project={project}
                floorId={floorId}
                px={px}
                selection={selection}
                snap={snapPointer}
                onEdgeSplit={(edgeId, at) => dispatch(splitRouteEdge({ edgeId, ...at }))}
              />
            )}

            {/* prvky (M2): značky na líci stěny, u okna, v rámečku nebo volně */}
            <Group listening={picks('device')}>
              {floorId &&
                floorAssemblies.map(({ assembly: a, base, size }) => (
                  <AssemblyFrame
                    key={a.id}
                    assembly={a}
                    base={base}
                    size={size}
                    muted={a.members.length > 0 && a.members.every((m) => mutedIds.has(m))}
                    selected={selection?.kind === 'assembly' && selection.id === a.id}
                    draggable={picks('assembly') && !a.locked}
                    px={devicePx}
                    label={frameLabel(a)}
                    onClick={(e) => {
                      if (!picks('assembly')) return;
                      pickClick(e, { kind: 'assembly', id: a.id });
                    }}
                    onSnap={(raw, shift) =>
                      alignDrag(
                        a.id,
                        byCode.get(project.devices[a.members[0]!]?.catalogCode ?? ''),
                        raw,
                        shift,
                      )
                    }
                    onDragEnd={(local, shift) => moveAssemblyTo(a.id, local, shift)}
                  />
                ))}
              {floorId &&
                deviceViews.map((v) => {
                  const group = multi.length > 1 && multi.includes(v.device.id);
                  const previewPoint =
                    group && groupPreview
                      ? { x: v.pose.x + groupPreview.shift.x, y: v.pose.y + groupPreview.shift.y }
                      : null;
                  const asmId = v.frame?.assembly.id ?? null;
                  const sel =
                    (selection?.kind === 'device' && selection.id === v.device.id) ||
                    (selection?.kind === 'assembly' && selection.id === asmId) ||
                    multi.includes(v.device.id);
                  return (
                    <DeviceShape
                      key={
                        editedView === v
                          ? `${v.device.id}@${v.pose.x},${v.pose.y},${v.heightMm}`
                          : v.device.id
                      }
                      menu={picks('device') && !pick && !repeatDevice}
                      onMenu={openDeviceMenu}
                      view={
                        previewPoint
                          ? { ...v, pose: { ...v.pose, x: previewPoint.x, y: previewPoint.y } }
                          : v
                      }
                      selected={sel || editedView === v}
                      muted={mutedIds.has(v.device.id)}
                      invalid={
                        group &&
                        !!groupPreview?.error &&
                        (!groupPreview.blocked || groupPreview.blocked === v.device.id)
                      }
                      px={devicePx}
                      showLabel={settings.showHeights}
                      hasCircuit={circuitsShown && planLabels.has(v.device.id)}
                      heightText={
                        // vodorovný rámeček má jednu výšku v popisku obrysu
                        v.device.mounting === 'wall' &&
                        v.frame?.assembly.orientation !== 'horizontal'
                          ? t('device.heightLabel', { height: v.heightMm ?? '?' })
                          : null
                      }
                      draggable={picks('device') && !v.device.locked}
                      onClick={clickDevice}
                      onSnap={snapDraggedDevice}
                      onDragEnd={endDeviceDrag}
                    />
                  );
                })}
            </Group>
            {magnet?.guides.map((points, i) => (
              <Line
                key={i}
                points={points.flatMap((p) => [p.x, p.y])}
                stroke="#9333ea"
                strokeWidth={px(2)}
                dash={[px(6), px(4)]}
                listening={false}
              />
            ))}
            {socketPreview.map(({ point, issue, payload }, i) => (
              <Group
                key={i}
                x={point.x}
                y={point.y}
                draggable
                onMouseDown={(e) => {
                  e.cancelBubble = true;
                }}
                onClick={(e) => {
                  e.cancelBubble = true;
                  setSlotIndex(i);
                }}
                onDragMove={(e) => {
                  const pl = payload.placement;
                  if (pl.kind !== 'wall') return;
                  const wall = project.walls[pl.wallId]!;
                  const a = project.wallNodes[wall.startNode]!,
                    b = project.wallNodes[wall.endNode]!;
                  const length = distance(a, b);
                  const raw = projectOnSegment(e.target.position(), a, b).t * length;
                  const next =
                    useProjectStore.getState().dragSocket?.(i, raw, length) ?? pl.offsetMm;
                  const delta = (next - pl.offsetMm) / length;
                  e.target.position({
                    x: point.x + delta * (b.x - a.x),
                    y: point.y + delta * (b.y - a.y),
                  });
                }}
              >
                <Circle
                  radius={px(12)}
                  stroke={slotIndex === i ? '#e8710a' : 'white'}
                  strokeWidth={px(2)}
                  fill={issue ? '#bc2727' : '#087560'}
                />
                <Text
                  x={-px(12)}
                  y={-px(6)}
                  width={px(24)}
                  align="center"
                  fontSize={px(12)}
                  fontStyle="bold"
                  fill="white"
                  text={String(i + 1)}
                />
              </Group>
            ))}
            {settings.linkLayer !== 'off' && settings.linkLayer !== 'knx' && (
              <SwitchTerminals
                project={project}
                views={deviceViews}
                px={px}
                activeId={
                  (tool === 'select' || tool === 'device') && selection?.kind === 'device'
                    ? selection.id
                    : null
                }
                picking={!!pick}
                onPick={(id, terminal) => {
                  if (pick) pickTarget(id);
                  else if (terminal.kind === 'traveller')
                    setPick({ mode: 'traveller', deviceId: id });
                  else setPick({ mode: 'control', deviceId: id, output: terminal.output });
                }}
              />
            )}
            {editedView &&
              deviceViews.map((v) => {
                const current = v === editedView;
                if (
                  !current &&
                  (!editedView.frame || v.frame?.assembly.id !== editedView.frame.assembly.id)
                )
                  return null;
                const real = resolveDevice(project, v.device)?.pose;
                if (!real) return null;
                const color = current ? '#b74409' : '#175cd3';
                return (
                  <Group key={v.device.id} listening={false}>
                    <Line
                      points={[v.pose.x, v.pose.y, real.x, real.y]}
                      stroke={color}
                      strokeWidth={px(1.5)}
                    />
                    <Circle
                      x={real.x}
                      y={real.y}
                      radius={px(current ? 4 : 2.5)}
                      fill={color}
                      stroke="white"
                      strokeWidth={px(1)}
                    />
                    {current && (
                      <Circle
                        x={real.x}
                        y={real.y}
                        radius={px(10)}
                        stroke={color}
                        strokeWidth={px(2)}
                      />
                    )}
                  </Group>
                );
              })}
            {ghost?.map((g) => (
              <DeviceShape
                key={g.device.id}
                view={g}
                selected={false}
                px={px}
                showLabel={false}
                heightText={null}
                draggable={false}
                ghost
                invalid={ghostInvalid}
                onClick={() => undefined}
                onDragEnd={() => undefined}
              />
            ))}
            {ghost?.[0]?.frame &&
              (() => {
                const a = ghost[0].frame.assembly;
                const base = resolvePlacement(project, a.placement);
                return base ? (
                  <AssemblyFrame
                    assembly={a}
                    base={base}
                    size={ghost[0]!.size}
                    selected={false}
                    draggable={false}
                    px={px}
                    label=""
                    ghost
                    onClick={() => undefined}
                    onDragEnd={() => undefined}
                  />
                ) : null;
              })()}

            {/* úchyty na krajích otvorů pro změnu šířky (ve výběru a v nástroji Otvor) */}
            {picks('opening') &&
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

            {/* v nástroji Stěna zachytí uzly klik, aby nevybraly stěnu – kreslení z rohu na ni navazuje */}
            {tool === 'wall' &&
              picks('wall') &&
              plan.nodes.map((n) => (
                <Circle
                  key={`anchor-${n.id}`}
                  x={n.x}
                  y={n.y}
                  radius={px(8)}
                  fill="rgba(0,0,0,0)"
                />
              ))}
            {/* uzly pro posun: ve výběru a v nástroji Stěna (klik v něm dál navazuje kreslení) */}
            {wallEdit &&
              (!selectable || selection?.kind === 'wall' || selection?.kind === 'wallNode') &&
              plan.nodes.map((n) => {
                const pos = dragNode?.id === n.id ? dragNode.pos : n;
                return (
                  <Circle
                    key={n.id}
                    x={pos.x}
                    y={pos.y}
                    radius={px(4)}
                    fill={
                      selection?.kind === 'wallNode' && selection.id === n.id ? '#175cd3' : '#fff'
                    }
                    stroke="#175cd3"
                    strokeWidth={px(1.5)}
                    draggable
                    onDragMove={(e) => {
                      const s = snapNode(
                        n.id,
                        { x: e.target.x(), y: e.target.y() },
                        e.evt.shiftKey,
                      );
                      e.target.position(s.point);
                      setDragNode({ id: n.id, pos: s.point });
                    }}
                    onDragEnd={(e) => {
                      // poloha z tvaru, ne ze stavu – poslední dragmove se nemusel stihnout vykreslit
                      const s = snapNode(
                        n.id,
                        { x: e.target.x(), y: e.target.y() },
                        e.evt.shiftKey,
                      );
                      setDragNode(null);
                      const orig = model.wallNodes[n.id];
                      if (orig && (s.point.x !== orig.x || s.point.y !== orig.y))
                        dispatch(
                          moveWallNode({
                            id: n.id,
                            x: s.point.x,
                            y: s.point.y,
                            joinTolMm: joinTol(
                              Math.max(
                                0,
                                ...Object.values(model.walls)
                                  .filter((w) => w.startNode === n.id || w.endNode === n.id)
                                  .map((w) => w.thicknessMm),
                              ),
                            ),
                          }),
                        );
                    }}
                    onClick={(e) => pickClick(e, { kind: 'wallNode', id: n.id })}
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
                  taken={takenBoxes}
                  editable={wallEdit && !dragWall}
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
                (picks('opening') && selection?.kind === 'opening' ? selection.id : null);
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

            {/* během tažení se ukazují kóty dotčených stěn; štítek jen když posun nejde */}
            {dragWall &&
              dragWall.offsetMm !== 0 &&
              !preview.ok &&
              (() => {
                const w = project.walls[dragWall.id]!;
                const a = project.wallNodes[w.startNode]!;
                const b = project.wallNodes[w.endNode]!;
                const c = lerp(a, b, 0.5);
                return (
                  <Text
                    x={c.x}
                    y={c.y - w.thicknessMm / 2 - px(22)}
                    text={t('wall.moveBlocked', { offset: Math.abs(dragWall.offsetMm) })}
                    fontSize={px(13)}
                    fill="#d92d20"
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

            {/* rozpracovaná trasa (M4) */}
            {tool === 'route' && routeDraft.length > 0 && cursor && (
              <Line
                points={[...routeDraft.map((d) => d.pos), cursor].flatMap((p) => [p.x, p.y])}
                stroke="#1570ef"
                strokeWidth={Math.max(px(3), 25)}
                opacity={0.6}
                dash={[px(8), px(5)]}
                listening={false}
                data-testid="route-draft"
              />
            )}
            {(tool === 'route' || tool === 'riser') && cursor && (
              <Circle
                x={cursor.x}
                y={cursor.y}
                radius={px(5)}
                stroke="#1570ef"
                strokeWidth={px(1.5)}
                listening={false}
              />
            )}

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
            {tool === 'protect' &&
              roomDraft[0] &&
              cursor &&
              (zoneShape === 'circle' ? (
                <Circle
                  x={roomDraft[0].x}
                  y={roomDraft[0].y}
                  radius={distance(roomDraft[0], cursor)}
                  stroke="#b91c38"
                  strokeWidth={px(1.5)}
                  listening={false}
                />
              ) : zoneShape === 'polygon' ? (
                <Line
                  closed
                  points={[...roomDraft, cursor].flatMap((p) => [p.x, p.y])}
                  stroke="#b91c38"
                  strokeWidth={px(1.5)}
                  fill="#f43f5e33"
                  listening={false}
                />
              ) : (
                <Rect
                  x={roomDraft[0].x}
                  y={roomDraft[0].y}
                  width={cursor.x - roomDraft[0].x}
                  height={cursor.y - roomDraft[0].y}
                  fill="#f43f5e33"
                  stroke="#b91c38"
                  strokeWidth={px(1.5)}
                  listening={false}
                />
              ))}
            {tool === 'room' && roomDraft.length > 0 && cursor && (
              <Line
                points={[...roomDraft, cursor].flatMap((p) => [p.x, p.y])}
                stroke="#175cd3"
                strokeWidth={px(1.5)}
                dash={[px(6), px(4)]}
                listening={false}
              />
            )}
            {joinMarks.map((m, i) => (
              <Circle
                key={`join-${i}`}
                x={m.x}
                y={m.y}
                radius={px(9)}
                stroke="#0f766e"
                strokeWidth={px(1.5)}
                dash={[px(3), px(2)]}
                listening={false}
                data-testid="join-mark"
              />
            ))}
            {tool === 'equipment' && measuredEquipment[0]?.floorId === floorId && (
              <Clearances
                project={project}
                px={px}
                items={measuredEquipment}
                edit={editGap((delta) => {
                  const next = measuredEquipment.map((item) => ({
                    ...item,
                    x: item.x + delta.x,
                    y: item.y + delta.y,
                  }));
                  if (groupCollisions(project, next).blocked) {
                    setCommandError(t('equipment.collisionRejected'));
                    return;
                  }
                  if (next.length === 1) dispatch(saveEquipment(next[0]!));
                  else
                    batch(
                      next.map((item) => saveEquipment(item)),
                      t('equipment.moveGroup'),
                    );
                })}
              />
            )}
            {measuredFree.length > 0 && (
              <Clearances
                project={project}
                px={px}
                items={measuredFree}
                edit={editGap((delta) => {
                  const result = transferDevices(
                    project,
                    measuredDevices.map((v) => v.device),
                    delta,
                    false,
                    categoryOf,
                  );
                  if (!result.items) {
                    setCommandError(t('bulk.' + result.error));
                    return;
                  }
                  batch(
                    result.items.map((r) =>
                      moveDevice({ id: r.device.id, placement: r.placement }),
                    ),
                    t('bulk.move'),
                  );
                })}
              />
            )}
            {spacingGuides?.map(([a, b], i) => {
              const length = distance(a, b);
              return (
                <Group
                  key={'gap' + i}
                  listening={false}
                  x={a.x}
                  y={a.y}
                  rotation={(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI}
                >
                  <Line points={[0, 0, length, 0]} stroke="white" strokeWidth={px(4)} />
                  <Line points={[0, 0, length, 0]} stroke="#087e70" strokeWidth={px(2)} />
                  {[0, length].map((x) => (
                    <Line
                      key={x}
                      points={[x, -px(6), x, px(6)]}
                      stroke="#087e70"
                      strokeWidth={px(2)}
                    />
                  ))}
                  {length > px(66) && (
                    <Group x={length / 2} rotation={b.x < a.x ? 180 : 0}>
                      <Rect
                        x={-px(32)}
                        y={-px(10)}
                        width={px(64)}
                        height={px(20)}
                        cornerRadius={px(5)}
                        fill="#08685e"
                      />
                      <Text
                        x={-px(32)}
                        y={-px(6)}
                        width={px(64)}
                        align="center"
                        fontSize={px(12)}
                        fill="white"
                        text={Math.round(length) + ' mm'}
                      />
                    </Group>
                  )}
                </Group>
              );
            })}
            {movingItem &&
              collision &&
              !collision.blocked &&
              guides.map((points, i) => (
                <Group key={i} listening={false}>
                  <Line points={points} stroke="#ffffff" strokeWidth={px(3)} opacity={0.85} />
                  <Line
                    points={points}
                    stroke="#8b28ba"
                    strokeWidth={px(1.6)}
                    dash={[px(6), px(3)]}
                  />
                  {[0, 2].map((j) => (
                    <Circle
                      key={j}
                      x={points[j]!}
                      y={points[j + 1]!}
                      radius={px(3)}
                      fill="#8b28ba"
                      stroke="white"
                      strokeWidth={px(1)}
                    />
                  ))}
                </Group>
              ))}
            {movingItem && collision?.blocked && (
              <Group listening={false}>
                {collision.walls.map((wall) => (
                  <Line
                    key={wall.id}
                    closed
                    points={wall.points}
                    fill="#f9731677"
                    stroke="#c2410c"
                    strokeWidth={px(2)}
                  />
                ))}
                {collision.equipment.map((other) => (
                  <Rect
                    key={other.id}
                    x={other.x}
                    y={other.y}
                    width={other.widthMm}
                    height={other.heightMm}
                    stroke="#c2410c"
                    fill="#f9731666"
                    strokeWidth={px(2)}
                  />
                ))}
                <Rect
                  x={movingItem.x}
                  y={movingItem.y}
                  width={movingItem.widthMm}
                  height={movingItem.heightMm}
                  fill="#dc262633"
                  stroke="#b91c1c"
                  strokeWidth={px(3)}
                  dash={[px(7), px(3)]}
                />
              </Group>
            )}
            {selectionBox && (
              <Rect
                {...selectionBox}
                listening={false}
                fill="#087fc21c"
                stroke="#087fc2"
                strokeWidth={px(1.5)}
                dash={[px(6), px(3)]}
              />
            )}
            {/* značka přichycení jen při kreslení */}
            {((tool === 'wall' && wallDrawing) || placementTool === 'room') &&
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
      {dimensionSource && selectable && !pick && (
        <SocketDimensions
          key={dimensionSource.id + (socketPreview.length ? 'preview' : 'existing')}
          category={(code) => byCode.get(code)?.category ?? 'other'}
          source={dimensionSource}
          screen={(point) => {
            const w = localToWorld(point, placement);
            return { x: view.x + w.x * view.scale, y: view.y + w.y * view.scale };
          }}
        />
      )}
      {repeatDevice && tool === 'device' && (
        <div className="pick-banner" data-testid="device-repeat">
          {t('deviceTools.hint')}
          <button onClick={() => setTool('select')}>{t('link.cancel')}</button>
        </div>
      )}
      {selectedViews.length > 0 && !groupPreview && !editDim && (
        <EquipmentTools
          width={showPopover ? Math.max(150, props.width - 310) : props.width}
          height={props.height}
          device={{
            single: !!single,
            canRepeat: !!single?.item,
            connected: !!connectFor,
            run: deviceCommand,
          }}
          clearance={Math.max(
            22,
            ...selectedViews.flatMap((v) =>
              deviceBoxes([v], planLabels, px, {
                circuits: circuitsShown,
                heights: settings.showHeights,
              }).map((b) => (b.y + b.height / 2 - v.pose.y) * view.scale),
            ),
            // svorka na konci ramene spínače se vybírá kliknutím
            ...selectedViews.flatMap((v) =>
              terminalPoints(v).map((q) => (q.y - v.pose.y) * view.scale + 8),
            ),
          )}
          avoid={dimensionBoxes(measuredFree)}
          points={selectedViews.map((v) => {
            const world = localToWorld(v.pose, placement);
            return { x: view.x + world.x * view.scale, y: view.y + world.y * view.scale };
          })}
        />
      )}
      {tool === 'equipment' &&
        selectedEquipment &&
        !movingItem &&
        !equipmentDraft &&
        !editDim &&
        !selectionBox && (
          <EquipmentTools
            width={props.width}
            height={props.height}
            avoid={
              tool === 'equipment' && measuredEquipment[0]?.floorId === floorId
                ? dimensionBoxes(measuredEquipment)
                : []
            }
            points={equipmentIds.flatMap((id) => {
              const item = project.equipment[id]!;
              return [item.x, item.x + item.widthMm].flatMap((x) =>
                [item.y, item.y + item.heightMm].map((y) => {
                  const world = localToWorld({ x, y }, placement);
                  return { x: view.x + world.x * view.scale, y: view.y + world.y * view.scale };
                }),
              );
            })}
          />
        )}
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
          aria-invalid={!!editDim.invalid}
          title={editDim.invalid ? t('field.bad') : undefined}
          onChange={(e) => setEditDim({ ...editDim, value: e.target.value, invalid: false })}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDimension();
            if (e.key === 'Escape') setEditDim(null);
            e.stopPropagation();
          }}
          onBlur={() => commitDimension()}
        />
      )}
      {props.legendHost &&
        settings.linkLayer !== 'off' &&
        (legend.size > 0 || hotCircuit) &&
        createPortal(
          <div className="cable-legend" data-testid="cable-legend">
            {legend.size > 0 && (
              <ul>
                {[...legend].map(([k, color]) => (
                  <li key={k} data-testid="cable-legend-item">
                    <span className="swatch" style={{ background: color }} />
                    {k === '?' ? t('link.colors.unknown') : k}
                  </li>
                ))}
              </ul>
            )}
            {hotCircuit && (
              <p className="meta" data-testid="circuit-highlight">
                {t('link.colors.highlight', {
                  label: hotCircuit.label,
                  count: hotCircuit.devices,
                })}
              </p>
            )}
          </div>,
          props.legendHost,
        )}
      {tool === 'wall' && wallDrawing && (
        <button
          className="wall-draw-exit"
          data-testid="wall-draw-exit"
          onClick={() => {
            setDraft([]);
            setWallDrawing(false);
          }}
        >
          {t('wall.backToEdit')}
        </button>
      )}
      {showPopover && connectFor && pick?.mode !== 'bus' && (
        <ConnectPopover
          connectBus={connectBus}
          key={connectFor}
          deviceId={connectFor}
          labels={circuitLabelMap}
        />
      )}
      {pick && (
        <div className="pick-banner" data-testid="pick-banner">
          {t(
            {
              bus: 'link.pickBus',
              connect: 'link.pickConnect',
              traveller: 'link.pickTraveller',
              control: 'link.pickControl',
            }[pick.mode],
          )}
          <button onClick={() => setPick(null)}>{t('link.cancel')}</button>
        </div>
      )}
      {collision?.blocked && (
        <div role="status" data-testid="equipment-collision" className="equipment-collision">
          {t('equipment.collision')}{' '}
          {Array.from(
            new Set([
              ...(collision.walls.length ? [t('tool.wall')] : []),
              ...collision.equipment.map((e) => t('equipment.' + e.kind)),
            ]),
          ).join(', ')}
        </div>
      )}
      {groupPreview && (
        <div
          className="pick-banner group-feedback"
          data-testid="group-feedback"
          role="status"
          data-blocked={!!groupPreview.error}
        >
          {groupPreview.error
            ? t('bulk.' + groupPreview.error)
            : t('bulk.shift', {
                count: multi.length,
                mm: Math.round(Math.hypot(groupPreview.shift.x, groupPreview.shift.y)),
              })}
        </div>
      )}
      {props.toolsHost &&
        createPortal(
          <>
            {canNudge && (
              <div
                className="nudge-step"
                role="group"
                data-testid="nudge-step"
                aria-label={t('nudge.step')}
                title={t('nudge.hint')}
              >
                {travel > 0 && (
                  <output className="nudge-distance" data-testid="nudge-distance">
                    {t('nudge.distance')} <b>{travel} mm</b>
                  </output>
                )}
                <strong>{t('nudge.step')}</strong>
                {[1, 10, 100].map((n) => (
                  <button
                    type="button"
                    key={n}
                    aria-pressed={step === n}
                    onClick={() => {
                      setStep(n);
                      rootRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    {n} mm
                  </button>
                ))}
                <input
                  ref={exactInput}
                  className="nudge-exact"
                  type="text"
                  inputMode="numeric"
                  aria-label={t('nudge.exact')}
                  placeholder={t('nudge.placeholder')}
                  title={t('nudge.instructions')}
                  required
                  pattern="0*[1-9][0-9]{0,5}"
                  onBlur={(event) => {
                    event.currentTarget.value = '';
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      rootRef.current?.focus({ preventScroll: true });
                    }
                  }}
                />
                <span className="nudge-help">{t('nudge.instructions')}</span>
              </div>
            )}
            <div
              className="zoom-tools"
              role="group"
              aria-label={t('zoom.title')}
              data-testid="zoom-tools"
            >
              {(
                [
                  ['in', '+', <ZoomInRegular key="i" />, () => zoomBy(ZOOM_STEP)],
                  ['out', '-', <ZoomOutRegular key="i" />, () => zoomBy(1 / ZOOM_STEP)],
                  [
                    'fit',
                    'F',
                    <ZoomFitRegular key="i" />,
                    () => useProjectStore.getState().requestFit(),
                  ],
                ] as const
              ).map(([key, shortcut, icon, run]) => (
                <button
                  key={key}
                  type="button"
                  title={`${t(`zoom.${key}`)} (${shortcut})`}
                  aria-label={t(`zoom.${key}`)}
                  aria-keyshortcuts={shortcut === '+' ? 'Plus' : shortcut}
                  data-testid={`zoom-${key}`}
                  onClick={() => {
                    run();
                    rootRef.current?.focus({ preventScroll: true });
                  }}
                >
                  {icon}
                </button>
              ))}
              <span title={t('zoom.scaleHint')} data-testid="zoom-scale">
                1 : {screenScale(view.scale)}
              </span>
            </div>
          </>,
          props.toolsHost,
        )}
      <div className="editor-bottom">
        <div className="editor-status" data-testid="plan-stats">
          {status}
          {hiddenIds.size > 0 && (
            <span data-testid="plan-hidden">
              {' · '}
              {t('device.hidden', { count: hiddenIds.size })}
            </span>
          )}
          {cursor && ` · x ${Math.round(cursor.x)} mm, y ${Math.round(cursor.y)} mm`}
          {snap &&
            snap.kind !== 'none' &&
            ` · ${t(`snap.${snap.kind === 'grid' ? 'grid_' : snap.kind}`)}`}
          {commandError && !groupPreview && (
            <span className="editor-error" role="alert">
              {' · '}
              {t('editor.commandRejected', { message: commandError })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Přepočet px → mm; mění se jen s měřítkem, takže posun pohledu vrstvy nepřekreslí. */
function usePx(mm: number) {
  return useCallback((n: number) => n * mm, [mm]);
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
  /** Klik (s událostí) nebo začátek tažení (bez ní). */
  onSelect: (e?: Konva.KonvaEventObject<MouseEvent>) => void;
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
  const leaf = Math.min(o.doorSize?.widthMm ?? o.widthMm, o.widthMm);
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
      onClick={(e) => props.onSelect(e)}
      draggable={props.listening}
      onDragStart={() => props.onSelect()}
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
        <>
          {leaf < o.widthMm &&
            [-half, leaf / 2].map((x) => (
              <Rect
                key={x}
                x={x}
                y={-th / 2}
                width={half - leaf / 2}
                height={th}
                fill="#d0dae4"
                stroke={color}
                strokeWidth={props.px(0.75)}
              />
            ))}
          <Arc
            x={o.swing.hinge === 'start' ? -leaf / 2 : leaf / 2}
            y={o.swing.side === 'left' ? -th / 2 : th / 2}
            innerRadius={0}
            outerRadius={leaf}
            angle={90}
            rotation={doorArcRotation(o.swing)}
            stroke={color}
            strokeWidth={props.px(1)}
          />
        </>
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
