import type { DxfDrawing } from '@ed/import';
import type { PipeSpec } from '@ed/geometry';
import type { UnitKind } from '@ed/core';
import type { DisciplineId } from '@ed/lowvoltage';
import type { EquipmentClipboard } from '@ed/geometry';
import {
  type CableKind,
  type Command,
  type BatchContext,
  type CommandContext,
  CommandError,
  type EquipmentType,
  type Id,
  type OpeningKind,
  type Point,
  type Project,
  type RouteLaying,
  History,
  addFloor,
  createProject,
  createUlidGenerator,
  execute,
} from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import type { AutoRoutePlan, Proposal, SocketSlot } from '@ed/electrical';
import { create } from 'zustand';

export const ids = createUlidGenerator();
export const userCtx: CommandContext = { ids, actor: 'user' };
export const autoCtx: CommandContext = { ids, actor: 'automation' };

export type Tool =
  | 'select'
  | 'equipment'
  | 'protect'
  | 'wall'
  | 'opening'
  | 'room'
  | 'device'
  | 'route'
  | 'riser'
  | 'service'
  | 'calibrate'
  | 'align';

export type Selection =
  | {
      kind:
        | 'wall'
        | 'opening'
        | 'room'
        | 'zone'
        | 'wallNode'
        | 'device'
        | 'assembly'
        | 'routeNode'
        | 'routeEdge'
        | 'unit';
      id: Id;
    }
  /** Vodič prvku (M4b): `id` je prvek, `cable` druh kabelu. */
  | { kind: 'cable'; id: Id; cable: CableKind }
  | null;

export interface ToolSettings {
  ledReservePct?: number;
  maxRcdCircuits?: number;
  wallThicknessMm: number;
  wallType: 'exterior' | 'loadBearing' | 'partition' | 'drywall';
  openingKind: OpeningKind;
  gridMm: number;
  snapping: boolean;
  /** Položka katalogu, kterou nástroj Prvek vkládá. */
  deviceCode: string | null;
  /** Popisky obvodů u prvků. */
  showDeviceLabels: boolean;
  /** Výšky u nástěnných prvků. */
  showHeights: boolean;
  /** Vrstva propojení (M3): silové připojení, KNX/ovládání, obojí, nic. */
  linkLayer: LinkLayer;
  /** Barvy kabelů (M4b): podle druhu, typu kabelu, nebo obvodu. */
  cableColors: CableColorMode;
  /** Nástroj Trasa (M4): typ uložení a výška nových uzlů (null = pod stropem). */
  routeLaying: Exclude<RouteLaying, 'riser'>;
  routeZMm: number | null;
  /** Co nová trasa povede: null = kabely, jinak potrubí. */
  routePipe: PipeSpec | null;
  /** Druh zařízení, který vkládá nástroj TZB. */
  unitKind: UnitKind;
  /** Vrstvy tras a instalačních zón. */
  showRoutes: boolean;
  showZones: boolean;
  /** Filtr profese v půdorysu (v2 S1 Q61); jiná profese je ztlumená. */
  discipline: 'all' | DisciplineId;
  /** Skupiny katalogu (zásuvky, svítidla…), jejichž prvky půdorys nekreslí. */
  hiddenGroups: string[];
  /** Cílové podlaží nástroje Stoupačka; null = další podlaží (nad, jinak pod). */
  riserFloorId: Id | null;
  /** Nástroj Trasa: prodloužit existující trasu; null = nová trasa (T1, T2…). */
  routeTargetId: Id | null;
}

export type CableColorMode = 'kind' | 'type' | 'circuit';

export type LinkLayer = 'power' | 'knx' | 'all' | 'off';

/** Výběr cíle v půdorysu pro okno „Připojit k“: předchozí prvek obvodu, nebo ovládaný prvek. */
export type Pick =
  | { mode: 'connect' | 'traveller' | 'bus'; deviceId: Id }
  /** `output` = výstup spínače řazení 5, na který ovládaný prvek přijde. */
  | {
      mode: 'control';
      deviceId: Id;
      keyPress?: { key: number; long: boolean };
      output?: 1 | 2 | null;
    }
  | null;

/**
 * Tenký obal nad History z jádra. UI mění model jen přes příkazy (dispatch);
 * Zustand drží jen stav UI (nástroj, výběr, podlaží) a podklady (bajty souborů).
 */
interface ProjectStore {
  elevationTarget: Id | null;
  socketPreview: SocketSlot[];
  dragSocket: ((index: number, offset: number, length: number, exact?: boolean) => number) | null;
  history: History;
  project: Project;
  canUndo: boolean;
  canRedo: boolean;
  assets: Record<string, Uint8Array>;
  floorId: Id | null;
  tool: Tool;
  /** Volba kategorie sama nepovolí vložení poslední použité položky. */
  placementTool: 'opening' | 'device' | 'room' | 'equipment' | null;
  /**
   * Nástroj Stěna: false = úpravy (stěny a rohy jde posouvat, klik nekreslí), true = kreslení
   * nových stěn po volbě typu stěny v ribbonu.
   */
  equipmentIds: Id[];
  repeatDevice: boolean;
  placingEquipment: boolean;
  /** Model z knihovny, který se právě vkládá. */
  placingModel: string | null;
  equipmentClipboard: EquipmentClipboard | null;
  equipmentKind: EquipmentType;
  setEquipmentKind: (equipmentKind: EquipmentType) => void;
  zoneShape: 'rect' | 'circle' | 'polygon';
  setZoneShape: (shape: 'rect' | 'circle' | 'polygon') => void;
  wallDrawing: boolean;
  setWallDrawing: (on: boolean) => void;
  selection: Selection;
  settings: ToolSettings;
  /** Poslední odmítnutý příkaz (např. překryv otvorů); zobrazí se ve stavovém řádku. */
  commandError: string | null;
  /** Žádost editoru o zobrazení celého půdorysu podlaží (např. po importu). */
  fitRequest: number;
  requestFit: () => void;
  /** Žádost editoru o přiblížení na místo (body v souřadnicích podlaží), např. z kontroly návrhu. */
  focusRequest: { n: number; points: Point[] } | null;
  requestFocus: (points: Point[]) => void;
  /** Panel „Ke kontrole“ a varování posledního importu (jen po dobu sezení). */
  review: { open: boolean; floorId: Id | null; notes: string[] };
  openReview: (floorId: Id, notes: string[]) => void;
  setReviewOpen: (open: boolean) => void;
  dispatch: (command: Command, ctx?: CommandContext) => void;
  batch: (commands: Command[], label: string, ctx?: BatchContext, group?: symbol) => void;
  undo: () => void;
  redo: () => void;
  replace: (project: Project, assets?: Record<string, Uint8Array>) => void;
  addAsset: (name: string, bytes: Uint8Array) => void;
  setFloor: (id: Id) => void;
  setTool: (tool: Tool) => void;
  select: (s: Selection) => void;
  /** Prvky vybrané se Shiftem (pro složení do rámečku). */
  multi: Id[];
  toggleMulti: (id: Id) => void;
  /** Vlastní katalogové položky z knihovny prohlížeče (M2 Q4). */
  library: CatalogItem[];
  setLibrary: (items: CatalogItem[]) => void;
  updateSettings: (s: Partial<ToolSettings>) => void;
  /** Prvek, u kterého je otevřené okno „Připojit k“. */
  connectFor: Id | null;
  setConnectFor: (id: Id | null) => void;
  pick: Pick;
  setPick: (pick: Pick) => void;
  /** Hlavní pohled: půdorys, topologie propojení (M3a), nebo KNX linie a adresy (M3b). */
  mainView: MainView;
  /** Rozvaděč zobrazený v pohledu Rozvaděč (M5). */
  panelViewId: Id | null;
  /** Přístroj vybraný v pohledu Rozvaděč a jeho podzáložka (M5). */
  panelSelection: Id | null;
  setPanelSelection: (id: Id | null) => void;
  panelSub: PanelSub;
  setPanelSub: (v: PanelSub) => void;
  /** Otevřený panel Kontroly (M5c). */
  findingsOpen: boolean;
  setFindingsOpen: (open: boolean) => void;
  /** Panel Nápověda (přehled norem); s panelem Kontroly se střídá. */
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  setPanelViewId: (id: Id | null) => void;
  setMainView: (v: MainView) => void;
  /** Pohled, na který se čeká, dokud uživatel nerozhodne o nepoužitém návrhu. */
  leavingTo: MainView | null;
  /** Otevřené Domů. Pracovní pohled pod ním zůstává a přechod do pohledu ho zavře. */
  home: HomeView | null;
  setHome: (home: HomeView | null) => void;
  /** Rozvaděč předvybraný v exportech; null = všechny. */
  exportPanel: Id | null;
  setExportPanel: (id: Id | null) => void;
  /** Stav odkazů MCP pro Nastavení. */
  mcpStatus: 'off' | 'waiting' | 'on';
  setMcpStatus: (mcpStatus: 'off' | 'waiting' | 'on') => void;
  answerLeaving: (leave: boolean) => void;
  /** Otevřený návrh zapojení s náhledem (M3b); změna projektu ho zahodí. */
  proposal: Proposal | null;
  setProposal: (p: Proposal | null) => void;
  /** Panel návrhu je otevřený (návrh se po každé změně projektu přepočítá). */
  proposalOpen: boolean;
  setProposalOpen: (open: boolean) => void;
  /** Panel Kabelové trasy a rozpracovaný návrh tras; změna projektu návrh zahodí. */
  autoRouteOpen: boolean;
  setAutoRouteOpen: (open: boolean) => void;
  routePlan: AutoRoutePlan | null;
  setRoutePlan: (p: AutoRoutePlan | null) => void;
  /** Obvody, jejichž trasy otevřený panel ve výkresu nekreslí (`circuitKey`). */
  hiddenCircuits: string[];
  setHiddenCircuits: (keys: string[]) => void;
  /** Dialog importu půdorysu je otevřený (tlačítko v ribbonu). */
  importOpen: boolean;
  setImportOpen: (open: boolean) => void;
  /** Výkres z importu půdorysu, ze kterého se mají přiřadit ještě elektrické značky. */
  devicesFrom: { fileName: string; dxf: DxfDrawing } | null;
  setDevicesFrom: (from: { fileName: string; dxf: DxfDrawing } | null) => void;
}

export const HOME_VIEWS = ['files', 'import', 'export', 'settings'] as const;
export type HomeView = (typeof HOME_VIEWS)[number];
export type MainView =
  | 'plan'
  | 'ring'
  | 'foundation'
  | 'earthing'
  | 'plot'
  | 'drawings'
  | 'topology'
  | 'circuits'
  | 'knx'
  | 'cables'
  | 'panel'
  | 'rack'
  | 'alarm'
  | 'site';
export type PanelSub = 'front' | 'schema' | 'circuits' | 'loads' | 'protection' | 'check' | '3d';

function snapshot(history: History, floorId: Id | null, selection: Selection) {
  const p = history.state;
  const floor = floorId && p.floors[floorId] ? floorId : (p.floorOrder[0] ?? null);
  const sel = selection && p[selectionCollection(selection.kind)][selection.id] ? selection : null;
  // prvky vybrané se Shiftem, které mezitím zmizely (zpět, smazání), vypadnou
  return {
    project: p,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    floorId: floor,
    selection: sel,
  };
}

function selectionCollection(kind: NonNullable<Selection>['kind']) {
  return (
    {
      wall: 'walls',
      opening: 'openings',
      room: 'rooms',
      zone: 'protectionZones',
      wallNode: 'wallNodes',
      device: 'devices',
      assembly: 'assemblies',
      routeNode: 'routeNodes',
      routeEdge: 'routeEdges',
      unit: 'units',
      // vodič se pozná podle svého prvku
      cable: 'devices',
    } as const satisfies Record<NonNullable<Selection>['kind'], string>
  )[kind];
}

/** Vybraný objekt v projektu pořád je. */
export const selectionExists = (p: Project, s: NonNullable<Selection>): boolean =>
  !!p[selectionCollection(s.kind)][s.id];

/** Nový projekt vždy s jedním podlažím, aby šlo hned kreslit. */
export function newProject(name: string, floorName: string): Project {
  const p = {
    ...createProject({ name }, ids),
    cableReserves: { boxMm: 300, panelMm: 1500, ethernetMm: 500, ceilingMm: 500, purchasePct: 10 },
  };
  return execute(p, addFloor({ name: floorName, clearHeightMm: 2600 }), userCtx).state;
}

/** Zavřený návrh zapojení i tras. */
const NO_PROPOSAL = {
  proposalOpen: false,
  proposal: null,
  autoRouteOpen: false,
  routePlan: null,
} as const;

export const useProjectStore = create<ProjectStore>((set, get) => {
  const history = new History(createProject({ name: '' }, ids));
  history.subscribe(() =>
    set((s) => ({
      ...snapshot(history, s.floorId, s.selection),
      equipmentIds: s.equipmentIds.filter((id) => history.state.equipment[id]),
      multi: s.multi.filter((id) => history.state.devices[id]),
      connectFor: s.connectFor && history.state.devices[s.connectFor] ? s.connectFor : null,
      // náhled návrhu platí jen pro stav, ze kterého vznikl
      proposal: null,
      routePlan: null,
    })),
  );
  /** Doménou odmítnutý příkaz nezmění model; jen ukážeme důvod uživateli. */
  const guarded = (run: () => void) => {
    try {
      run();
      if (get().commandError) set({ commandError: null });
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      set({ commandError: e.message });
    }
  };
  return {
    history,
    elevationTarget: null,
    socketPreview: [],
    dragSocket: null,
    ...snapshot(history, null, null),
    assets: {},
    tool: 'select',
    equipmentIds: [],
    repeatDevice: false,
    placementTool: null,
    placingModel: null,
    placingEquipment: false,
    equipmentClipboard: null,
    equipmentKind: 'bath',
    setEquipmentKind: (equipmentKind) =>
      set({
        placementTool: 'equipment',
        equipmentKind,
        placingModel: null,
        equipmentIds: [],
        placingEquipment: true,
      }),
    zoneShape: 'rect',
    setZoneShape: (zoneShape) => set({ zoneShape }),
    wallDrawing: false,
    settings: {
      wallThicknessMm: 200,
      wallType: 'partition',
      openingKind: 'door',
      gridMm: 50,
      snapping: true,
      deviceCode: null,
      showDeviceLabels: true,
      showHeights: false,
      linkLayer: 'power',
      cableColors: 'kind',
      routeLaying: 'wallChase',
      routeZMm: null,
      routePipe: null,
      unitKind: 'supplyVent',
      showRoutes: true,
      showZones: false,
      discipline: 'all',
      hiddenGroups: [],
      riserFloorId: null,
      routeTargetId: null,
    },
    connectFor: null,
    setConnectFor: (connectFor) => set({ connectFor }),
    pick: null,
    setPick: (pick) => set({ pick }),
    mainView: 'plan',
    panelViewId: null,
    panelSelection: null,
    setPanelSelection: (panelSelection) => set({ panelSelection }),
    panelSub: 'front',
    setPanelSub: (panelSub) => set({ panelSub }),
    findingsOpen: false,
    setFindingsOpen: (findingsOpen) =>
      set(findingsOpen ? { findingsOpen, helpOpen: false } : { findingsOpen }),
    helpOpen: false,
    setHelpOpen: (helpOpen) => set(helpOpen ? { helpOpen, findingsOpen: false } : { helpOpen }),
    setPanelViewId: (panelViewId) => set({ panelViewId }),
    setMainView: (mainView) => {
      const { proposal, routePlan } = get();
      if (mainView !== 'plan' && (proposal || routePlan)) set({ leavingTo: mainView });
      else set({ mainView, home: null, pick: null, ...(mainView !== 'plan' && NO_PROPOSAL) });
    },
    leavingTo: null,
    home: null,
    setHome: (home) => set({ home }),
    exportPanel: null,
    setExportPanel: (exportPanel) => set({ exportPanel }),
    mcpStatus: 'off',
    setMcpStatus: (mcpStatus) => set({ mcpStatus }),
    answerLeaving: (leave) =>
      set(({ leavingTo }) => ({
        leavingTo: null,
        ...(leave && leavingTo && { mainView: leavingTo, home: null, pick: null, ...NO_PROPOSAL }),
      })),
    proposal: null,
    setProposal: (proposal) => set({ proposal }),
    autoRouteOpen: false,
    setAutoRouteOpen: (autoRouteOpen) =>
      set({
        autoRouteOpen,
        routePlan: null,
        hiddenCircuits: [],
        ...(autoRouteOpen
          ? {
              mainView: 'plan' as const,
              proposalOpen: false,
              proposal: null,
              pick: null,
              connectFor: null,
            }
          : {}),
      }),
    routePlan: null,
    setRoutePlan: (routePlan) => set({ routePlan }),
    hiddenCircuits: [],
    setHiddenCircuits: (hiddenCircuits) => set({ hiddenCircuits }),
    proposalOpen: false,
    importOpen: false,
    setImportOpen: (importOpen) => set({ importOpen }),
    devicesFrom: null,
    setDevicesFrom: (devicesFrom) => set({ devicesFrom }),
    setProposalOpen: (proposalOpen) =>
      set({
        proposalOpen,
        proposal: null,
        autoRouteOpen: false,
        routePlan: null,
        ...(proposalOpen ? { mainView: 'plan' as const, pick: null, connectFor: null } : {}),
      }),
    multi: [],
    toggleMulti: (id) =>
      set((s) => ({
        multi: s.multi.includes(id) ? s.multi.filter((m) => m !== id) : [...s.multi, id],
      })),
    library: [],
    setLibrary: (library) => set({ library }),
    commandError: null,
    fitRequest: 0,
    requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),
    focusRequest: null,
    requestFocus: (points) =>
      set((s) => ({ focusRequest: { n: (s.focusRequest?.n ?? 0) + 1, points } })),
    review: { open: false, floorId: null, notes: [] },
    openReview: (floorId, notes) => set({ review: { open: true, floorId, notes } }),
    setReviewOpen: (open) => set((s) => ({ review: { ...s.review, open } })),
    dispatch: (command, ctx = userCtx) => {
      guarded(() => get().history.execute(command, ctx));
    },
    batch: (commands, label, ctx = userCtx, group) => {
      guarded(() => get().history.executeBatch(commands, ctx, label, group));
    },
    undo: () => get().history.undo(),
    redo: () => get().history.redo(),
    replace: (project, assets = {}) => {
      set({
        wallDrawing: false,
        focusRequest: null,
        settings: { ...get().settings, riserFloorId: null, routeTargetId: null, deviceCode: null },
        mainView: 'plan',
        home: null,
        exportPanel: null,
        leavingTo: null,
        findingsOpen: false,
        helpOpen: false,
        commandError: null,
        elevationTarget: null,
        socketPreview: [],
        dragSocket: null,
        panelViewId: null,
        panelSelection: null,
        assets,
        equipmentIds: [],
        repeatDevice: false,
        placementTool: null,
        placingEquipment: false,
        equipmentClipboard: null,
        selection: null,
        floorId: project.floorOrder[0] ?? null,
        tool: 'select',
        multi: [],
        connectFor: null,
        pick: null,
        review: { open: false, floorId: null, notes: [] },
        proposalOpen: false,
        proposal: null,
        autoRouteOpen: false,
        routePlan: null,
        hiddenCircuits: [],
      });
      get().history.reset(project);
    },
    addAsset: (name, bytes) => set((s) => ({ assets: { ...s.assets, [name]: bytes } })),
    setFloor: (id) =>
      set({
        floorId: id,
        equipmentIds: [],
        repeatDevice: false,
        placementTool: null,
        placingEquipment: false,
        selection: null,
        multi: [],
        connectFor: null,
        // výběr cíle trvá i na jiném podlaží (schodišťové spínače)
      }),
    setTool: (tool) =>
      set({
        elevationTarget: null,
        tool,
        equipmentIds: [],
        repeatDevice: false,
        placementTool: null,
        placingEquipment: false,
        wallDrawing: false,
        ...(['wall', 'opening', 'room', 'device', 'equipment'].includes(tool)
          ? { selection: null, multi: [], connectFor: null, pick: null }
          : {}),
      }),
    setWallDrawing: (on) => set({ wallDrawing: on, ...(on ? { selection: null } : {}) }),
    select: (selection) =>
      set((s) => ({
        elevationTarget: null,
        selection,
        multi: [],
        pick: null,
        // okno „Připojit k“ otevírá uživatel; otevřené přejde na další vybraný prvek
        connectFor: s.connectFor && selection?.kind === 'device' ? selection.id : null,
      })),
    updateSettings: (s) => set((st) => ({ settings: { ...st.settings, ...s } })),
  };
});
