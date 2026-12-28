import {
  Divider,
  Menu,
  MenuDivider,
  MenuItem,
  MenuItemCheckbox,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Radio,
  RadioGroup,
  Switch,
  Tab,
  TabList,
  ToggleButton,
  Button,
  Tooltip,
} from '@fluentui/react-components';
import {
  FlashOffRegular,
  FireRegular,
  ClockRegular,
  PulseRegular,
  PlugDisconnectedRegular,
  AlertRegular,
  BranchRegular,
  UsbPlugRegular,
  BrainCircuitRegular,
  ArrowSwapRegular,
  CursorRegular,
  ArrowRepeatAllRegular,
  ArrowRoutingRegular,
  BranchForkRegular,
  BatteryChargeRegular,
  DeveloperBoardRegular,
  DividerTallRegular,
  FlashRegular,
  GaugeRegular,
  GridRegular,
  LineHorizontal3Regular,
  PowerRegular,
  RouterRegular,
  ShieldCheckmarkRegular,
  ShieldRegular,
  ToggleLeftRegular,
  WeatherThunderstormRegular,
  ArrowUploadRegular,
  DocumentAddRegular,
  DocumentArrowUpRegular,
  DocumentPdfRegular,
  DoorRegular,
  DrawShapeRegular,
  FolderOpenRegular,
  PlugConnectedRegular,
  RectangleLandscapeRegular,
  SaveRegular,
  SparkleRegular,
  TableRegular,
  DropRegular,
  TemperatureRegular,
  BuildingRegular,
  WeatherSunnyRegular,
  ClipboardTaskListLtrRegular,
} from '@fluentui/react-icons';
import type { ReactElement, ReactNode } from 'react';
import { DcBars, useDcBalance } from './editor/DcBars';
import { PANEL_DRAG_TYPE, panelDrag } from './editor/panel-drag';
import { type DragEvent, Fragment, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NumberField } from './editor/fields';
import {
  OPENING_KINDS,
  TOOL_LAYINGS,
  WALL_TYPES,
  layingThumb,
  openingThumb,
  wallThumb,
} from './editor/ToolCatalog';
import { useCatalog } from './catalog';
import { CATALOG_GROUPS, catalogGroupOf } from './catalog-groups';
import { type MainView, type Tool, useProjectStore } from './store';
import { addPanelDevice, nextPanelDeviceLabel } from '@ed/electrical';
import type { PanelDeviceKind } from '@ed/core';
import { FindingsToggle } from './editor/FindingsPanel';
import { HelpToggle } from './editor/HelpPanel';
import { LazyPart } from './editor/LazyPart';

/** Import popisků obvodů z PDF se načítá líně (pdf.js až při otevření). */
/** Výkres podlaží (M8b) se načítá líně. */
// Připojený hned po startu: trvalý odkaz se musí obnovit i bez otevření dialogu.
const LiveMcp = lazy(() => import('./LiveMcp').then((m) => ({ default: m.LiveMcp })));
const FloorDrawingDialog = lazy(() =>
  import('./export/FloorDrawingDialog').then((m) => ({ default: m.FloorDrawingDialog })),
);
const EnergyDialog = lazy(() =>
  import('./editor/EnergyDialog').then((m) => ({ default: m.EnergyDialog })),
);
const IfcDialog = lazy(() => import('./editor/IfcDialog').then((m) => ({ default: m.IfcDialog })));
const HeatDialog = lazy(() =>
  import('./editor/HeatDialog').then((m) => ({ default: m.HeatDialog })),
);
const ServicesDialog = lazy(() =>
  import('./editor/ServicesDialog').then((m) => ({ default: m.ServicesDialog })),
);

const LabelsImportDialog = lazy(() =>
  import('./import/LabelsImportDialog').then((m) => ({ default: m.LabelsImportDialog })),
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

/** Skupina ribbonu: tlačítka a popisek dole (jako v Office). */
function Group(props: { label: string; children: ReactNode; toolbar?: boolean }) {
  return (
    <div className="ribbon-group" role="group" aria-label={props.label}>
      <div className="ribbon-items" role={props.toolbar ? 'toolbar' : undefined}>
        {props.children}
      </div>
      <div className="ribbon-caption">{props.label}</div>
    </div>
  );
}

/** Velké tlačítko ribbonu: ikona nad popiskem. */
function Big(props: {
  icon: ReactElement;
  label: string;
  onClick: () => void;
  hint?: string;
  disabled?: boolean;
  testId?: string;
  /** Druh přístroje rozvaděče, který jde z tlačítka přetáhnout na DIN lištu. */
  dragKind?: PanelDeviceKind;
}) {
  const { dragKind } = props;
  const b = (
    <Button
      appearance="subtle"
      className={dragKind ? 'ribbon-btn ribbon-btn-small' : 'ribbon-btn'}
      icon={props.icon}
      onClick={props.onClick}
      disabled={props.disabled ?? false}
      {...(props.testId ? { 'data-testid': props.testId } : {})}
      {...(dragKind && !props.disabled
        ? {
            draggable: true,
            onDragStart: (e: DragEvent<HTMLElement>) => {
              e.dataTransfer.setData(PANEL_DRAG_TYPE, dragKind);
              e.dataTransfer.effectAllowed = 'copy';
              panelDrag.kind = dragKind;
            },
            onDragEnd: () => {
              panelDrag.kind = null;
            },
          }
        : {})}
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
        className="ribbon-btn"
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
      onClick={() => setOpen(!open)}
    >
      {t('autoRoute.open')}
    </ToggleButton>
  );
}

/** Kroky, které navazují na Topologii, KNX a Kabely: obojí pokračuje na výkresu. */
function ViewActions(props: { view: MainView }) {
  const { t } = useTranslation();
  const setMainView = useProjectStore((s) => s.setMainView);
  const setTool = useProjectStore((s) => s.setTool);
  if (!['topology', 'knx', 'cables'].includes(props.view)) return null;
  return (
    <>
      <Group label={t(`view.${props.view}`)}>
        <ProposalButton />
        {props.view !== 'topology' && (
          <Big
            icon={<ArrowRoutingRegular />}
            label={t('guide.route')}
            testId="view-draw-route"
            onClick={() => {
              setMainView('plan');
              setTool('route');
            }}
          />
        )}
      </Group>
      <Divider vertical className="ribbon-sep" />
    </>
  );
}

/** Přístroje rozvaděče po skupinách pro ribbon pohledu Rozvaděč (dříve výběr „Přidat další přístroj“). */
const PANEL_TOOLS: { group: string; items: [PanelDeviceKind, ReactElement][] }[] = [
  {
    group: 'panelProtection',
    items: [
      ['mainSwitch', <PowerRegular key="i" />],
      ['rcd', <ShieldRegular key="i" />],
      ['breaker', <FlashRegular key="i" />],
      ['rcbo', <ShieldCheckmarkRegular key="i" />],
      ['spd', <WeatherThunderstormRegular key="i" />],
      ['fuseSwitch', <FlashOffRegular key="i" />],
      ['afdd', <FireRegular key="i" />],
    ],
  },
  {
    group: 'panelSwitching',
    items: [
      ['contactor', <ToggleLeftRegular key="i" />],
      ['relay', <ArrowRepeatAllRegular key="i" />],
      ['timer', <ClockRegular key="i" />],
      ['voltageRelay', <PulseRegular key="i" />],
      ['socketDin', <PlugDisconnectedRegular key="i" />],
      ['transformer', <AlertRegular key="i" />],
      ['dcSupply', <BatteryChargeRegular key="i" />],
      ['meter', <GaugeRegular key="i" />],
    ],
  },
  {
    group: 'panelKnx',
    items: [
      ['knxActuator', <DeveloperBoardRegular key="i" />],
      ['knxPsu', <BatteryChargeRegular key="i" />],
      ['knxBinaryInput', <PlugConnectedRegular key="i" />],
      ['knxCoupler', <BranchRegular key="i" />],
      ['knxIp', <RouterRegular key="i" />],
      ['knxUsb', <UsbPlugRegular key="i" />],
      ['knxLogic', <BrainCircuitRegular key="i" />],
      ['knxGateway', <ArrowSwapRegular key="i" />],
    ],
  },
  {
    group: 'panelTerminals',
    items: [
      ['terminalN', <LineHorizontal3Regular key="i" />],
      ['terminalPe', <GridRegular key="i" />],
      ['terminalBlock', <DividerTallRegular key="i" />],
    ],
  },
];

/** Ribbon pohledu Rozvaděč: jen přístroje, které jde přidat do zobrazeného rozvaděče. */
function PanelRibbon() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const panelViewId = useProjectStore((s) => s.panelViewId);
  // stejný rozvaděč jako v pohledu (bez výběru první podle označení)
  const panel =
    (panelViewId && p.panels[panelViewId]) ||
    Object.values(p.panels).sort((a, b) =>
      a.label.localeCompare(b.label, 'cs', { numeric: true }),
    )[0] ||
    null;
  return (
    <>
      {PANEL_TOOLS.map((g, gi) => (
        <Fragment key={g.group}>
          {gi > 0 && <Divider vertical className="ribbon-sep" />}
          <Group label={t(`ribbon.${g.group}`)}>
            {g.items.map(([kind, icon]) => (
              <Big
                key={kind}
                icon={icon}
                label={t(`panelDevice.kind.${kind}`)}
                disabled={!panel}
                hint={t('ribbon.panelAddHint')}
                dragKind={kind}
                testId={`ribbon-panel-add-${kind}`}
                onClick={() =>
                  panel &&
                  dispatch(
                    addPanelDevice({
                      panelId: panel.id,
                      kind,
                      label: nextPanelDeviceLabel(p, panel.id, kind),
                      place: true,
                    }),
                  )
                }
              />
            ))}
          </Group>
        </Fragment>
      ))}
    </>
  );
}

const MAIN_VIEWS: MainView[] = ['plan', 'topology', 'knx', 'cables', 'panel', 'rack', 'alarm'];

/** Přepínač pohledu (výkres, topologie, KNX, kabely) před nástroji v řádku záložek ribbonu. */
function ViewSwitch() {
  const { t } = useTranslation();
  const mainView = useProjectStore((s) => s.mainView);
  const setMainView = useProjectStore((s) => s.setMainView);
  return (
    <div className="ribbon-views" role="group" aria-label={t('ribbon.views')}>
      {MAIN_VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={mainView === v}
          data-testid={`view-${v}`}
          onClick={() => setMainView(v)}
        >
          {t(`view.${v}`)}
        </button>
      ))}
    </div>
  );
}

export interface FileActions {
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onCatalog: () => void;
  onBom: () => void;
  onSchemas: () => void;
  onPanelDocs: () => void;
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

type RibbonTab = 'home' | 'plan' | 'electro' | 'view';
/** Záložka, na které je tlačítko nástroje (po zapnutí nástroje se ribbon přepne na ni). */
const TOOL_TAB: Partial<Record<Tool, RibbonTab>> = {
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

export function Ribbon(props: { file: FileActions; simple: boolean; wizard: () => void }) {
  const { t } = useTranslation();
  const mcpDialog = useRef<HTMLDialogElement>(null);
  const [chosenTab, setTab] = useState<RibbonTab>('home');
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [floorDrawingOpen, setFloorDrawingOpen] = useState(false);
  const [servicesOpen, setServicesOpen] = useState(false);
  const [heatOpen, setHeatOpen] = useState(false);
  const [ifcOpen, setIfcOpen] = useState(false);
  const [energyOpen, setEnergyOpen] = useState(false);
  const tool = useProjectStore((s) => s.tool);
  // nástroj zapnutý jinde (katalog, klávesa) ukáže svou záložku
  useEffect(() => {
    const target = TOOL_TAB[tool];
    if (target) setTab(target);
  }, [tool]);
  const settings = useProjectStore((s) => s.settings);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const setImportOpen = useProjectStore((s) => s.setImportOpen);
  const floorId = useProjectStore((s) => s.floorId);
  const setMainView = useProjectStore((s) => s.setMainView);
  // pohled Rozvaděč má vlastní ribbon jen s přístroji rozvaděče

  const mainView = useProjectStore((s) => s.mainView);
  const panelMode = mainView === 'panel';
  // kreslicí nástroje jen nad výkresem; jeho záložka se po návratu obnoví
  const tab: RibbonTab =
    mainView !== 'plan' && (chosenTab === 'plan' || chosenTab === 'electro') ? 'home' : chosenTab;
  const setTool = useProjectStore((s) => s.setTool);

  const select = useProjectStore((s) => s.select);
  const mcp = (
    <dialog
      ref={mcpDialog}
      data-mcp-private=""
      aria-label="ElektroDesign MCP"
      style={{
        maxWidth: 540,
        border: '1px solid #ccdbea',
        borderRadius: 14,
        padding: 24,
        color: '#203d57',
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
            background: '#eef5fb',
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
        <div className="ribbon-body">
          <Big icon={<DocumentAddRegular />} label={t('setup.title')} onClick={props.wizard} />
          {(['select', 'wall', 'opening', 'room', 'equipment', 'device'] as const).map((id) => (
            <ToggleButton
              key={id}
              appearance="subtle"
              checked={tool === id}
              className="ribbon-btn"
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
          <Big
            icon={<DocumentPdfRegular />}
            label={t('setup.drawing')}
            onClick={() => setFloorDrawingOpen(true)}
            disabled={!floorId}
          />
          <Big icon={<TableRegular />} label={t('setup.backup')} onClick={props.file.onBom} />
          <Big icon={<SaveRegular />} label={t('setup.save')} onClick={props.file.onSave} />
          <Big
            icon={<UsbPlugRegular />}
            label="MCP"
            onClick={() => mcpDialog.current?.showModal()}
            testId="export-mcp"
          />
          <FindingsToggle />
          <HelpToggle />
        </div>
        {(tool === 'wall' || tool === 'opening') && (
          <div className="ribbon-body">
            <PlanGallery />
          </div>
        )}
        {floorDrawingOpen && (
          <Suspense fallback={null}>
            <FloorDrawingDialog onClose={() => setFloorDrawingOpen(false)} />
          </Suspense>
        )}
      </div>
    );
  return (
    <div className="ribbon" data-tab={panelMode ? 'panel' : tab}>
      {mcp}
      <div className="ribbon-head">
        <ViewSwitch />
        <TabList
          size="small"
          aria-label={t('ribbon.commands')}
          selectedValue={panelMode ? 'panel' : tab}
          onTabSelect={(_, d) => {
            const v = d.value as RibbonTab;
            setTab(v);
            // kreslicí záložky patří k výkresu
            if (v === 'plan' || v === 'electro') setMainView('plan');
          }}
          className="ribbon-tabs"
        >
          {panelMode ? (
            <Tab value="panel" data-testid="ribbon-panel">
              {t('ribbon.panel')}
            </Tab>
          ) : (
            [
              <Tab key="home" value="home">
                {t('ribbon.home')}
              </Tab>,
              <Tab key="plan" value="plan">
                {t('ribbon.draw')}
              </Tab>,
              <Tab key="electro" value="electro">
                {t('ribbon.electro')}
              </Tab>,
              <Tab key="view" value="view" data-testid="ribbon-view">
                {t('ribbon.view')}
              </Tab>,
            ]
          )}
        </TabList>
        <div className="ribbon-nav">
          <div className="ribbon-utility">
            <FindingsToggle />
            <HelpToggle />
          </div>
        </div>
      </div>
      <div className="ribbon-body">
        {panelMode && <PanelRibbon />}
        {!panelMode && tab === 'home' && (
          <>
            <ViewActions view={mainView} />
            <Group label={t('ribbon.file')}>
              <Big
                icon={<DocumentAddRegular />}
                label={t('action.new')}
                onClick={props.file.onNew}
              />
              <Big
                icon={<FolderOpenRegular />}
                label={t('action.open')}
                onClick={props.file.onOpen}
              />
              <Big icon={<SaveRegular />} label={t('action.save')} onClick={props.file.onSave} />
            </Group>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.importGroup')}>
              <Big
                icon={<DocumentArrowUpRegular />}
                label={t('ribbon.import')}
                hint={t('import.open')}
                onClick={() => setImportOpen(true)}
                disabled={!floorId}
                testId="import-open"
              />
              <Big
                icon={<DocumentArrowUpRegular />}
                label={t('labelsImport.open')}
                hint={t('labelsImport.hint')}
                onClick={() => setLabelsOpen(true)}
                disabled={!floorId}
                testId="labels-import-open"
              />
              <Big
                icon={<TableRegular />}
                label={t('catalog.csv')}
                onClick={props.file.onCatalog}
                testId="import-catalog"
              />
              <Big
                icon={<BuildingRegular />}
                label={t('ifc.open')}
                hint={t('ifc.title')}
                onClick={() => setIfcOpen(true)}
                testId="open-ifc"
              />
            </Group>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.output')}>
              <Big
                icon={<TableRegular />}
                label={t('action.exportBom')}
                onClick={props.file.onBom}
                testId="export-bom"
              />
              <Big
                icon={<DocumentPdfRegular />}
                label={t('panelDrawing.exportAll')}
                onClick={props.file.onSchemas}
                testId="export-schemas"
              />
              <Big
                icon={<DocumentPdfRegular />}
                label={t('panelDocs.exportAll')}
                hint={t('panelDocs.hint')}
                onClick={props.file.onPanelDocs}
                testId="export-panel-docs"
              />
              <Big
                icon={<DocumentPdfRegular />}
                label={t('floorDrawing.openAll')}
                hint={t('floorDrawing.openHint')}
                onClick={() => setFloorDrawingOpen(true)}
                testId="export-floors"
              />
              <Big
                icon={<UsbPlugRegular />}
                label="MCP"
                hint="Propojit projekt s Codexem"
                onClick={() => mcpDialog.current?.showModal()}
                testId="export-mcp"
              />
            </Group>
            {labelsOpen && (
              <Suspense fallback={null}>
                <LabelsImportDialog onClose={() => setLabelsOpen(false)} />
              </Suspense>
            )}
          </>
        )}
        {!panelMode && tab === 'plan' && (
          <>
            <Group label={t('ribbon.draw')} toolbar>
              <ToolButton id="wall" />
              <ToolButton id="opening" />
              <ToolButton id="room" />
              <ToolButton id="equipment" />
              <ToolButton id="protect" />
            </Group>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('services.group')} toolbar>
              <ToolButton id="service" />
              <Big
                icon={<ClipboardTaskListLtrRegular />}
                label={t('services.open')}
                onClick={() => setServicesOpen(true)}
                testId="open-services"
              />
              <Big
                icon={<TemperatureRegular />}
                label={t('heat.open')}
                onClick={() => setHeatOpen(true)}
                testId="open-heat"
              />
            </Group>
            <PlanGallery />
          </>
        )}
        {floorDrawingOpen && (
          <Suspense fallback={null}>
            <FloorDrawingDialog onClose={() => setFloorDrawingOpen(false)} />
          </Suspense>
        )}
        {energyOpen && (
          <Suspense fallback={null}>
            <EnergyDialog onClose={() => setEnergyOpen(false)} />
          </Suspense>
        )}
        {ifcOpen && (
          <Suspense fallback={null}>
            <IfcDialog onClose={() => setIfcOpen(false)} />
          </Suspense>
        )}
        {heatOpen && (
          <Suspense fallback={null}>
            <HeatDialog onClose={() => setHeatOpen(false)} />
          </Suspense>
        )}
        {servicesOpen && (
          <Suspense fallback={null}>
            <ServicesDialog onClose={() => setServicesOpen(false)} />
          </Suspense>
        )}
        {!panelMode && tab === 'electro' && (
          <>
            <Group label={t('ribbon.tools')} toolbar>
              <ToolButton id="device" />
              <ToolButton id="route" alsoOn={['riser']} />
            </Group>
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
                onClick={() => setEnergyOpen(true)}
                testId="open-energy"
              />
            </Group>
            <DcRibbon />
            <RouteGallery />
          </>
        )}
        {!panelMode && tab === 'view' && (
          <>
            <div className="cable-controls">
              <div>
                <span>Vedení</span>{' '}
                <div className="segmented" role="group" aria-label={t('link.layer.title')}>
                  {(['power', 'knx', 'all', 'off'] as const).map((l) => (
                    <button
                      key={l}
                      aria-pressed={settings.linkLayer === l}
                      className={settings.linkLayer === l ? 'active' : ''}
                      data-testid={`layer-${l}`}
                      onClick={() => updateSettings({ linkLayer: l })}
                    >
                      {t(`link.layer.${l}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span>Barvy</span>{' '}
                <div className="segmented" role="group" aria-label={t('link.colors.title')}>
                  {(['kind', 'type', 'circuit'] as const).map((m) => (
                    <button
                      key={m}
                      disabled={settings.linkLayer === 'off'}
                      aria-pressed={settings.cableColors === m}
                      className={settings.cableColors === m ? 'active' : ''}
                      data-testid={`cable-color-${m}`}
                      onClick={() => updateSettings({ cableColors: m })}
                    >
                      {t(`link.colors.${m}`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.show')}>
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
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.groups')}>
              <HiddenGroupsMenu />
            </Group>
            <Divider vertical className="ribbon-sep" />
            <Group label={t('discipline.title')}>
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
            <Divider vertical className="ribbon-sep" />
            <Group label={t('ribbon.drawing')}>
              <div className="ribbon-checks">
                <Switch
                  label={t('snap.enabled')}
                  checked={settings.snapping}
                  onChange={(_, d) => updateSettings({ snapping: d.checked })}
                />
                <NumberField
                  label={t('snap.grid')}
                  value={settings.gridMm}
                  onCommit={(v) => updateSettings({ gridMm: v })}
                />
              </div>
            </Group>
          </>
        )}
      </div>
    </div>
  );
}
