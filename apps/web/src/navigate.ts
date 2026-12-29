import type { CableKind, Id, PathPoint, Project } from '@ed/core';
import { type CablePath, traceToPanel } from '@ed/electrical';
import { resolveDevice, roomFinder, wallRoomIds } from '@ed/geometry';
import { disciplineOf } from '@ed/lowvoltage';
import type { CatalogItem } from '@ed/catalog';
import { create } from 'zustand';
import type { BudgetTab } from './budgetView';
import type { View } from './editor/view';
import {
  type MainView,
  type PanelSub,
  type Selection,
  type ToolSettings,
  selectionExists,
  useProjectStore,
} from './store';

/** Související místo vybraného objektu (#140). */
export type Related =
  /** Bez místnosti se na ni aplikace zeptá. */
  | { kind: 'lighting'; floorId: Id; roomId: Id | null; deviceId: Id | null }
  | { kind: 'circuit'; panelId: Id; panelDeviceId: Id }
  | { kind: 'panel'; panelId: Id }
  | { kind: 'cables'; deviceId: Id; cable: CableKind | null }
  | { kind: 'knx'; deviceId: Id }
  | { kind: 'port'; deviceId: Id; rackDeviceId: Id };

type ItemOf = (code: string) => CatalogItem | null | undefined;

/** Svítí: světlo nebo LED pásek, ne jeho zdroj. */
const shines = (i: CatalogItem | null | undefined) =>
  i?.category === 'luminaire' || i?.led?.role === 'strip';

/** Kam z výběru vede jeden klik. Jen čte projekt. */
export function relatedOf(p: Project, s: Selection, itemOf: ItemOf): Related[] {
  if (!s) return [];
  if (s.kind === 'room') {
    const r = p.rooms[s.id];
    return r ? [{ kind: 'lighting', floorId: r.floorId, roomId: r.id, deviceId: null }] : [];
  }
  if (s.kind === 'wall' || s.kind === 'opening') {
    const o = s.kind === 'opening' ? p.openings[s.id] : undefined;
    const w = p.walls[o?.wallId ?? s.id];
    // stěna mezi dvěma místnostmi nabídne obě
    return w
      ? wallRoomIds(p, w.id, o?.offsetMm).map((roomId) => ({
          kind: 'lighting',
          floorId: w.floorId,
          roomId,
          deviceId: null,
        }))
      : [];
  }
  if (s.kind !== 'device' && s.kind !== 'cable') return [];
  const cable = s.kind === 'cable' ? s.cable : null;
  const d = p.devices[s.id];
  if (!d) return [];
  const item = itemOf(d.catalogCode);
  const out: Related[] = [];
  if (!cable && shines(item))
    out.push({
      kind: 'lighting',
      floorId: d.floorId,
      roomId: roomFinder(p)(d.id),
      deviceId: d.id,
    });
  const board = Object.values(p.panels).find((x) => x.deviceId === d.id);
  if (board && !cable) out.push({ kind: 'panel', panelId: board.id });
  const { terminal } = traceToPanel(p, d.id);
  const pd = terminal && p.panelDevices[terminal.panelDeviceId];
  if (pd && (!cable || cable === 'power'))
    out.push({ kind: 'circuit', panelId: pd.panelId, panelDeviceId: pd.id });
  if (cable) out.push({ kind: 'cables', deviceId: d.id, cable });
  else if (
    item &&
    item.category !== 'panel' &&
    (pd || disciplineOf(item.category) === 'lowVoltage')
  )
    out.push({ kind: 'cables', deviceId: d.id, cable: null });
  const onBus =
    Object.values(p.busMembers).some(
      (m) => m.member.kind === 'device' && m.member.deviceId === d.id,
    ) ||
    Object.values(p.groupAddresses).some(
      (g) => g.target.kind === 'device' && g.target.deviceId === d.id,
    );
  if (onBus && (!cable || cable === 'bus')) out.push({ kind: 'knx', deviceId: d.id });
  for (const l of Object.values(p.portLinks)) {
    if (l.deviceId !== d.id || out.some((x) => x.kind === 'port')) continue;
    out.push({ kind: 'port', deviceId: d.id, rackDeviceId: l.switchDeviceId ?? l.rackDeviceId });
  }
  return out;
}

/** Stav výkresu, do kterého se uživatel vrátí. */
interface Origin {
  project: Id;
  floorId: Id | null;
  selection: Selection;
  multi: Id[];
  /** Vrstvy a filtry výkresu. */
  settings: ToolSettings;
  camera: View | null;
}

/** Filtr kabelové tabulky a rozbalený kabel; vydrží přechod do výkresu a zpět. */
interface CableFilter {
  circuit: string | null;
  path: CablePath | null;
  /** Rozbalený kabel (`cableKey`). */
  open: string | null;
}
/** Výběr v racku a filtr slaboproudých prvků; vydrží přechod jinam a zpět. */
interface RackNav {
  device: Id | null;
  /** Port přístroje `device`, od 0. */
  port: number | null;
  query: string;
  state: EndpointState;
}
export const ENDPOINT_STATES = ['all', 'unlinked', 'issue'] as const;
export type EndpointState = (typeof ENDPOINT_STATES)[number];
const NO_RACK: RackNav = { device: null, port: null, query: '', state: 'all' };
const ALL_CABLES: CableFilter = { circuit: null, path: null, open: null };

interface NavStore {
  origin: Origin | null;
  /** Řádek, který má cílový pohled ukázat: hodnota `data-entity`. */
  target: string | null;
  /** Objekt, ze kterého cesta začala, už po návratu v projektu není. */
  gone: boolean;
  lighting: Extract<Related, { kind: 'lighting' }> | null;
  setLighting: (lighting: NavStore['lighting']) => void;
  camera: { n: number; view: View } | null;
  /** Pohled, ze kterého se přešlo do výkresu, aby se dal vrátit i s filtrem. */
  fromView: { view: MainView; target: string; discipline: ToolSettings['discipline'] } | null;
  cables: CableFilter;
  rack: RackNav;
  budget: BudgetNav;
  areas: {
    budget: { n: number; at: BudgetAt } | null;
    site: { n: number; at: SiteAt } | null;
  };
  /** Okno, ze kterého se přešlo do výkresu. */
  backTo: AreaAt | null;
  /** Otevřené Nastavení podlaží vedle výkresu. */
  floorSettings: boolean;
  /** Otevřený 3D náhled a objekt, který v něm má být vidět. */
  model3: { floorId: Id; focus: Id | null } | null;
}

/** Ceny, které má soupis ukázat. */
export const PRICE_FILTERS = ['all', 'missing', 'own'] as const;
export type PriceFilter = (typeof PRICE_FILTERS)[number];
interface BudgetNav {
  query: string;
  price: PriceFilter;
  /** Naposledy zvolený rozsah; nabídnou ho i exporty v Domů. */
  scope: string;
}
const ALL_ITEMS: BudgetNav = { query: '', price: 'all', scope: 'all' };

export const useNavStore = create<NavStore>((set) => ({
  origin: null,
  target: null,
  gone: false,
  lighting: null,
  setLighting: (lighting) => set({ lighting }),
  camera: null,
  fromView: null,
  cables: ALL_CABLES,
  rack: NO_RACK,
  budget: ALL_ITEMS,
  areas: { budget: null, site: null },
  backTo: null,
  floorSettings: false,
  model3: null,
}));

export const filterCables = (patch: Partial<CableFilter>) =>
  useNavStore.setState((s) => ({ cables: { ...s.cables, ...patch } }));

export const filterEndpoints = (patch: Partial<Pick<RackNav, 'query' | 'state'>>) =>
  useNavStore.setState((s) => ({ rack: { ...s.rack, ...patch } }));

/** Vybere přístroj v racku, případně i jeho port (od 0). */
export const selectRack = (device: Id | null, port: number | null = null) =>
  useNavStore.setState((s) => ({ rack: { ...s.rack, device, port } }));

/** Místo v okně Rozpočet: část, rozsah, položka nebo doklad. */
export interface BudgetAt {
  kind: 'budget';
  tab: BudgetTab;
  scope: string;
  entityId?: Id | undefined;
  /** Klíč řádku výkazu, který má být vidět. */
  item?: string | undefined;
  invoiceId?: Id | undefined;
}
/** Místo v okně Realizace. */
export interface SiteAt {
  kind: 'site';
  entryId?: Id | undefined;
}
export type AreaAt = BudgetAt | SiteAt;
export const filterBudget = (patch: Partial<BudgetNav>) =>
  useNavStore.setState((s) => ({ budget: { ...s.budget, ...patch } }));

let opened = 0;
/** Otevře Rozpočet nebo Realizaci na daném místě, i nad už otevřeným oknem. */
export function openArea(at: AreaAt) {
  opened += 1;
  const window = { n: opened, at };
  useNavStore.setState((s) => ({
    areas: { ...s.areas, [at.kind]: window },
  }));
}
export const closeArea = (kind: AreaAt['kind']) =>
  useNavStore.setState((s) => ({ areas: { ...s.areas, [kind]: null } }));

/** Z okna do výkresu; lišta nad výkresem pak vede zpět na `back`. */
export function showFromArea(
  selection: Selection,
  floorId: Id,
  points: readonly { x: number; y: number }[],
  back: AreaAt,
) {
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
  const s = useProjectStore.getState();
  s.setMainView('plan');
  s.setHome(null);
  s.setFloor(floorId);
  s.setTool('select');
  s.select(selection);
  if (points.length) s.requestFocus([...points]);
  useNavStore.setState({ fromView: null, backTo: back });
}
export function returnToArea() {
  const { backTo } = useNavStore.getState();
  useNavStore.setState({ backTo: null });
  if (backTo) openArea(backTo);
}

/** 3D náhled podlaží; vybranou stěnu zvýrazní, u prvku ukáže podrobnosti. */
export function openModel3() {
  const { floorId, selection: s, project: p } = useProjectStore.getState();
  if (!floorId) return;
  const focus = s?.kind === 'opening' ? (p.openings[s.id]?.wallId ?? null) : (s?.id ?? null);
  useNavStore.setState({ model3: { floorId, focus } });
}

/** Posun a měřítko výkresu; zapisuje je editor. */
export const planCamera: { current: View | null } = { current: null };

/** Přechod do modulu s cestou zpět do výkresu; používají ho odkazy výběru i Kontroly. */
export function goTo(
  view: MainView,
  target: string | null,
  {
    panel,
    every,
  }: {
    panel?: { id: Id; device: Id | null; sub: PanelSub };
    /** Zrušit filtr profese, který by hledaný řádek mohl skrýt; návrat ho obnoví. */
    every?: boolean;
  } = {},
) {
  const s = useProjectStore.getState();
  // z navazujícího modulu dál se vrací pořád do výkresu, ze kterého cesta začala
  const keep = s.mainView !== 'plan' && useNavStore.getState().origin;
  useNavStore.setState({
    target,
    origin: keep || {
      project: s.project.id,
      floorId: s.floorId,
      selection: s.selection,
      multi: s.multi,
      settings: s.settings,
      camera: planCamera.current,
    },
  });
  if (panel) {
    s.setPanelViewId(panel.id);
    s.setPanelSelection(panel.device);
    s.setPanelSub(panel.sub);
  }
  if (view === 'rack' && target) {
    // rovnou port switche (jinak patch panelu), do kterého prvek vede
    const l = Object.values(s.project.portLinks).find((x) => x.deviceId === target);
    if (l?.switchDeviceId) selectRack(l.switchDeviceId, l.switchPort);
    else if (l) selectRack(l.rackDeviceId, l.rackPort);
    else if (s.project.rackDevices[target as Id]) selectRack(target as Id);
  }
  s.setMainView(view);
  if (every && useProjectStore.getState().mainView === view) {
    s.updateSettings({ discipline: 'all' });
    if (view === 'cables') useNavStore.setState({ cables: ALL_CABLES });
  }
}

/** Ukáže objekt ve výkresu; lišta nad výkresem pak vede zpět do pohledu na `target`. */
export function showInPlan(selection: NonNullable<Selection>, target: string, points: PathPoint[]) {
  const s = useProjectStore.getState();
  const d = s.project.devices[selection.id];
  const floorId = points[0]?.floorId ?? d?.floorId;
  if (!floorId || !selectionExists(s.project, selection)) return;
  const fromView = { view: s.mainView, target, discipline: s.settings.discipline };
  s.setMainView('plan');
  s.setTool('select');
  s.setFloor(floorId);
  if (selection.kind === 'cable') {
    const { linkLayer } = s.settings;
    const power = selection.cable === 'power' || selection.cable === 'signal';
    // vypnutá vrstva by vybraný kabel skryla
    if (linkLayer !== 'all' && (linkLayer !== 'power' || !power))
      s.updateSettings({ linkLayer: 'all' });
  }
  s.select(selection);
  const here = points.filter((q) => q.floorId === floorId);
  if (here.length) s.requestFocus(here);
  useNavStore.setState({ fromView, backTo: null });
}

/** Jeden prvek ve výkresu; `connect` u něj rovnou otevře okno Připojit k. */
export function showDeviceInPlan(id: Id, target: string, connect = false) {
  const p = useProjectStore.getState().project;
  const d = p.devices[id];
  const pose = d && resolveDevice(p, d)?.pose;
  showInPlan(
    { kind: 'device', id },
    target,
    pose ? [{ floorId: d.floorId, x: pose.x, y: pose.y, zMm: 0 }] : [],
  );
  if (connect && d) useProjectStore.getState().setConnectFor(id);
}

/** Ukáže řádek v otevřeném pohledu, i když se na něj ukazovalo naposledy. */
export function showRow(target: string) {
  useNavStore.setState({ target: null });
  requestAnimationFrame(() => useNavStore.setState({ target }));
}

/** Všechny prvky obvodu na podlaží prvního z nich, najednou vybrané. */
export function showCircuitInPlan(panelDeviceId: Id, deviceIds: readonly Id[]) {
  const p = useProjectStore.getState().project;
  const first = deviceIds.map((id) => p.devices[id]).find((d) => d);
  if (!first) return;
  const here = deviceIds.filter((id) => p.devices[id]?.floorId === first.floorId);
  const points = here.flatMap((id) => {
    const pose = resolveDevice(p, p.devices[id]!)?.pose;
    return pose ? [{ floorId: first.floorId, x: pose.x, y: pose.y, zMm: 0 }] : [];
  });
  showInPlan({ kind: 'device', id: first.id }, panelDeviceId, points);
  if (here.length > 1) useProjectStore.setState({ multi: here, selection: null });
}

/** Zpět do pohledu, ze kterého `showInPlan` přešlo, se stejným filtrem a řádkem. */
export function returnToView() {
  const { fromView } = useNavStore.getState();
  if (!fromView) return;
  const s = useProjectStore.getState();
  s.setMainView(fromView.view);
  if (useProjectStore.getState().mainView !== fromView.view) return;
  s.updateSettings({ discipline: fromView.discipline });
  useNavStore.setState({ target: fromView.target });
}

/** Nakreslit trasu: stejný postup z každého pohledu; `at` přiblíží prvek bez trasy. */
export function drawRoute(at?: Id) {
  const s = useProjectStore.getState();
  const d = at && s.project.devices[at];
  s.setMainView('plan');
  if (d) s.setFloor(d.floorId);
  s.updateSettings({ routeTargetId: null });
  s.setTool('route');
  const pos = d && resolveDevice(s.project, d)?.pose;
  if (pos) s.requestFocus([{ x: pos.x, y: pos.y }]);
}

export function openRelated(r: Related) {
  switch (r.kind) {
    case 'lighting':
      return useNavStore.setState({ lighting: r });
    case 'panel':
      return goTo('panel', null, { panel: { id: r.panelId, device: null, sub: 'front' } });
    case 'circuit':
      return goTo('panel', r.panelDeviceId, {
        panel: { id: r.panelId, device: r.panelDeviceId, sub: 'circuits' },
      });
    case 'cables':
      return goTo('cables', r.cable ? `${r.deviceId}#${r.cable}` : r.deviceId, { every: true });
    case 'knx':
      return goTo('knx', r.deviceId);
    case 'port':
      return goTo('rack', r.deviceId);
  }
}

/** Vrátí výkres, jak byl před přechodem. Projekt ani historii nemění. */
export function returnToPlan() {
  const { origin } = useNavStore.getState();
  const s = useProjectStore.getState();
  let gone = false;
  if (origin && origin.project === s.project.id) {
    const { floorId, selection } = origin;
    if (floorId && s.project.floors[floorId]) s.setFloor(floorId);
    const exists = selection && selectionExists(s.project, selection);
    gone = !!selection && !exists;
    useProjectStore.setState({
      selection: exists ? selection : null,
      multi: origin.multi.filter((id) => s.project.devices[id]),
    });
    if (origin.camera && floorId === useProjectStore.getState().floorId)
      useNavStore.setState((n) => ({
        camera: { n: (n.camera?.n ?? 0) + 1, view: origin.camera! },
      }));
  }
  useNavStore.setState({ gone });
  s.setMainView('plan');
}

// Návrat jinou cestou (lišta, nález) místo opustí; jen vrátí filtr, který přechod změnil.
useProjectStore.subscribe((s, before) => {
  if (s.project.id !== before.project.id)
    useNavStore.setState({
      fromView: null,
      backTo: null,
      cables: ALL_CABLES,
      rack: NO_RACK,
      budget: ALL_ITEMS,
    });
  else if (s.mainView !== 'plan' && before.mainView === 'plan')
    useNavStore.setState({ fromView: null, backTo: null });
  const { origin, target } = useNavStore.getState();
  if (!origin) {
    // řádek patří pohledu, který se opouští
    if (target && s.mainView !== before.mainView) useNavStore.setState({ target: null });
    return;
  }
  const back = s.mainView === 'plan' && before.mainView !== 'plan';
  if (!back && s.project.id === origin.project) return;
  useNavStore.setState({ origin: null, target: null });
  if (back && s.settings.discipline !== origin.settings.discipline)
    s.updateSettings({ discipline: origin.settings.discipline });
});
