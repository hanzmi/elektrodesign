import {
  type Command,
  type CommandContext,
  CommandError,
  type Id,
  type OpeningKind,
  type Point,
  type Project,
  History,
  addFloor,
  createProject,
  createUlidGenerator,
  execute,
} from '@ed/core';
import { create } from 'zustand';

const ids = createUlidGenerator();
export const userCtx: CommandContext = { ids, actor: 'user' };
export const autoCtx: CommandContext = { ids, actor: 'automation' };

export type Tool = 'select' | 'wall' | 'opening' | 'room' | 'calibrate' | 'align';

export type Selection = { kind: 'wall' | 'opening' | 'room' | 'wallNode'; id: Id } | null;

export interface ToolSettings {
  wallThicknessMm: number;
  wallType: 'exterior' | 'loadBearing' | 'partition' | 'drywall';
  openingKind: OpeningKind;
  gridMm: number;
  snapping: boolean;
}

/**
 * Tenký obal nad History z jádra. UI mění model jen přes příkazy (dispatch);
 * Zustand drží jen stav UI (nástroj, výběr, podlaží) a podklady (bajty souborů).
 */
interface ProjectStore {
  history: History;
  project: Project;
  canUndo: boolean;
  canRedo: boolean;
  assets: Record<string, Uint8Array>;
  floorId: Id | null;
  tool: Tool;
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
  batch: (commands: Command[], label: string, ctx?: CommandContext) => void;
  undo: () => void;
  redo: () => void;
  replace: (project: Project, assets?: Record<string, Uint8Array>) => void;
  addAsset: (name: string, bytes: Uint8Array) => void;
  setFloor: (id: Id) => void;
  setTool: (tool: Tool) => void;
  select: (s: Selection) => void;
  updateSettings: (s: Partial<ToolSettings>) => void;
}

function snapshot(history: History, floorId: Id | null, selection: Selection) {
  const p = history.state;
  const floor = floorId && p.floors[floorId] ? floorId : (p.floorOrder[0] ?? null);
  const sel = selection && p[selectionCollection(selection.kind)][selection.id] ? selection : null;
  return {
    project: p,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    floorId: floor,
    selection: sel,
  };
}

function selectionCollection(kind: NonNullable<Selection>['kind']) {
  return ({ wall: 'walls', opening: 'openings', room: 'rooms', wallNode: 'wallNodes' } as const)[
    kind
  ];
}

/** Nový projekt vždy s jedním podlažím, aby šlo hned kreslit. */
export function newProject(name: string, floorName: string): Project {
  const p = createProject({ name }, ids);
  return execute(p, addFloor({ name: floorName, clearHeightMm: 2600 }), userCtx).state;
}

export const useProjectStore = create<ProjectStore>((set, get) => {
  const history = new History(createProject({ name: '' }, ids));
  history.subscribe(() => set((s) => snapshot(history, s.floorId, s.selection)));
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
    ...snapshot(history, null, null),
    assets: {},
    tool: 'select',
    settings: {
      wallThicknessMm: 200,
      wallType: 'partition',
      openingKind: 'door',
      gridMm: 50,
      snapping: true,
    },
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
    batch: (commands, label, ctx = userCtx) => {
      guarded(() => get().history.executeBatch(commands, ctx, label));
    },
    undo: () => get().history.undo(),
    redo: () => get().history.redo(),
    replace: (project, assets = {}) => {
      set({
        assets,
        selection: null,
        floorId: project.floorOrder[0] ?? null,
        tool: 'select',
        review: { open: false, floorId: null, notes: [] },
      });
      get().history.reset(project);
    },
    addAsset: (name, bytes) => set((s) => ({ assets: { ...s.assets, [name]: bytes } })),
    setFloor: (id) => set({ floorId: id, selection: null }),
    setTool: (tool) => set({ tool }),
    select: (selection) => set({ selection }),
    updateSettings: (s) => set((st) => ({ settings: { ...st.settings, ...s } })),
  };
});
