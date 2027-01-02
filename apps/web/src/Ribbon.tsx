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
  ArrowStepInRegular,
  ArrowUploadRegular,
  ClipboardTaskListLtrRegular,
  CursorRegular,
  DocumentAddRegular,
  DocumentPdfRegular,
  DoorRegular,
  DrawShapeRegular,
  DropRegular,
  FlashRegular,
  LayerRegular,
  EyeRegular,
  GridRegular,
  HomeRegular,
  PlugConnectedRegular,
  RectangleLandscapeRegular,
  SaveRegular,
  ShieldRegular,
  SparkleRegular,
  TableRegular,
  PaintBrushRegular,
  TemperatureRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { Suspense, lazy, useEffect, useRef } from 'react';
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
import {
  useModules,
  PROFESSIONS,
  type Profession,
  professionDefaults,
  toolProfession,
} from './professions';
import { runFunction } from './functions';
import { drawRoute, useNavStore } from './navigate';
import { useCatalog } from './catalog';
import { CATALOG_GROUPS, catalogGroupOf } from './catalog-groups';
import { HOME_VIEWS, type MainView, type Tool, useProjectStore } from './store';
import { BuildingPreview } from './editor/BuildingPreview';
import { Lighting } from './editor/LightingButton';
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
const RoofDialog = lazy(() =>
  import('./editor/RoofDialog').then((m) => ({ default: m.RoofDialog })),
);
const ConstructionDialog = lazy(() =>
  import('./editor/ConstructionDialog').then((m) => ({ default: m.ConstructionDialog })),
);
const StairsDialog = lazy(() =>
  import('./editor/StairsDialog').then((m) => ({ default: m.StairsDialog })),
);
const FinishDialog = lazy(() =>
  import('./editor/FinishDialog').then((m) => ({ default: m.FinishDialog })),
);
const HeatDialog = lazy(() =>
  import('./editor/HeatDialog').then((m) => ({ default: m.HeatDialog })),
);
const ServicesDialog = lazy(() =>
  import('./editor/ServicesDialog').then((m) => ({ default: m.ServicesDialog })),
);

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
  const pipes = useProjectStore((s) => !!s.settings.routePipe);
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
      {!pipes && (
        <>
          <Divider vertical className="ribbon-sep" />
          <Group label={t('ribbon.routeMore')} toolbar>
            <ToolButton id="riser" />
          </Group>
        </>
      )}
    </>
  );
}

/** Otevře nebo zavře návrh zapojení (z jiného pohledu nejdřív přejde na výkres). */
function AutoRouteButton() {
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.autoRouteOpen || s.proposalOpen);
  const wiring = useProjectStore((s) => s.proposalOpen);
  const closeWiring = useProjectStore((s) => s.setProposalOpen);
  const setOpen = useProjectStore((s) => s.setAutoRouteOpen);
  return (
    <ToggleButton
      appearance="subtle"
      className="ribbon-btn"
      icon={<SparkleRegular />}
      checked={open}
      data-testid="auto-route-open"
      title={t('autoRoute.unifiedHint')}
      onClick={() => (wiring ? closeWiring(false) : setOpen(!open))}
    >
      {t('autoRoute.unified')}
    </ToggleButton>
  );
}

/** Akce z pohledů zapojení pokračují na výkresu. */
function ViewActions(props: { view: MainView }) {
  const { t } = useTranslation();
  return (
    <>
      <Group label={t(`view.${props.view}`)}>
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

const setProfession = (active: Profession) => useModules.setState({ active });
/** Pohledy, které patří pod Stavbu. */
const GROUND_VIEWS: MainView[] = ['ring', 'foundation', 'plot', 'drawings'];
const ROUTING_VIEWS: MainView[] = ['topology', 'knx'];
const ELECTRO_VIEWS: MainView[] = [
  'topology',
  'circuits',
  'knx',
  'panel',
  'rack',
  'alarm',
  'cables',
];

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

export function Ribbon(props: {
  titlebar: (areas: ReactNode) => ReactNode;
  favorites: ReactNode;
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
  const { disabled, active: profession } = useModules();
  const siteOn = !disabled.includes('site');
  const available = PROFESSIONS.filter((a) => !disabled.includes(a));

  const dialog = useNavStore((s) => s.dialog);
  const closeDialog = () => useNavStore.setState({ dialog: null });
  const tool = useProjectStore((s) => s.tool);
  const target = useProjectStore((s) => toolProfession(s.tool, s.settings));
  useEffect(() => {
    const s = useProjectStore.getState();
    const fallback = PROFESSIONS.find((a) => !disabled.includes(a));
    if (!fallback) {
      if (!home && (mainView !== 'site' || !siteOn)) s.setHome('settings');
      return;
    }
    if (
      mainView !== 'plan' &&
      (mainView === 'site'
        ? !siteOn
        : disabled.includes(GROUND_VIEWS.includes(mainView) ? 'plan' : 'wiring'))
    ) {
      useProjectStore.setState({ mainView: 'plan', pick: null });
    }
    if (disabled.includes(profession) || (target && disabled.includes(target))) {
      if (tool !== 'select') s.setTool('select');
      const next = disabled.includes(profession) ? fallback : profession;
      s.updateSettings({ ...professionDefaults(next, s.settings), routeTargetId: null });
      setProfession(next);
    }
  }, [disabled, siteOn, profession, home, mainView, tool, target]);
  // Klávesy, katalog i změna média v možnostech trasy přepnou na příslušnou profesi.
  useEffect(() => {
    if (!target || disabled.includes(target)) return;
    setHome(null);
    setProfession(target);
  }, [target, tool, setHome, disabled]);
  const proposing = useProjectStore((s) => s.proposalOpen || s.autoRouteOpen);
  useEffect(() => {
    if (proposing && !useModules.getState().disabled.includes('wiring')) setProfession('wiring');
  }, [proposing]);
  const floorId = useProjectStore((s) => s.floorId);
  const setMainView = useProjectStore((s) => s.setMainView);
  const area =
    mainView === 'plan'
      ? profession
      : GROUND_VIEWS.includes(mainView)
        ? 'plan'
        : mainView === 'site'
          ? null
          : 'wiring';
  const lastElectrical = useRef<MainView>('plan');
  useEffect(() => {
    if (area === 'wiring' && mainView !== 'earthing') lastElectrical.current = mainView;
  }, [area, mainView]);
  const setTool = useProjectStore((s) => s.setTool);

  const select = useProjectStore((s) => s.select);
  const openHome = () => {
    // rozkreslený tvar by pod Domů zůstal bez viditelného nástroje
    if (tool !== 'select') setTool('select');
    setExportPanel(null);
    setHome('files');
  };
  const openArea = (next: Profession, forcePlan = false) => {
    const view = next === 'wiring' && !props.simple && !forcePlan ? lastElectrical.current : 'plan';
    if (view !== 'plan') {
      setMainView(view);
      return;
    }
    setHome(null);
    if (area !== next || mainView !== 'plan') {
      setTool('select');
      const s = useProjectStore.getState();
      s.updateSettings({ ...professionDefaults(next, s.settings), routeTargetId: null });
      setProfession(next);
    }
    if (mainView !== 'plan') setMainView('plan');
    if (props.simple && next === 'wiring' && area !== next) setTool('device');
  };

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
  const finishes = (
    <>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('foundation.group')}>
        <Big
          icon={<HomeRegular />}
          label={t('roof.title')}
          onClick={() => runFunction('plan.roof')}
          testId="open-roof"
        />
        <Big
          icon={<ArrowStepInRegular />}
          label={t('stairs.title')}
          onClick={() => runFunction('plan.stairs')}
          testId="open-stairs"
        />
        <Big
          icon={<LayerRegular />}
          label={t('construction.title')}
          onClick={() => runFunction('plan.constructions')}
          testId="open-constructions"
        />
      </Group>
      <Divider vertical className="ribbon-sep" />
      <Group label={t('finish.group')}>
        <Big
          icon={<PaintBrushRegular />}
          label={t('finish.title')}
          onClick={() => runFunction('plan.finishes')}
          testId="open-finishes"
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
            pro Node.js 22 nebo novější. Oba soubory uložte do stejné složky.
          </li>
          <li>
            Ve složce spusťte v terminálu příkaz pro Codex CLI. Nahraďte název projektu a použijte
            úplné cesty k oběma souborům.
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
          Pro export návrhů připojte na konec příkazu cestu k novému souboru, třeba{' '}
          <code>"C:/Stavba/navrh.edc"</code>. Existující soubor se nepřepíše. Kopii otevřete přes
          Domů → Otevřít .edc.
        </p>
        <p>Po změně projektu znovu uložte soubor a restartujte připojení MCP.</p>
      </details>
      <button onClick={() => mcpDialog.current?.close()}>Zavřít</button>
    </dialog>
  );
  const building = area === 'plan';
  const electro = area === 'wiring';
  const plan = mainView === 'plan';
  const routingActions = ROUTING_VIEWS.includes(mainView);
  const simpleTools: Tool[] = building
    ? ['select', 'wall', 'opening', 'room', 'equipment']
    : ['select', 'device'];
  return (
    <>
      {props.titlebar(
        <nav className="areas" aria-label={t('area.title')}>
          {homeArea}
          {available.map((a) => (
            <button
              type="button"
              key={a}
              data-testid={`area-${a}`}
              title={t(`professionHint.${a}`)}
              {...(!home && a === area && { 'aria-current': 'page' as const })}
              onClick={() => openArea(a)}
            >
              {t(`area.${a}`)}
            </button>
          ))}
          {siteOn && <SiteDiary disabled={props.disabled} />}
        </nav>,
      )}
      <div
        className={
          (props.simple ? 'ribbon basic-tools' : 'ribbon') +
          (mainView === 'site' && !home ? ' only-favorites' : '')
        }
        data-testid={props.simple ? 'basic-tools' : undefined}
      >
        {mcp}
        <div className="ribbon-head">
          <div className="ribbon-views" role="group" aria-label={t('ribbon.views')}>
            {home ? (
              homeViews
            ) : (
              <>
                {building && (!props.simple || GROUND_VIEWS.includes(mainView)) && (
                  <button
                    type="button"
                    data-testid="plan-plan"
                    aria-pressed={plan}
                    onClick={() => openArea('plan')}
                  >
                    {t('ribbon.draw')}
                  </button>
                )}
                {electro && !props.simple && (
                  <>
                    <button
                      type="button"
                      data-testid="plan-electro"
                      aria-pressed={plan}
                      onClick={() => openArea('wiring', true)}
                    >
                      {t('ribbon.draw')}
                    </button>
                    {ELECTRO_VIEWS.map((v) => (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={mainView === v}
                        title={t(`view.${v}`)}
                        data-testid={v === 'panel' ? 'area-panels' : `view-${v}`}
                        onClick={() => setMainView(v)}
                      >
                        {t(
                          v === 'panel'
                            ? 'area.panels'
                            : v === 'rack' || v === 'cables'
                              ? `area.${v}`
                              : `view.${v}`,
                        )}
                      </button>
                    ))}
                  </>
                )}
                {building && (
                  <button
                    type="button"
                    data-testid="open-foundation"
                    disabled={props.disabled}
                    aria-pressed={mainView === 'foundation'}
                    onClick={() => runFunction('plan.foundation')}
                  >
                    {t('foundation.title')}
                  </button>
                )}
                {building && (
                  <button
                    type="button"
                    data-testid="open-plot"
                    disabled={props.disabled}
                    aria-pressed={mainView === 'plot'}
                    onClick={() => runFunction('plan.plot')}
                  >
                    {t('plot.title')}
                  </button>
                )}
                {building && (
                  <button
                    type="button"
                    data-testid="open-drawings"
                    disabled={props.disabled}
                    aria-pressed={mainView === 'drawings'}
                    onClick={() => runFunction('plan.drawings')}
                  >
                    {t('drawingSet.title')}
                  </button>
                )}
                {building && (
                  <button
                    type="button"
                    data-testid="ring-open"
                    disabled={props.disabled}
                    aria-pressed={mainView === 'ring'}
                    onClick={() => setMainView('ring')}
                  >
                    Věnec
                  </button>
                )}
                {electro && <Lighting disabled={props.disabled} />}
                {(plan || electro) && !disabled.includes('plan') && (
                  <BuildingPreview disabled={props.disabled} />
                )}
              </>
            )}
          </div>
          {props.favorites}
          {!home &&
            plan &&
            (props.simple ? (
              <button
                type="button"
                className="view-menu"
                data-testid="mode-full"
                title={t('setup.fullHint')}
                onClick={props.onFull}
              >
                {t('setup.full')}
              </button>
            ) : (
              <ViewMenu />
            ))}
        </div>
        {!home && (plan || routingActions || mainView === 'panel') && (
          <div className={plan && gallery ? 'ribbon-body has-gallery' : 'ribbon-body'}>
            {props.simple && (building || electro) && (
              <>
                {building && (
                  <Big
                    icon={<DocumentAddRegular />}
                    label={t('setup.title')}
                    onClick={props.wizard}
                  />
                )}
                {simpleTools.map((id) => (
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
                    {id === 'opening'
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
                    {electro && <AutoRouteButton />}
                    {building && finishes}
                    {drawing}
                    <Big
                      icon={<TableRegular />}
                      label={t('setup.backup')}
                      onClick={props.file.onBom}
                    />
                    <Big
                      icon={<SaveRegular />}
                      label={t('setup.save')}
                      onClick={props.file.onSave}
                    />
                  </>
                )}
              </>
            )}
            {routingActions && <ViewActions view={mainView} />}
            {mainView === 'panel' && panelExport}
            {building && !props.simple && (
              <>
                <Group label={t('ribbon.draw')} toolbar>
                  <ToolButton id="wall" />
                  <ToolButton id="opening" />
                  <ToolButton id="room" />
                  <ToolButton id="equipment" />
                  <ToolButton id="protect" />
                </Group>
                {!gallery && finishes}
                {!gallery && drawing}
                <PlanGallery />
              </>
            )}
            {!building && !electro && (
              <>
                <Group label={t(`area.${area}`)} toolbar>
                  <ToolButton id="service" />
                  <ToolButton id="route" />
                </Group>
                {gallery ? (
                  <RouteGallery />
                ) : (
                  <>
                    <Divider vertical className="ribbon-sep" />
                    <Group label={t('services.group')}>
                      {area === 'heating' && (
                        <Big
                          icon={<TemperatureRegular />}
                          label={t('heat.title')}
                          onClick={() => runFunction('plan.heat')}
                          testId="open-heat"
                        />
                      )}
                      <Big
                        icon={<ClipboardTaskListLtrRegular />}
                        label={t('services.open')}
                        onClick={() => runFunction('plan.services')}
                        testId="open-services"
                      />
                    </Group>
                    {drawing}
                  </>
                )}
              </>
            )}
            {electro && plan && !props.simple && (
              <>
                <Group label={t('ribbon.tools')} toolbar>
                  <ToolButton id="device" />
                  <ToolButton id="route" alsoOn={['riser']} />
                </Group>
                {!gallery && (
                  <>
                    <Divider vertical className="ribbon-sep" />
                    <Group label={t('ribbon.design')}>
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
        {dialog === 'roof' && (
          <Suspense fallback={null}>
            <RoofDialog onClose={closeDialog} />
          </Suspense>
        )}
        {dialog === 'constructions' && (
          <Suspense fallback={null}>
            <ConstructionDialog onClose={closeDialog} />
          </Suspense>
        )}
        {dialog === 'stairs' && (
          <Suspense fallback={null}>
            <StairsDialog onClose={closeDialog} />
          </Suspense>
        )}
        {dialog === 'finishes' && (
          <Suspense fallback={null}>
            <FinishDialog onClose={closeDialog} />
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
    </>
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
              label={t('device.showHeights')}
              data-testid="show-heights"
              checked={settings.showHeights}
              onChange={(_, d) => updateSettings({ showHeights: d.checked })}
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
