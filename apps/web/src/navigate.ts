import { type CableKind, type Id, type PathPoint, type Project, isPipe } from '@ed/core';
import {
  type CablePath,
  type FoundationPart,
  type SearchObject,
  objectPoints,
  outputUsage,
  traceToPanel,
} from '@ed/electrical';
import { catalogGroupOf } from './catalog-groups';
import { resolveDevice, roomChoices, roomFinder, wallRoomIds } from '@ed/geometry';
import { serviceReport } from '@ed/services';
import { disciplineOf } from '@ed/lowvoltage';
import type { CatalogItem } from '@ed/catalog';
import type { TFunction } from 'i18next';
import { create } from 'zustand';
import type { BudgetTab } from './budgetView';
import type { Place } from './editor/PlaceFields';
import type { View } from './editor/view';
import {
  type HomeView,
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
  | { kind: 'port'; deviceId: Id; rackDeviceId: Id }
  /** Potrubí nebo uzemnění přes všechny úrovně až do základů. */
  | { kind: 'trace'; edgeId: Id };

export type ItemOf = (code: string) => CatalogItem | null | undefined;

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
  if (s.kind === 'routeEdge') {
    const r = p.routes[p.routeEdges[s.id]?.routeId ?? ('' as Id)];
    return r && isPipe(r.discipline) ? [{ kind: 'trace', edgeId: s.id }] : [];
  }
  if (s.kind === 'unit') {
    const ports = serviceReport(p).ports.filter((x) => x.unitId === s.id && x.nodeId);
    // u WC a umyvadla se jde za odpadem
    const node = (ports.find((x) => x.medium === 'sewage') ?? ports[0])?.nodeId;
    const e = node && Object.values(p.routeEdges).find((x) => x.a === node || x.b === node);
    return e ? [{ kind: 'trace', edgeId: e.id }] : [];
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

/** Název odkazu; víc místností u jedné stěny rozliší jejich jménem. */
export function relatedLabel(t: TFunction, p: Project, r: Related, all: readonly Related[]) {
  if (r.kind === 'lighting' && all.filter((l) => l.kind === 'lighting').length > 1)
    return t('related.lightingOf', {
      room: roomChoices(p, t('room.unnamed'), r.floorId).find((x) => x.id === r.roomId)?.label,
    });
  if (r.kind === 'circuit')
    return t('related.circuit', { label: p.panelDevices[r.panelDeviceId]?.label ?? '' });
  if (r.kind === 'panel') return t('related.panel', { label: p.panels[r.panelId]?.label ?? '' });
  if (r.kind === 'port')
    return t('related.port', { label: p.rackDevices[r.rackDeviceId]?.label ?? '' });
  return t(`related.${r.kind}`);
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

/** Místo před skokem na objekt z hledání. */
interface FoundFrom {
  kind: 'search';
  origin: Origin;
  view: MainView;
  home: HomeView | null;
  /** Cesta do výkresu, kterou modul nabízel. */
  before: Origin | null;
}

/** Filtr kabelové tabulky a rozbalený kabel; vydrží přechod do výkresu a zpět. */
interface CableFilter {
  circuit: string | null;
  path: CablePath | null;
  /** Rozbalený kabel (`cableKey`). */
  open: string | null;
}
/** Výběr v racku a filtr slaboproudých prvků; vydrží přechod jinam a zpět. */
export const NETWORK_TABS = [
  'overview',
  'links',
  'rack',
  'ports',
  'endpoints',
  'wifi',
  'vlan',
  'docs',
] as const;
export type NetworkTab = (typeof NETWORK_TABS)[number];
interface RackNav {
  tab: NetworkTab;
  device: Id | null;
  /** Port přístroje `device`, od 0. */
  port: number | null;
  query: string;
  state: EndpointState;
}
export const ENDPOINT_STATES = ['all', 'unlinked', 'issue'] as const;
export type EndpointState = (typeof ENDPOINT_STATES)[number];
/** Oddíly v Obvodech, na které jde přejít jako na řádek (`data-entity`). */
export const CABLE_TABLE = 'section:cables';
export const CABLE_SIZING = 'section:sizing';
const NO_RACK: RackNav = { tab: 'overview', device: null, port: null, query: '', state: 'all' };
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
  /** Stránka Řízení: naposledy vyžádaná část. null = ještě se neotevřela. */
  sitePage: { n: number; at: AreaAt } | null;
  /** Část, kterou stránka Řízení právě ukazuje. */
  siteTab: SiteTab | null;
  /** Okno nebo místo, ze kterého se přešlo do výkresu či k nalezenému objektu. */
  backTo: AreaAt | FoundFrom | null;
  /** Okno otevřené z lišty nad výkresem. */
  dialog:
    | 'services'
    | 'finishes'
    | 'roof'
    | 'constructions'
    | 'stairs'
    | 'heat'
    | 'energy'
    | 'drawing'
    | null;
  /** Otevřené Nastavení podlaží vedle výkresu. */
  floorSettings: boolean;
  /** Otevřený 3D náhled a objekt, který v něm má být vidět. */
  model3: { floorId: Id; focus: Id | null } | null;
  /** Část základů, kterou má pracovní plocha po otevření ukázat. */
  foundationPart: FoundationPart | null;
  /** Úsek trasy, který má pracovní plocha začít sledovat. */
  foundationTrace: Id | null;
}

/** Ceny, které má soupis ukázat. */
export const PRICE_FILTERS = ['all', 'missing', 'own', 'old'] as const;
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
  sitePage: null,
  siteTab: null,
  backTo: null,
  dialog: null,
  floorSettings: false,
  model3: null,
  foundationPart: null,
  foundationTrace: null,
}));

export const filterCables = (patch: Partial<CableFilter>) =>
  useNavStore.setState((s) => ({ cables: { ...s.cables, ...patch } }));

export const showNetworkTab = (tab: NetworkTab) =>
  useNavStore.setState((s) => ({ rack: { ...s.rack, tab } }));

export const openRackPorts = (device: Id, port: number | null = null) =>
  useNavStore.setState((s) => ({ rack: { ...s.rack, device, port, tab: 'ports' } }));
export const filterEndpoints = (patch: Partial<Pick<RackNav, 'query' | 'state'>>) =>
  useNavStore.setState((s) => ({ rack: { ...s.rack, ...patch } }));

/** Vybere přístroj v racku, případně i jeho port (od 0). */
export const selectRack = (device: Id | null, port: number | null = null) =>
  useNavStore.setState((s) => ({
    rack: {
      ...s.rack,
      device,
      port,
      tab: device ? (port === null ? 'rack' : 'ports') : s.rack.tab,
    },
  }));

/** Místo v Rozpočtu: část, rozsah, položka nebo doklad. */
export interface BudgetAt {
  kind: 'budget';
  tab: BudgetTab;
  scope: string;
  entityId?: Id | undefined;
  /** Klíč řádku výkazu, který má být vidět. */
  item?: string | undefined;
  invoiceId?: Id | undefined;
  /** Otevřít jako okno nad výkresem, ne jako část stránky Řízení. */
  modal?: boolean;
}
/** Část stránky Řízení stavby. */
export const SITE_TABS = [
  'overview',
  'tenders',
  'contracts',
  'contacts',
  'stages',
  'budget',
  'costs',
  'entries',
  'photos',
  'inspections',
  'defects',
  'care',
  'labels',
] as const;
export type SiteTab = (typeof SITE_TABS)[number];
/** Místo v Řízení stavby. */
export interface SiteAt {
  kind: 'site';
  tab?: SiteTab | undefined;
  entryId?: Id | undefined;
  /** Založit vadu na tomto místě. */
  defect?: Place | undefined;
}
export type AreaAt = BudgetAt | SiteAt;
export const filterBudget = (patch: Partial<BudgetNav>) =>
  useNavStore.setState((s) => ({ budget: { ...s.budget, ...patch } }));

let opened = 0;
/** Otevře část Řízení stavby na stránce; z otevřeného okna Rozpočtu nebo záznamů nad ním. */
export function openArea(at: AreaAt) {
  opened += 1;
  const window = { n: opened, at };
  const over = document.querySelector('dialog[open]:is(.budget, .site-diary)');
  if (!(at.kind === 'budget' ? at.modal || over : at.entryId && over)) {
    useNavStore.setState({ sitePage: { n: opened, at } });
    useProjectStore.getState().setMainView('site');
    return;
  }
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
/** Z okna na část základů v jejich pracovní ploše. */
export function showFoundationPart(part: FoundationPart, back: AreaAt) {
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
  const s = useProjectStore.getState();
  s.setMainView('foundation');
  s.setHome(null);
  useNavStore.setState({ foundationPart: part, origin: null, fromView: null, backTo: back });
}
export function returnToArea() {
  const { backTo } = useNavStore.getState();
  useNavStore.setState({ backTo: null });
  if (backTo?.kind === 'search') returnFromFound(backTo);
  else if (backTo) openArea(backTo);
}

/** Model osvětlení z lišty: místnost podle výběru, bez výběru první na podlaží. */
export function openLighting() {
  const { project: p, selection: s, floorId } = useProjectStore.getState();
  if (!floorId) return;
  const find = roomFinder(p);
  const device = s?.kind === 'device' || s?.kind === 'cable' ? s.id : null;
  const opening = s?.kind === 'opening' ? p.openings[s.id] : undefined;
  const wallId = s?.kind === 'wall' ? s.id : opening?.wallId;
  const roomId =
    s?.kind === 'room'
      ? s.id
      : device
        ? find(device)
        : s?.kind === 'assembly'
          ? ((p.assemblies[s.id]?.members ?? []).map(find).find((id) => id) ?? null)
          : wallId
            ? (wallRoomIds(p, wallId, opening?.offsetMm)[0] ?? null)
            : null;
  useNavStore.getState().setLighting({ kind: 'lighting', floorId, roomId, deviceId: device });
}

/** 3D náhled podlaží; vybranou stěnu zvýrazní, u prvku ukáže podrobnosti. */
export function openModel3() {
  const { floorId, selection } = useProjectStore.getState();
  if (floorId) useNavStore.setState({ model3: { floorId, focus: selection?.id ?? null } });
}

/** Posun a měřítko výkresu; zapisuje je editor. */
export const planCamera: { current: View | null } = { current: null };

const here = (): Origin => {
  const s = useProjectStore.getState();
  return {
    project: s.project.id,
    floorId: s.floorId,
    selection: s.selection,
    multi: s.multi,
    settings: s.settings,
    camera: planCamera.current,
  };
};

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
    origin: keep || here(),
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
    else if (s.project.racks[target as Id]) showNetworkTab('rack');
  }
  s.setMainView(view);
  if (every && useProjectStore.getState().mainView === view) {
    s.updateSettings({ discipline: 'all' });
    if (view === 'circuits') useNavStore.setState({ cables: ALL_CABLES });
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
  s.updateSettings({ routeTargetId: null, routePipe: null });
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
      return goTo('circuits', r.cable ? `${r.deviceId}#${r.cable}` : r.deviceId, { every: true });
    case 'knx':
      return goTo('knx', r.deviceId);
    case 'port':
      return goTo('rack', r.deviceId);
    case 'trace':
      goTo('foundation', null);
      return useNavStore.setState({ foundationTrace: r.edgeId });
  }
}

/** Obnoví podlaží, výběr a výřez výkresu. true = vybraný objekt už v projektu není. */
function restore({ floorId, selection, multi, camera }: Origin): boolean {
  const s = useProjectStore.getState();
  if (floorId && s.project.floors[floorId]) s.setFloor(floorId);
  const exists = selection && selectionExists(s.project, selection);
  useProjectStore.setState({
    selection: exists ? selection : null,
    multi: multi.filter((id) => s.project.devices[id]),
  });
  if (camera && floorId === useProjectStore.getState().floorId)
    useNavStore.setState((n) => ({ camera: { n: (n.camera?.n ?? 0) + 1, view: camera } }));
  return !!selection && !exists;
}

/**
 * Přejde na objekt z hledání a zapamatuje si, odkud. false = objekt už v projektu není nebo
 * přechod čeká na rozhodnutí o návrhu.
 */
export function openFound(
  { kind, id, part }: Pick<SearchObject, 'kind' | 'id' | 'part'>,
  itemOf: ItemOf,
) {
  const s = useProjectStore.getState();
  const p = s.project;
  const from: FoundFrom = {
    kind: 'search',
    origin: here(),
    view: s.mainView,
    home: s.home,
    before: useNavStore.getState().origin,
  };
  const inPanel = p.panelDevices[id];
  const go = (view: MainView, target: string | null, more?: Parameters<typeof goTo>[2]) => {
    // na stejný řádek podruhé: goTo by v otevřeném pohledu nic nezměnilo
    const again = s.mainView === view && useNavStore.getState().target === target;
    goTo(view, target, more);
    if (again && target) showRow(target);
    return useProjectStore.getState().mainView === view;
  };
  const jump = () => {
    switch (kind) {
      case 'panel':
        return !!p.panels[id] && go('panel', null, { panel: { id, device: null, sub: 'front' } });
      case 'circuit': {
        if (!inPanel) return false;
        // obvod má řádek v tabulce, ostatní přístroje jen místo v čele
        const row =
          ['breaker', 'rcbo', 'knxActuator'].includes(inPanel.kind) && outputUsage(p, id).length;
        const sub = row ? 'circuits' : 'front';
        return go('panel', id, { panel: { id: inPanel.panelId, device: id, sub } });
      }
      case 'rack':
        return !!p.racks[id] && go('rack', id);
      case 'rackDevice':
        return !!p.rackDevices[id] && go('rack', id);
      case 'address':
        return !!p.groupAddresses[id] && go('knx', `ga:${id}`);
      case 'cable':
        return !!p.devices[id] && go('circuits', id, { every: true });
      case 'foundation': {
        if (!part) return false;
        const view = part.kind === 'earthing' ? 'earthing' : 'foundation';
        if (!go(view, null)) return false;
        useNavStore.setState({ foundationPart: part });
        return true;
      }
      default:
        return foundInPlan({ kind, id }, itemOf);
    }
  };
  const done = jump();
  if (done) useNavStore.setState({ backTo: from });
  return done;
}

function foundInPlan(
  selection: { kind: 'room' | 'wall' | 'opening' | 'device' | 'unit'; id: Id },
  itemOf: ItemOf,
) {
  const { kind, id } = selection;
  const s = useProjectStore.getState();
  const p = s.project;
  if (!selectionExists(p, selection)) return false;
  const floorId =
    kind === 'opening' ? p.walls[p.openings[id]!.wallId]?.floorId : p[`${kind}s`][id]?.floorId;
  if (!floorId) return false;
  s.setMainView('plan');
  s.setFloor(floorId);
  s.setTool('select');
  const item = kind === 'device' ? itemOf(p.devices[id]!.catalogCode) : null;
  if (item) {
    // skrytá skupina nebo jiná profese by nalezený prvek neukázala
    const group = catalogGroupOf(item);
    const { hiddenGroups, discipline } = s.settings;
    s.updateSettings({
      hiddenGroups: hiddenGroups.filter((g) => g !== group),
      discipline:
        discipline === 'all' || disciplineOf(item.category) === discipline ? discipline : 'all',
    });
  }
  s.select(selection);
  const points = objectPoints(p, kind, id);
  if (points.length) s.requestFocus(points);
  return true;
}

function returnFromFound({ origin, view, home, before }: FoundFrom) {
  const s = useProjectStore.getState();
  if (origin.project !== s.project.id) return;
  s.setMainView(view);
  const gone = restore(origin);
  const { hiddenGroups, discipline } = origin.settings;
  s.updateSettings({ hiddenGroups, discipline });
  s.setHome(home);
  useNavStore.setState({ gone, origin: before });
}

/** Vrátí výkres, jak byl před přechodem. Projekt ani historii nemění. */
export function returnToPlan() {
  const { origin } = useNavStore.getState();
  const s = useProjectStore.getState();
  const gone = !!origin && origin.project === s.project.id && restore(origin);
  useNavStore.setState({ gone });
  s.setMainView('plan');
}

// Návrat jinou cestou (lišta, nález) místo opustí; jen vrátí filtr, který přechod změnil.
useProjectStore.subscribe((s, before) => {
  const model = useNavStore.getState().model3;
  if (model && s.project !== before.project) {
    const p = s.project,
      id = model.focus;
    if (p.id !== before.project.id || !p.floors[model.floorId])
      useNavStore.setState({ model3: null });
    else if (id) {
      const floor =
        p.walls[id]?.floorId ??
        p.devices[id]?.floorId ??
        p.walls[p.openings[id]?.wallId as Id]?.floorId ??
        p.roofs?.find((r) => r.id === id)?.floorId;
      if (floor !== model.floorId) useNavStore.setState({ model3: { ...model, focus: null } });
    }
  }
  if (s.project.id !== before.project.id)
    useNavStore.setState({
      fromView: null,
      backTo: null,
      sitePage: null,
      cables: ALL_CABLES,
      rack: NO_RACK,
      budget: ALL_ITEMS,
    });
  // cesta zpět platí, dokud uživatel neodejde jinam
  else if (s.mainView !== before.mainView) useNavStore.setState({ fromView: null, backTo: null });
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
