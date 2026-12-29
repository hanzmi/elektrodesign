import {
  Divider,
  Menu,
  MenuDivider,
  MenuItem,
  MenuItemCheckbox,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Radio,
  RadioGroup,
  Switch,
  ToggleButton,
  Button,
  Tooltip,
} from '@fluentui/react-components';
import {
  ArrowRoutingRegular,
  ArrowUploadRegular,
  BranchForkRegular,
  ClipboardTaskListLtrRegular,
  CursorRegular,
  DocumentAddRegular,
  DocumentPdfRegular,
  DoorRegular,
  DrawShapeRegular,
  DropRegular,
  FlashRegular,
  EyeRegular,
  GridRegular,
  PlugConnectedRegular,
  RectangleLandscapeRegular,
  SaveRegular,
  ShieldRegular,
  SparkleRegular,
  TableRegular,
  TemperatureRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { DcBars, useDcBalance } from './editor/DcBars';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NumberField } from './editor/fields';
import {
  OPENING_KINDS,
  TOOL_LAYINGS,
  WALL_TYPES,
  hasRibbonGallery,
  layingThumb,
  openingThumb,
  wallThumb,
} from './editor/ToolCatalog';
import { runFunction } from './functions';
import { drawRoute, useNavStore } from './navigate';
import { useCatalog } from './catalog';
import { CATALOG_GROUPS, catalogGroupOf } from './catalog-groups';
import { HOME_VIEWS, type MainView, type Tool, useProjectStore } from './store';
import { BuildingPreview } from './editor/BuildingPreview';
import { Lighting } from './editor/LightingButton';
import { RoomBudget } from './editor/RoomBudgetButton';
import { SiteDiary } from './editor/SiteDiary';
import { LazyPart } from './editor/LazyPart';
import { useLayoutStore } from './layout';
import { Action, Switcher } from './ui/controls';

/** Výkres podlaží (M8b) se načítá líně. */
// Připojený hned po startu: trvalý odkaz se musí obnovit i bez otevření dialogu.
const LiveMcp = lazy(() => import('./LiveMcp').then((m) => ({ default: m.LiveMcp })));
const FloorDrawingDialog = lazy(() =>
  import('./export/FloorDrawingDialog').then((m) => ({ default: m.FloorDrawingDialog })),
);
const EnergyDialog = lazy(() =>
  import('./editor/EnergyDialog').then((m) => ({ default: m.EnergyDialog })),
);
const EarthingDialog = lazy(() =>
  import('./editor/EarthingDialog').then((m) => ({ default: m.EarthingDialog })),
);
const HeatDialog = lazy(() =>
  import('./editor/HeatDialog').then((m) => ({ default: m.HeatDialog })),
);
const ServicesDialog = lazy(() =>
  import('./editor/ServicesDialog').then((m) => ({ default: m.ServicesDialog })),
);

/** Zdroje malého napětí na záložce Elektro; při kreslení tras místo potřebuje jejich galerie. */
function DcRibbon() {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const balance = useDcBalance();
  if (tool === 'route' || tool === 'riser' || balance.voltages.length === 0) return null;
  return (
    <>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('dc.title')}>
        <DcBars compact />
      </Group>
    </>
  );
}

/** Skupina nástrojů; název čte čtečka, viditelný je jen v nabídce Zobrazení. */
function Group(props: {
  label: string;
  children: ReactNode;
  toolbar?: boolean;
  caption?: boolean;
}) {
  return (
    <div className="ribbon-group" role="group" aria-label={props.label}>
      {props.caption && <div className="ribbon-caption">{props.label}</div>}
      <div className="ribbon-items" role={props.toolbar ? 'toolbar' : undefined}>
        {props.children}
      </div>
    </div>
  );
}

/** Tlačítko nástrojů: ikona a popisek vedle sebe. */
function Big(props: {
  icon: ReactElement;
  label: string;
  onClick: () => void;
  hint?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const b = (
    <Button
      appearance="subtle"
      className="ribbon-btn"
      icon={props.icon}
      onClick={props.onClick}
      disabled={props.disabled ?? false}
      {...(props.testId ? { 'data-testid': props.testId } : {})}
    >
      {props.label}
    </Button>
  );
  return props.hint ? (
    <Tooltip content={props.hint} relationship="description" positioning="below" withArrow>
      {b}
    </Tooltip>
  ) : (
    b
  );
}

const TOOL_ICONS: Partial<Record<Tool, ReactElement>> = {
  wall: <DrawShapeRegular />,
  opening: <DoorRegular />,
  equipment: <GridRegular />,
  protect: <ShieldRegular />,
  room: <RectangleLandscapeRegular />,
  device: <PlugConnectedRegular />,
  route: <ArrowRoutingRegular />,
  riser: <ArrowUploadRegular />,
  service: <DropRegular />,
};
const TOOL_KEYS: Partial<Record<Tool, string>> = {
  wall: 'W',
  opening: 'O',
  room: 'R',
  device: 'P',
  route: 'T',
  riser: 'S',
};

/** Přepínač nástroje: opětovný klik ho vypne (pak se vybírá). */
function ToolButton(props: { id: Tool; alsoOn?: Tool[] }) {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const setTool = useProjectStore((s) => s.setTool);
  const key = TOOL_KEYS[props.id];
  const on = tool === props.id || (props.alsoOn?.includes(tool) ?? false);
  return (
    <Tooltip
      content={key ? `${t(`tool.${props.id}`)} (${key})` : t(`tool.${props.id}`)}
      relationship="description"
      positioning="below"
      withArrow
    >
      <ToggleButton
        appearance="subtle"
        className="ribbon-btn tool"
        icon={TOOL_ICONS[props.id] ?? null}
        checked={on}
        {...(key ? { 'aria-keyshortcuts': key } : {})}
        onClick={() => setTool(on ? 'select' : props.id)}
      >
        {t(`tool.${props.id}`)}
      </ToggleButton>
    </Tooltip>
  );
}

/** Dlaždice galerie v ribbonu: nákres jako ve výkresu a krátký popisek (celý název v tipu). */
function GalleryItem(props: {
  thumb: ReactElement;
  label: string;
  title: string;
  pressed: boolean;
  value: string;
  /** Výchozí volba (např. typ stěny pro kreslení), i když není stisknutá. */
  current?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={props.title} relationship="description" positioning="below" withArrow>
      <ToggleButton
        appearance="subtle"
        className="ribbon-btn ribbon-gallery-item"
        data-testid="ribbon-gallery-item"
        data-value={props.value}
        data-current={props.current ?? false}
        checked={props.pressed}
        onClick={props.onClick}
        icon={
          <svg viewBox="0 0 52 52" width="36" height="36" aria-hidden>
            {props.thumb}
          </svg>
        }
      >
        {props.label}
      </ToggleButton>
    </Tooltip>
  );
}

/** Kontextová galerie na záložce Půdorys: typy stěn ke Stěně, druhy otvorů k Otvoru. */
function PlanGallery() {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const settings = useProjectStore((s) => s.settings);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const wallDrawing = useProjectStore((s) => s.wallDrawing);
  const setWallDrawing = useProjectStore((s) => s.setWallDrawing);
  const placing = useProjectStore((s) => s.placementTool);
  if (tool === 'wall') {
    return (
      <>
        <Divider vertical className="ribbon-sep" />
        <Group label={t('wall.type')}>
          {WALL_TYPES.map((v) => (
            <GalleryItem
              key={v}
              value={v}
              thumb={wallThumb(v)}
              label={t(`wallType.${v}`)}
              title={t(`wallType.${v}`)}
              // stisknutý jen při kreslení; klik na typ stěny teprve zapne kreslení
              pressed={wallDrawing && settings.wallType === v}
              current={settings.wallType === v}
              onClick={() => {
                updateSettings({ wallType: v });
                setWallDrawing(true);
              }}
            />
          ))}
        </Group>
        {wallDrawing && (
          <>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.wallSize')}>
              <div className="ribbon-fields">
                <NumberField
                  label={t('wall.defaultThickness')}
                  value={settings.wallThicknessMm}
                  onCommit={(v) => updateSettings({ wallThicknessMm: v })}
                />
              </div>
            </Group>
          </>
        )}
      </>
    );
  }
  if (tool === 'opening') {
    return (
      <>
        <Divider vertical className="ribbon-sep" />
        <Group label={t('opening.kind')}>
          {OPENING_KINDS.map((v) => (
            <GalleryItem
              key={v}
              value={v}
              thumb={openingThumb(v)}
              label={t(`openingKindShort.${v}`)}
              title={t(`openingKind.${v}`)}
              pressed={placing === 'opening' && settings.openingKind === v}
              onClick={() => {
                updateSettings({ openingKind: v });
                useProjectStore.setState({ placementTool: 'opening', selection: null });
              }}
            />
          ))}
        </Group>
      </>
    );
  }
  return null;
}

/**
 * Podmenu Trasy na záložce Elektro: uložení trasy a Stoupačka.
 * Zůstane vidět i se zapnutou Stoupačkou, aby šla vypnout.
 */
function RouteGallery() {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const laying = useProjectStore((s) => s.settings.routeLaying);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const setTool = useProjectStore((s) => s.setTool);
  if (tool !== 'route' && tool !== 'riser') return null;
  return (
    <>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('route.laying')}>
        {TOOL_LAYINGS.map((v) => (
          <GalleryItem
            key={v}
            value={v}
            thumb={layingThumb(v)}
            label={t(`laying.${v}`)}
            title={t(`laying.${v}`)}
            pressed={tool === 'route' && laying === v}
            onClick={() => {
              updateSettings({ routeLaying: v });
              if (tool !== 'route') setTool('route');
            }}
          />
        ))}
      </Group>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('ribbon.routeMore')} toolbar>
        <ToolButton id="riser" />
      </Group>
    </>
  );
}

/** Otevře nebo zavře návrh zapojení (z jiného pohledu nejdřív přejde na výkres). */
function ProposalButton() {
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.proposalOpen);
  const setOpen = useProjectStore((s) => s.setProposalOpen);
  return (
    <ToggleButton
      appearance="subtle"
      className="ribbon-btn"
      icon={<SparkleRegular />}
      checked={open}
      data-testid="proposal-open"
      title={t('proposal.hint')}
      onClick={() => setOpen(!open)}
    >
      {t('proposal.open')}
    </ToggleButton>
  );
}

/** Otevře nebo zavře návrh kabelových tras zásuvkových obvodů. */
function AutoRouteButton() {
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.autoRouteOpen);
  const setOpen = useProjectStore((s) => s.setAutoRouteOpen);
  return (
    <ToggleButton
      appearance="subtle"
      className="ribbon-btn"
      icon={<BranchForkRegular />}
      checked={open}
      data-testid="auto-route-open"
      title={t('autoRoute.hint')}
      onClick={() => setOpen(!open)}
    >
      {t('autoRoute.open')}
    </ToggleButton>
  );
}

/** Tři kroky zapojení, stejné ve všech pohledech oblasti: pokračují na výkresu. */
function ViewActions(props: { view: MainView }) {
  const { t } = useTranslation();
  if (!AREA_VIEWS.wiring.includes(props.view)) return null;
  return (
    <>
      <Group label={t(`view.${props.view}`)}>
        <ProposalButton />
        <AutoRouteButton />
        <Big
          icon={<ArrowRoutingRegular />}
          label={t('guide.route')}
          hint={t('guide.routeHint')}
          testId="view-draw-route"
          onClick={() => drawRoute()}
        />
      </Group>
    </>
  );
}

type Area = 'plan' | 'wiring' | 'panels' | 'network';
/** Pohledy oblastí podle schválené mapy (docs/ux/UX-01b.md). */
const AREA_VIEWS: Record<Area, MainView[]> = {
  plan: ['plan'],
  wiring: ['topology', 'circuits', 'cables', 'knx'],
  panels: ['panel'],
  network: ['rack', 'alarm'],
};
const AREAS = Object.keys(AREA_VIEWS) as Area[];
const areaOf = (v: MainView) => AREAS.find((a) => AREA_VIEWS[a].includes(v))!;

export interface FileActions {
  onSave: () => void;
  onBom: () => void;
}

/**
 * Ribbon ve stylu Microsoft 365 (Fluent 2): záložky nahoře, pod nimi skupiny velkých tlačítek
 * s ikonami. Domů = soubor, kreslení, elektro, návrh; Zobrazení = co se kreslí a přichytávání.
 */
/** Které skupiny prvků půdorys kreslí; nabízí jen skupiny, které v projektu jsou. */
function HiddenGroupsMenu() {
  const { t } = useTranslation();
  const { project, settings, updateSettings } = useProjectStore();
  const { byCode } = useCatalog();
  const hidden = settings.hiddenGroups;
  const used = new Map<string, number>();
  for (const d of Object.values(project.devices)) {
    const item = byCode.get(d.catalogCode);
    if (item) used.set(catalogGroupOf(item), (used.get(catalogGroupOf(item)) ?? 0) + 1);
  }
  const groups = CATALOG_GROUPS.filter((g) => used.has(g.id) || hidden.includes(g.id));
  const off = groups.filter((g) => hidden.includes(g.id)).length;
  return (
    <Menu
      persistOnItemClick
      checkedValues={{ groups: groups.filter((g) => !hidden.includes(g.id)).map((g) => g.id) }}
      onCheckedValueChange={(_, d) =>
        updateSettings({
          hiddenGroups: groups.filter((g) => !d.checkedItems.includes(g.id)).map((g) => g.id),
        })
      }
    >
      <MenuTrigger disableButtonEnhancement>
        <Button data-testid="hidden-groups" disabled={groups.length === 0}>
          {off > 0 ? t('ribbon.groupsHidden', { count: off }) : t('ribbon.groupsAll')}
        </Button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {groups.map((g) => (
            <MenuItemCheckbox
              key={g.id}
              name="groups"
              value={g.id}
              data-testid={`show-group-${g.id}`}
            >
              {t(`catalog.group.${g.id}`)} ({used.get(g.id) ?? 0})
            </MenuItemCheckbox>
          ))}
          <MenuDivider />
          <MenuItem
            disabled={off === 0}
            data-testid="show-all-groups"
            onClick={() => updateSettings({ hiddenGroups: [] })}
          >
            {t('ribbon.groupsShowAll')}
          </MenuItem>
          <MenuItem
            disabled={off === groups.length}
            data-testid="hide-all-groups"
            onClick={() => updateSettings({ hiddenGroups: groups.map((g) => g.id) })}
          >
            {t('ribbon.groupsHideAll')}
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

type PlanView = 'plan' | 'electro';
const PLAN_VIEWS: PlanView[] = ['plan', 'electro'];
/** Pohled Výkresu, do kterého nástroj patří; zapnutý odjinud ho ukáže. */
const TOOL_VIEW: Partial<Record<Tool, PlanView>> = {
  wall: 'plan',
  opening: 'plan',
  equipment: 'plan',
  protect: 'plan',
  service: 'plan',
  room: 'plan',
  device: 'electro',
  route: 'electro',
  riser: 'electro',
};

export function Ribbon(props: {
  file: FileActions;
  simple: boolean;
  /** Přepne z jednoduchého režimu do úplného. */
  onFull: () => void;
  disabled: boolean;
  wizard: () => void;
  mcpDialog: RefObject<HTMLDialogElement | null>;
}) {
  const { t } = useTranslation();
  const { mcpDialog } = props;
  const mainView = useProjectStore((s) => s.mainView);
  const home = useProjectStore((s) => s.home);
  const setHome = useProjectStore((s) => s.setHome);
  const setExportPanel = useProjectStore((s) => s.setExportPanel);
  const panelId = useProjectStore((s) => s.panelViewId);
  const firstPanel = useProjectStore(
    (s) =>
      Object.values(s.project.panels).sort((a, b) =>
        a.label.localeCompare(b.label, 'cs', { numeric: true }),
      )[0]?.id ?? null,
  );
  const [planView, setPlanView] = useState<PlanView>('plan');
  const dialog = useNavStore((s) => s.dialog);
  const closeDialog = () => useNavStore.setState({ dialog: null });
  const tool = useProjectStore((s) => s.tool);
  // nástroj zapnutý jinde (katalog, klávesa) ukáže svou záložku
  useEffect(() => {
    const target = TOOL_VIEW[tool];
    if (!target) return;
    setHome(null);
    setPlanView(target);
  }, [tool, setHome]);
  const proposing = useProjectStore((s) => s.proposalOpen || s.autoRouteOpen);
  useEffect(() => {
    if (proposing) setPlanView('electro');
  }, [proposing]);
  const floorId = useProjectStore((s) => s.floorId);
  const setMainView = useProjectStore((s) => s.setMainView);
  const area = areaOf(mainView);
  /** Poslední pohled oblasti, aby se do ní šlo vrátit. */
  const last = useRef<Partial<Record<Area, MainView>>>({});
  useEffect(() => {
    last.current[areaOf(mainView)] = mainView;
  }, [mainView]);
  const setTool = useProjectStore((s) => s.setTool);

  const select = useProjectStore((s) => s.select);
  const openHome = () => {
    // rozkreslený tvar by pod Domů zůstal bez viditelného nástroje
    if (tool !== 'select') setTool('select');
    setExportPanel(null);
    setHome('files');
  };
  const openArea = (a: Area) => {
    setHome(null);
    if (a !== area) setMainView(last.current[a] ?? AREA_VIEWS[a][0]!);
  };
  const openPlanView = (v: PlanView) => {
    if (TOOL_VIEW[tool] && TOOL_VIEW[tool] !== v) setTool('select');
    setPlanView(v);
  };
  const windows = (
    <>
      <RoomBudget area disabled={props.disabled} />
      <SiteDiary disabled={props.disabled} />
    </>
  );
  const models = (
    <>
      <Lighting disabled={props.disabled} />
      <BuildingPreview disabled={props.disabled} />
    </>
  );
  const gallery = hasRibbonGallery(tool);
  /** Exporty jsou jen v Domů; odsud s předvybraným rozvaděčem. */
  const panelExport = (
    <Big
      icon={<DocumentPdfRegular />}
      label={t('home.panelExport')}
      onClick={() => {
        setExportPanel(panelId ?? firstPanel);
        setHome('export');
      }}
      testId="panel-export-open"
    />
  );
  const drawing = (
    <>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('ribbon.output')}>
        <Big
          icon={<DocumentPdfRegular />}
          label={t('setup.drawing')}
          onClick={() => runFunction('plan.drawing')}
          disabled={!floorId}
          testId="open-floor-pdf"
        />
      </Group>
    </>
  );
  const homeArea = (
    <button
      type="button"
      data-testid="area-home"
      disabled={props.disabled}
      {...(home && { 'aria-current': 'page' as const })}
      onClick={openHome}
    >
      {t('area.home')}
    </button>
  );
  const homeViews = HOME_VIEWS.map((v) => (
    <button
      key={v}
      type="button"
      aria-pressed={home === v}
      data-testid={`home-${v}`}
      onClick={() => setHome(v)}
    >
      {t(`home.${v}`)}
    </button>
  ));
  const mcp = (
    <dialog
      ref={mcpDialog}
      data-mcp-private=""
      aria-label="Stavonaut MCP"
      style={{
        maxWidth: 540,
        border: '1px solid #ccdbea',
        borderRadius: 14,
        padding: 24,
        color: 'var(--ui-ink)',
        whiteSpace: 'normal',
        lineHeight: 1.55,
      }}
    >
      <LazyPart>
        <LiveMcp dialog={mcpDialog} />
      </LazyPart>
      <details open>
        <summary>Lokální server pro soubor .edc</summary>
        <p>
          Lokální server MCP pracuje s uloženou kopií projektu. Codex může číst údaje o stavbě a
          navrhnout změny prvků. Obsah odpovědí dostane použitý AI klient.
        </p>
        <ol>
          <li>
            <button onClick={props.file.onSave}>Uložit projekt .edc</button>
          </li>
          <li>
            <a href="/elektrodesign-mcp.cjs" download>
              Stáhnout server MCP
            </a>{' '}
            pro Node.js 22 nebo novější. Oba soubory ulož do stejné složky.
          </li>
          <li>
            Ve složce spusť v terminálu příkaz pro Codex CLI. Nahraď název projektu a použij úplné
            cesty k oběma souborům.
          </li>
        </ol>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            background: 'var(--ui-surface-soft)',
            padding: 12,
          }}
        >
          codex mcp add elektrodesign -- node "C:/Stavba/elektrodesign-mcp.cjs"
          "C:/Stavba/projekt.edc"
        </pre>
        <p>
          Pro export návrhů připoj na konec příkazu cestu k novému souboru, třeba{' '}
          <code>"C:/Stavba/navrh.edc"</code>. Existující soubor se nepřepíše. Kopii otevři přes Domů
          → Otevřít .edc.
        </p>
        <p>Po změně projektu znovu ulož soubor a restartuj připojení MCP.</p>
      </details>
      <button onClick={() => mcpDialog.current?.close()}>Zavřít</button>
    </dialog>
  );
  if (props.simple)
    return (
      <div className="ribbon basic-tools" data-testid="basic-tools">
        {mcp}
        <div className="ribbon-head">
          <nav className="areas" aria-label={t('area.title')}>
            {homeArea}
            <button
              type="button"
              data-testid="area-plan"
              {...(!home && { 'aria-current': 'page' as const })}
              onClick={() => setHome(null)}
            >
              {t('area.plan')}
            </button>
            {windows}
          </nav>
          <div className="ribbon-views" role="group" aria-label={t('ribbon.views')}>
            {home ? homeViews : models}
          </div>
          {!home && (
            <button
              type="button"
              className="view-menu"
              data-testid="mode-full"
              title={t('setup.fullHint')}
              onClick={props.onFull}
            >
              {t('setup.full')}
            </button>
          )}
        </div>
        {!home && (
          <div className={gallery ? 'ribbon-body has-gallery' : 'ribbon-body'}>
            <Big icon={<DocumentAddRegular />} label={t('setup.title')} onClick={props.wizard} />
            {(['select', 'wall', 'opening', 'room', 'equipment', 'device'] as const).map((id) => (
              <ToggleButton
                key={id}
                appearance="subtle"
                checked={tool === id}
                className="ribbon-btn tool"
                icon={TOOL_ICONS[id] ?? <CursorRegular />}
                onClick={() => {
                  select(null);
                  setTool(id);
                }}
              >
                {id === 'device'
                  ? t('setup.electro')
                  : id === 'opening'
                    ? t('setup.openings')
                    : id === 'select'
                      ? t('setup.select')
                      : t('tool.' + id)}
              </ToggleButton>
            ))}
            {gallery ? (
              <PlanGallery />
            ) : (
              <>
                <ProposalButton />
                <AutoRouteButton />
                <Big
                  icon={<DocumentPdfRegular />}
                  label={t('setup.drawing')}
                  onClick={() => runFunction('plan.drawing')}
                  disabled={!floorId}
                />
                <Big icon={<TableRegular />} label={t('setup.backup')} onClick={props.file.onBom} />
                <Big icon={<SaveRegular />} label={t('setup.save')} onClick={props.file.onSave} />
              </>
            )}
          </div>
        )}
        {dialog === 'drawing' && (
          <Suspense fallback={null}>
            <FloorDrawingDialog onClose={closeDialog} />
          </Suspense>
        )}
      </div>
    );
  return (
    <div className="ribbon">
      {mcp}
      <div className="ribbon-head">
        <nav className="areas" aria-label={t('area.title')}>
          {homeArea}
          {AREAS.map((a) => (
            <button
              key={a}
              type="button"
              data-testid={`area-${a}`}
              {...(!home && a === area && { 'aria-current': 'page' as const })}
              onClick={() => openArea(a)}
            >
              {t(`area.${a}`)}
            </button>
          ))}
          {windows}
        </nav>
        {(home || area !== 'panels') && (
          <div className="ribbon-views" role="group" aria-label={t('ribbon.views')}>
            {home ? (
              homeViews
            ) : area === 'plan' ? (
              <>
                {PLAN_VIEWS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={planView === v}
                    data-testid={`plan-${v}`}
                    onClick={() => openPlanView(v)}
                  >
                    {t(v === 'plan' ? 'ribbon.draw' : 'ribbon.electro')}
                  </button>
                ))}
                {models}
              </>
            ) : (
              AREA_VIEWS[area].map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={mainView === v}
                  data-testid={`view-${v}`}
                  onClick={() => setMainView(v)}
                >
                  {t(`view.${v}`)}
                </button>
              ))
            )}
          </div>
        )}
        {!home && area === 'plan' && <ViewMenu />}
      </div>
      {!home && area !== 'network' && (
        <div className={area === 'plan' && gallery ? 'ribbon-body has-gallery' : 'ribbon-body'}>
          <ViewActions view={mainView} />
          {area === 'panels' && panelExport}
          {area === 'plan' && planView === 'plan' && (
            <>
              <Group label={t('ribbon.draw')} toolbar>
                <ToolButton id="wall" />
                <ToolButton id="opening" />
                <ToolButton id="room" />
                <ToolButton id="equipment" />
                <ToolButton id="protect" />
              </Group>
              {!gallery && (
                <>
                  <Divider vertical className="ribbon-sep" />
                  <Group label={t('services.group')} toolbar>
                    <ToolButton id="service" />
                    <Big
                      icon={<ClipboardTaskListLtrRegular />}
                      label={t('services.open')}
                      onClick={() => runFunction('plan.services')}
                      testId="open-services"
                    />
                    <Big
                      icon={<TemperatureRegular />}
                      label={t('heat.open')}
                      onClick={() => runFunction('plan.heat')}
                      testId="open-heat"
                    />
                  </Group>
                  {drawing}
                </>
              )}
              <PlanGallery />
            </>
          )}
          {area === 'plan' && planView === 'electro' && (
            <>
              <Group label={t('ribbon.tools')} toolbar>
                <ToolButton id="device" />
                <ToolButton id="route" alsoOn={['riser']} />
              </Group>
              {!gallery && (
                <>
                  <Divider vertical className="ribbon-sep" />
                  <Group label={t('ribbon.design')}>
                    <ProposalButton />
                    <AutoRouteButton />
                  </Group>
                  <Divider vertical className="ribbon-sep" />
                  <Group label={t('energy.group')}>
                    <Big
                      icon={<WeatherSunnyRegular />}
                      label={t('energy.open')}
                      onClick={() => runFunction('plan.energy')}
                      testId="open-energy"
                    />
                    <Big
                      icon={<FlashRegular />}
                      label={t('earthing.open')}
                      onClick={() => runFunction('plan.earthing')}
                      testId="open-earthing"
                    />
                  </Group>
                  {drawing}
                </>
              )}
              <DcRibbon />
              <RouteGallery />
            </>
          )}
        </div>
      )}
      {dialog === 'drawing' && (
        <Suspense fallback={null}>
          <FloorDrawingDialog onClose={closeDialog} />
        </Suspense>
      )}
      {dialog === 'energy' && (
        <Suspense fallback={null}>
          <EnergyDialog onClose={closeDialog} />
        </Suspense>
      )}
      {dialog === 'earthing' && (
        <Suspense fallback={null}>
          <EarthingDialog onClose={closeDialog} />
        </Suspense>
      )}
      {dialog === 'heat' && (
        <Suspense fallback={null}>
          <HeatDialog onClose={closeDialog} />
        </Suspense>
      )}
      {dialog === 'services' && (
        <Suspense fallback={null}>
          <ServicesDialog onClose={closeDialog} />
        </Suspense>
      )}
    </div>
  );
}

/** Co výkres kreslí a jak přichytává. */
function ViewMenu() {
  const { t } = useTranslation();
  const settings = useProjectStore((s) => s.settings);
  const reset = useLayoutStore((s) => s.reset);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  return (
    <Popover positioning={{ position: 'below', align: 'end', autoSize: 'height' }}>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" className="view-menu" data-testid="ribbon-view">
          <EyeRegular aria-hidden />
          {t('ribbon.view')}
        </button>
      </PopoverTrigger>
      <PopoverSurface className="view-options" aria-label={t('ribbon.view')}>
        <div className="cable-controls">
          <div>
            <span>Vedení</span>{' '}
            <Switcher
              label={t('link.layer.title')}
              value={settings.linkLayer}
              testId="layer-"
              options={(['power', 'knx', 'all', 'off'] as const).map(
                (v) => [v, t(`link.layer.${v}`)] as const,
              )}
              onChange={(linkLayer) => updateSettings({ linkLayer })}
            />
          </div>
          <div>
            <span>Barvy</span>{' '}
            <Switcher
              label={t('link.colors.title')}
              value={settings.cableColors}
              disabled={settings.linkLayer === 'off'}
              testId="cable-color-"
              options={(['kind', 'type', 'circuit'] as const).map(
                (v) => [v, t(`link.colors.${v}`)] as const,
              )}
              onChange={(cableColors) => updateSettings({ cableColors })}
            />
          </div>
        </div>
        <Group caption label={t('ribbon.show')}>
          <div className="ribbon-checks">
            <Switch
              label={t('device.showLabels')}
              checked={settings.showDeviceLabels}
              onChange={(_, d) => updateSettings({ showDeviceLabels: d.checked })}
            />
            <Switch
              label={t('route.showRoutes')}
              data-testid="show-routes"
              checked={settings.showRoutes}
              onChange={(_, d) => updateSettings({ showRoutes: d.checked })}
            />
            <Switch
              label={t('route.showZones')}
              data-testid="show-zones"
              checked={settings.showZones}
              onChange={(_, d) => updateSettings({ showZones: d.checked })}
            />
          </div>
        </Group>
        <Group caption label={t('ribbon.groups')}>
          <HiddenGroupsMenu />
        </Group>
        <Group caption label={t('discipline.title')}>
          <RadioGroup
            className="ribbon-radios"
            value={settings.discipline}
            aria-label={t('discipline.title')}
            data-testid="discipline-filter"
            onChange={(_, d) =>
              updateSettings({ discipline: d.value as typeof settings.discipline })
            }
          >
            {(['all', 'electrical', 'lowVoltage'] as const).map((v) => (
              <Radio
                key={v}
                value={v}
                label={t(`discipline.${v}`)}
                data-testid={`discipline-${v}`}
              />
            ))}
          </RadioGroup>
        </Group>
        <Group caption label={t('ribbon.drawing')}>
          <div className="ribbon-checks">
            <Switch
              label={t('snap.enabled')}
              checked={settings.snapping}
              onChange={(_, d) => updateSettings({ snapping: d.checked })}
            />
          </div>
        </Group>
        <Action onClick={reset}>{t('layout.reset')}</Action>
      </PopoverSurface>
    </Popover>
  );
}
