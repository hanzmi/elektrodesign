import {
  type Id,
  type LinePhase,
  type PanelDevice,
  type NetworkType,
  updateProjectSettings,
} from '@ed/core';
import {
  type LayoutIssue,
  acceptPanelReview,
  addPanelDevice,
  defaultModules,
  layoutPanel,
  movePanelDevice,
  nextPanelDeviceLabel,
  previewPanelLayout,
  unpinPanelDevice,
  updateEnclosure,
  updatePanelDevice,
  type PanelWiring,
  type ConductorEnd,
  channelName,
  BLIND_TERMINALS,
  channelShare,
  dcShare,
  hasKnxTerminal,
  isBlindActuator,
  isLedActuator,
  isMainsPsu,
  knxShare,
  conductorNets,
  conductorPhases,
  devicePoles,
  duplicatePanelDevice,
  FUSE_TERMINAL,
  dcFuse,
  fuseDevice,
  fuseOwner,
  fuseRailId,
  parkPanelFuse,
  railDevices,
  railWidth,
  FUSE_MODULES,
  INCOMING_KEY,
  checkPlacement,
  newRailItem,
  panelDeviceLinks,
  stepPlacement,
  type CircuitRow,
  type Direction,
  type PanelDeviceLinks,
  type Placement,
  type RailItem,
  MET_BAR_KEY,
  nBarKey,
  PE_BAR_KEY,
  panelCombs,
  panelConductors,
  type PlacedConductor,
  planTree,
  poleShare,
  terminalKey,
  terminalBodies,
  treeJunctions,
  type TreeNet,
  treePath,
  type TreePin,
  type TerminalGroup,
  panelWiring,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { DisconnectButton } from './DisconnectButton';
import { SelectionHead } from './SelectionCard';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Popover, PopoverSurface, PopoverTrigger } from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { PanelPalette } from './PanelPalette';
import { focusDetail } from '../objectActions';
import { type PanelSub, ids, useProjectStore } from '../store';
import { DcBars } from './DcBars';
import { PanelCheck } from './PanelCheck';
import { PanelCard } from './PanelCard';
import { PanelLinks, PlaceForm, placementText } from './PanelPlace';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { LoadBalance } from './LoadBalance';
import { CircuitTableView, PanelFrontExports, PanelSchema, useCircuitRows } from './PanelDiagram';
import { PanelDeviceParameters, SupplyField } from './PanelProperties';
import { KIND_COLOR } from './panel-colors';
import { PANEL_DRAG_TYPE, type PanelItem, panelDrag } from './panel-drag';
import { Protection } from './Protection';
import { ZoomBox } from './ZoomBox';
import { Switcher } from '../ui/controls';
import './panel.css';

const SUB_VIEWS: PanelSub[] = ['front', 'schema', 'circuits', 'loads', 'protection', 'check', '3d'];

/** Průvodce importem z PDF se načítá líně (pdf.js až při otevření). */
const PanelImportDialog = lazy(() =>
  import('../import/PanelImportDialog').then((m) => ({ default: m.PanelImportDialog })),
);

/** 3D pohled (M7c) se načítá líně – three.js až při otevření záložky. */
const Panel3D = lazy(() => import('./Panel3D').then((m) => ({ default: m.Panel3D })));

/** Měřítko čelního pohledu: px na modul (17,5 mm) a výška řady. */
const MOD = 36;
const ROW_H = 120;
const PAD = 24;

const width = railWidth;
/** Vložka je větší, než snese pojistková svorka ze soupisu. */
const overTerminal = (a: number | null | undefined) => (a ?? 0) > FUSE_TERMINAL.maxA;

/** Pohled Rozvaděč (M5a): výběr rozvaděče, skříň, čelní pohled s DIN lištami a přetahováním. */
export function PanelView() {
  const { t } = useTranslation();
  const { project: p, dispatch, panelViewId, setPanelViewId } = useProjectStore();
  const panels = Object.values(p.panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  const panel = (panelViewId && p.panels[panelViewId]) || panels[0] || null;
  const selected = useProjectStore((s) => s.panelSelection);
  const setSelected = useProjectStore((s) => s.setPanelSelection);
  const sub = useProjectStore((s) => s.panelSub);
  const [showWiring, setShowWiring] = useState(true);
  const [zoomHost, setZoomHost] = useState<HTMLElement | null>(null);
  const circuitRows = useCircuitRows(panel?.id ?? null);
  const wiring = useMemo(
    () => (panel ? panelWiring(p, panel.id, circuitRows) : null),
    [p, panel, circuitRows],
  );
  const setSub = useProjectStore((s) => s.setPanelSub);
  const [importOpen, setImportOpen] = useState(false);
  const [note, setNote] = useState<PlaceNote | null>(null);
  useEffect(() => setNote(null), [panel?.id, sub]);
  const links = useMemo(() => (selected ? panelDeviceLinks(p, selected) : null), [p, selected]);
  const related = useMemo(() => new Set(links ? [...links.above, ...links.below] : []), [links]);
  // vybraný přístroj je po přepnutí části vidět
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      main.current
        ?.querySelector('.pf-dev.selected, .sld-hit.selected, tr.selected')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [sub]);

  if (!panel)
    return (
      <div className="panel-view" data-testid="panel-view">
        <p className="hint">{t('panelView.none')}</p>
      </div>
    );

  const devices = railDevices(p, panel.id);
  // klik na pojistku vybere aktor, kterému patří
  const select = (id: Id | null) => setSelected(id && (fuseOwner(id) ?? id));
  const preview = previewPanelLayout(p, panel.id);
  const e = panel.enclosure;
  const rows = e.rows ?? preview.rows;
  const perRow = e.modulesPerRow ?? preview.modulesPerRow;
  const enclosed = e.rows !== null && e.modulesPerRow !== null;
  const placed = devices.filter((d) => d.slot && d.slot.row < rows);
  const unplaced = devices.filter((d) => !d.slot || d.slot.row >= rows);
  const used = placed.reduce((s, d) => s + width(d), 0);
  const size = { rows, perRow };
  const sel = selected ? p.panelDevices[selected] : undefined;
  const pending = devices.filter((d) => d.review === 'pending');
  const openPanel = (id: Id, device: Id | null) => {
    setPanelViewId(id);
    setSelected(device);
  };
  const place = (pd: RailItem, row: number, index: number) => {
    const at = checkPlacement(p, pd, row, index, { size });
    if (!at.refusal) dispatch(movePanelDevice({ id: pd.id, row, index }));
    const text = placementText(t, at);
    setNote({ text: at.refusal ? text : `${pd.label}: ${text}`, bad: at.refusal !== null });
  };
  const insert = (item: PanelItem, slot?: { row: number; index: number }) => {
    const id = ids.next();
    const label = nextPanelDeviceLabel(p, panel.id, item.kind);
    dispatch(
      addPanelDevice({
        id,
        panelId: panel.id,
        ...item,
        label,
        ...(slot ? { slot } : { place: true }),
      }),
    );
    const added = useProjectStore.getState().project.panelDevices[id];
    if (!added) return;
    // vybrat nový přístroj, ať jde rovnou nastavit
    setSelected(id);
    const at = added.slot && { row: added.slot.row, index: added.slot.index, w: width(added) };
    setNote({
      text: at
        ? `${label}: ${placementText(t, { ...at, moved: [], others: {}, refusal: null })}`
        : t('panelView.noRoom', { label, n: width(added) }),
      bad: !at,
    });
  };

  return (
    <div className="panel-view" data-testid="panel-view">
      <aside className="panel-view-side">
        <SelectField
          label={t('panelView.panel')}
          value={panel.id}
          testId="panel-view-select"
          options={panels.map((x) => [x.id, x.label || '?'])}
          onChange={(v) => openPanel(v as Id, null)}
        />
        <div className="row">
          <button
            data-testid="panel-layout"
            onClick={() => dispatch(layoutPanel({ panelId: panel.id }))}
          >
            {t('panelView.layout')}
          </button>
          <button
            data-testid="panel-layout-reset"
            onClick={() => dispatch(layoutPanel({ panelId: panel.id, resetManual: true }))}
          >
            {t('panelView.layoutReset')}
          </button>
        </div>
        <button data-testid="panel-import-open" onClick={() => setImportOpen(true)}>
          {t('panelImport.open')}
        </button>
        {importOpen && (
          <Suspense fallback={null}>
            <PanelImportDialog panelId={panel.id} onClose={() => setImportOpen(false)} />
          </Suspense>
        )}
        <DcBars panelId={panel.id} />
        {pending.length > 0 && (
          <div className="panel-review" data-testid="panel-review">
            <span>{t('panelImport.pending', { count: pending.length })}</span>
            <button
              data-testid="panel-review-accept-all"
              onClick={() => dispatch(acceptPanelReview({ panelId: panel.id }))}
            >
              {t('panelImport.acceptAll')}
            </button>
          </div>
        )}
        <PanelPalette panel={panel} onInsert={insert} />
      </aside>
      <section ref={main} className={`panel-view-main${sub === 'front' ? ' front' : ''}`}>
        <div className="panel-subtabs">
          <Switcher
            kind="tabs"
            label={t('panelView.views')}
            testId="panel-sub-"
            value={sub}
            options={SUB_VIEWS.map((v) => [v, t(`panelView.sub_${v}`)] as const)}
            onChange={setSub}
          />
          {sub === 'front' && (
            <div className="panel-front-tools">
              {enclosed && (
                <span className="meta" data-testid="panel-usage">
                  {t('panelView.usage', {
                    used: used.toLocaleString('cs-CZ'),
                    total: rows * perRow,
                    free: (rows * perRow - used).toLocaleString('cs-CZ'),
                  })}
                </span>
              )}
              <div ref={setZoomHost} />
              <Popover positioning="below-end">
                <PopoverTrigger disableButtonEnhancement>
                  <Button size="small" data-testid="panel-front-menu">
                    {t('panelView.frontMenu')}
                  </Button>
                </PopoverTrigger>
                <PopoverSurface className="panel-front-menu">
                  <label className="check panel-wiring-toggle">
                    <input
                      type="checkbox"
                      data-testid="panel-wiring-toggle"
                      checked={showWiring}
                      onChange={(e) => setShowWiring(e.target.checked)}
                    />
                    {t('panelView.showWiring')}
                  </label>
                  <PanelFrontExports panelId={panel.id} />
                </PopoverSurface>
              </Popover>
            </div>
          )}
        </div>
        {sub === 'schema' && (
          <PanelSchema
            panelId={panel.id}
            selected={selected}
            related={related}
            onSelect={setSelected}
          />
        )}
        {sub === '3d' && (
          <Suspense fallback={<p className="hint">{t('panel3d.loading')}</p>}>
            <Panel3D panelId={panel.id} selected={selected} onSelect={select} wiring={wiring} />
          </Suspense>
        )}
        {sub === 'loads' && (
          <LoadBalance panelId={panel.id} selected={selected} onSelect={setSelected} />
        )}
        {sub === 'protection' && (
          <Protection panelId={panel.id} selected={selected} onSelect={setSelected} />
        )}
        {sub === 'check' && <PanelCheck panelId={panel.id} wiring={wiring} />}
        {sub === 'circuits' && (
          <CircuitTableView
            panelId={panel.id}
            selected={selected}
            related={related}
            onSelect={setSelected}
          />
        )}
        {sub === 'front' && (
          <>
            {!enclosed && (
              <p className="meta" data-testid="panel-usage">
                {t('panelView.usageNoEnclosure', {
                  rows: preview.rows,
                  perRow: preview.modulesPerRow,
                })}
              </p>
            )}
            <Issues
              issues={preview.issues}
              panelId={panel.id}
              labelOf={(id) => devices.find((d) => d.id === id)?.label ?? '?'}
            />
            <Front
              panelId={panel.id}
              rows={rows}
              perRow={perRow}
              devices={placed}
              selected={selected}
              onSelect={select}
              onFusePark={(id) => dispatch(parkPanelFuse({ id }))}
              related={related}
              onMove={place}
              onAdd={insert}
              note={note}
              onNote={setNote}
              wiring={showWiring ? wiring : null}
              zoomHost={zoomHost}
            />
            {unplaced.length > 0 && (
              <div className="panel-unplaced" data-testid="panel-unplaced">
                <h4>{t('panelView.unplaced')}</h4>
                <p className="hint">{t('panelView.unplacedHint')}</p>
                <div className="row">
                  {unplaced.map((d) => (
                    <button
                      key={d.id}
                      data-entity={d.id}
                      className={selected === d.id ? 'active' : ''}
                      onClick={() => setSelected(d.id)}
                    >
                      {d.label || '?'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>
      <aside className="panel-view-side right" aria-label={t('panel.properties')}>
        {sel && sel.panelId === panel.id && links && (
          <DeviceDetail
            pd={sel}
            size={size}
            links={links}
            rows={circuitRows}
            wiring={wiring}
            onPlace={place}
            onSub={setSub}
            onOpen={openPanel}
          />
        )}
        {selected === INCOMING && (
          <fieldset data-testid="incoming-detail">
            <legend>{t('panelView.incoming')}</legend>
            {panel.feedDeviceId === null ? (
              <SelectField
                label={t('panelView.network')}
                value={p.network}
                testId="incoming-network"
                options={INCOMING_NETWORKS.map(
                  (n) => [n, t(`panelView.network_${n}`)] as [string, string],
                )}
                onChange={(v) => dispatch(updateProjectSettings({ network: v as NetworkType }))}
              />
            ) : (
              <p className="hint">
                {t('panelView.incomingSub', {
                  from: (() => {
                    const f = p.panelDevices[panel.feedDeviceId];
                    return f ? `${p.panels[f.panelId]?.label ?? '?'}/${f.label}` : '?';
                  })(),
                })}
              </p>
            )}
          </fieldset>
        )}
        {/* u vybraného přístroje se rozvaděč sbalí, otevřít ho jde kdykoli */}
        <details key={sel ? 'device' : 'panel'} className="panel-card" open={!sel}>
          <summary data-testid="panel-card">
            {t('topology.panel', { label: panel.label || '?' })}
          </summary>
          <PanelCard key={panel.id} panel={panel} onOpen={openPanel} />
        </details>
      </aside>
    </div>
  );
}

function Issues(props: { issues: LayoutIssue[]; panelId: Id; labelOf: (id: string) => string }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  if (!props.issues.length) return null;
  return (
    <ul className="panel-issues" data-testid="panel-issues">
      {props.issues.map((i, n) => (
        <li key={n}>
          {i.kind === 'noSpace' &&
            (i.suggested ? (
              <>
                {t('panelView.issue_noSpaceSuggest', {
                  missing: i.missingModules,
                  rows: i.suggested.rows,
                  perRow: i.suggested.modulesPerRow,
                })}{' '}
                <button
                  data-testid="panel-use-suggested"
                  onClick={() =>
                    dispatch(
                      updateEnclosure({
                        panelId: props.panelId,
                        rows: i.suggested!.rows,
                        modulesPerRow: i.suggested!.modulesPerRow,
                      }),
                    )
                  }
                >
                  {t('panelView.useSuggested')}
                </button>
              </>
            ) : (
              t('panelView.issue_noSpace', { missing: i.missingModules })
            ))}
          {i.kind === 'groupSplit' &&
            t('panelView.issue_groupSplit', { label: props.labelOf(i.deviceId) })}
          {i.kind === 'pinnedOutside' &&
            t('panelView.issue_pinnedOutside', { label: props.labelOf(i.deviceId) })}
          {i.kind === 'reserveShort' &&
            t('panelView.issue_reserveShort', { free: i.freeModules, required: i.requiredModules })}
        </li>
      ))}
    </ul>
  );
}

/** Rozměry čelního pohledu podle toho, zda se kreslí zapojení (místo na vodiče a popisky vývodů). */
/** Rozteč vodičů ve svazku a výška hřebenové propojky pod přístroji. */
const LANE = 3;
const COMB_H = 9;
/** Místo pod přístroji, než začne svazek: výstupy přístrojů a hřebenová propojka. */
const COMB_GAP = 20;

function frontGeometry(wiring: boolean, bandH: number, channelLanes: number[]) {
  if (!wiring) return { padX: PAD, padT: PAD, top: 10, rowH: ROW_H, devH: ROW_H - 20 };
  const [first = 0, ...others] = channelLanes;
  const devH = 100;
  return {
    padX: 48,
    padT: 24 + bandH + Math.max(26, first * LANE + 14),
    top: 14,
    devH,
    rowH: devH + Math.max(48, COMB_GAP + Math.max(0, ...others) * LANE + 16),
  };
}

/** Řadová svorka v měřítku lišty (9 px ≈ 4,5 mm, modul 36 px = 17,5 mm) a přívodní svorka. */
const TERM_W = 9;
/** Pojistková svorka 5×20 (8 mm). */
const FUSE_W = 16;
const bodyW = (g: TerminalGroup) => (g.block === 'fuse' ? FUSE_W : TERM_W);
const INC_W = 12;
const TERM_H = 40;
/** Rozestup skupin svorek: nejvýš šířka jedné svorky (popisky jsou proto svisle). */
const TERM_GAP = 7;
const BRIDGE_W = 34;
/** Rozteč sběrných vodičů N a PE pod svorkami. */
const NET_STEP = 3;
/** Šířka znaku popisku skupiny (písmo 9 px). */
const LABEL_CH = 5.4;
/** Zástupné id přívodních svorek ve svorkovnici. */
const INCOMING = '__incoming__' as Id;
/** Sítě, které umí kreslení přívodu hlavního rozvaděče (panelWiring). */
const INCOMING_NETWORKS: NetworkType[] = ['TN-C-S', 'TN-S', 'TT'];
/** Zástupná id přípojnic PE, N (hlavní a za chrániči) a MET ve svorkovnici. */
const BRIDGE_PREFIX = '__bridge_';
const BRIDGE_PE = `${BRIDGE_PREFIX}${PE_BAR_KEY}` as Id;
const BRIDGE_MET = `${BRIDGE_PREFIX}${MET_BAR_KEY}` as Id;
const nBridgeId = (bar: Id | 'main') => `${BRIDGE_PREFIX}${nBarKey(bar)}` as Id;
const isBridge = (id: Id) => id.startsWith(BRIDGE_PREFIX);

/** Přístroje, jejichž póly se kreslí jako svorky nahoře a dole. */
/** Třída barvy vodiče; `V+` nemůže být v názvu třídy. */
const coreClass = (core: string) => (core === 'V+' ? 'vplus' : core.toLowerCase());

const POLE_KINDS = new Set<PanelDevice['kind']>(['mainSwitch', 'meter', 'rcd', 'rcbo', 'breaker']);

const isIncoming = (g: TerminalGroup) => g.panelDeviceId === INCOMING;

/** Svorky vývodu (ne přívod ani přípojnice). */
const isOutput = (g: TerminalGroup) => !isIncoming(g) && !isBridge(g.panelDeviceId);

/** Vodorovná poloha vodiče žíly na spodní hraně svorek skupiny; null = žíla svorku nemá. */
function coreX(g: TerminalGroup, x: number, core: string): number | null {
  const bodies = terminalBodies(g);
  const i = bodies.findIndex((b) => b.includes(core));
  if (i < 0) return null;
  const tiers = bodies[i]!;
  const center = x + i * bodyW(g) + (bodyW(g) - 1) / 2;
  return tiers.length === 1
    ? center
    : center + (tiers.indexOf(core) - (tiers.length - 1) / 2) * (g.block === 'fuse' ? 8 : 2.5);
}

/** Klíč skupiny, na kterou se odkazují konce vodičů (`panelConductors`). */
const endKey = (g: TerminalGroup) =>
  isIncoming(g)
    ? INCOMING_KEY
    : isBridge(g.panelDeviceId)
      ? g.panelDeviceId.slice(BRIDGE_PREFIX.length)
      : terminalKey(g);

/** Rozmístění skupin svorek do řad svorkovnice (zalomí se podle šířky skříně). */
function layoutTerminals(groups: TerminalGroup[], left: number, maxWidth: number) {
  // w = šířka skupiny i s popiskem, x a tw = poloha a šířka samotných svorek
  const out: { g: TerminalGroup; x: number; row: number; w: number; tw: number }[] = [];
  let x = 0;
  let row = 0;
  for (const g of groups) {
    const tw = isBridge(g.panelDeviceId)
      ? BRIDGE_W
      : isIncoming(g)
        ? g.conductors.length * INC_W
        : terminalBodies(g).length * bodyW(g);
    // popisek rozšiřuje jen přívod a přípojnice, řadové svorky ho mají svisle nad sebou
    const w = isOutput(g) ? tw : Math.max(tw, Math.ceil(g.label.length * LABEL_CH));
    if (x > 0 && x + w > maxWidth) {
      row += 1;
      x = 0;
    }
    out.push({ g, x: left + x + (w - tw) / 2, row, w, tw });
    x += w + TERM_GAP;
  }
  return { items: out, rows: groups.length ? row + 1 : 0 };
}

/** Konec vodiče: svorka přístroje, nebo řadová svorka v řadě `termRow`. */
type WirePin = TreePin & { termRow: number | null };
type FrontWire = PlacedConductor<WirePin>;

/** Barvy žil podle ČSN EN 60445: L/L1 hnědá, L2 černá, L3 šedá, N modrá, PE zelenožlutá. */
const TERM_CLASS = (c: string) =>
  c === 'N'
    ? 'n'
    : c === 'PE' || c === 'PEN' || c === 'MET'
      ? 'pe'
      : c === 'L2' || c === 'BK'
        ? 'l2'
        : c === 'L3'
          ? 'l3'
          : /^L/.test(c) || c === 'BN'
            ? 'l1'
            : 'x';

/** Pojistková svorka na liště přístrojů: V+ ze zdroje nahoře, k aktoru dole. */
function RailFuse({ pd, h, label }: { pd: PanelDevice; h: number; label?: boolean }) {
  const { t } = useTranslation();
  const w = FUSE_MODULES * MOD - 2;
  const cx = w / 2;
  const rating = `${pd.ratedCurrentA?.toLocaleString('cs-CZ') ?? '?'} A`;
  return (
    <>
      <rect width={w} height={h} rx={2} className="pf-body" />
      <path d={`M${cx} 5 V${h / 2 - 4}`} className="pf-fuse-line" />
      <rect x={cx - 3} y={14} width={6} height={h / 2 - 24} className="pf-fuse" />
      <circle cx={cx} cy={5} r={3} className="pf-port vplus" />
      <circle cx={cx} cy={h - 5} r={3} className="pf-port vplus" />
      {label && (
        <text transform={`translate(${cx + 2.5} ${h - 12}) rotate(-90)`} className="pf-fuse-label">
          {pd.label}
        </text>
      )}
      <text
        x={cx}
        y={h / 2 - 1}
        className={`pf-fuse-rating ${overTerminal(pd.ratedCurrentA) ? 'over' : ''}`}
      >
        {rating}
      </text>
      <title>
        {[
          `${pd.label} · ${t(overTerminal(pd.ratedCurrentA) ? 'bom.fuseTerminalOver' : 'bom.fuseTerminal')} ${rating}`,
          t('panelView.fuseMoveHint'),
        ].join('\n')}
      </title>
    </>
  );
}

/** Přístroj by puštěním zůstal, kde je. */
const stays = (pd: PanelDevice | undefined, at: Placement) =>
  pd?.slot?.row === at.row && pd.slot.index === at.index;

interface PlaceNote {
  text: string;
  bad: boolean;
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** Čelní pohled: řady DIN lišt, přístroje jako obdélníky, přetažení přichytí na modul. */
function Front(props: {
  panelId: Id;
  rows: number;
  perRow: number;
  devices: PanelDevice[];
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  /** Přístroje před vybraným a za ním. */
  related: ReadonlySet<Id>;
  onMove: (pd: RailItem, row: number, index: number) => void;
  /** Pojistka přetažená zpět mezi řadové svorky. */
  onFusePark: (actuatorId: Id) => void;
  /** Přístroj přetažený z nabídky na lištu. */
  onAdd: (item: PanelItem, slot: { row: number; index: number }) => void;
  /** Výsledek posledního osazení; při tažení ho nahradí náhled. */
  note: PlaceNote | null;
  onNote: (note: PlaceNote | null) => void;
  wiring: PanelWiring | null;
  /** Místo v řádku záložek pro tlačítka přiblížení. */
  zoomHost: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const svgRef = useRef<SVGSVGElement>(null);
  const size = { rows: props.rows, perRow: props.perRow };
  /** Místo, kam by dopadl přístroj tažený z nabídky. */
  const [ghost, setGhost] = useState<Placement | null>(null);
  /**
   * Přípojnice vybraná klikem (`PE`, hlavní N nebo N chrániče): zvýrazní se vše, co je na ni
   * připojené; u PE i lišty, kterými jde PE řadových svorek. Výběr přístroje ji zruší.
   */
  const [shownBar, setShownBar] = useState<Id | null>(null);
  const [drag, setDrag] = useState<{ id: Id; dx: number; dy: number; x: number; y: number } | null>(
    null,
  );
  const incoming: TerminalGroup | null = props.wiring
    ? {
        panelDeviceId: INCOMING,
        channel: 0,
        circuit: '',
        label: props.wiring.incoming.source
          ? t('panelView.incomingFrom', { from: props.wiring.incoming.source })
          : t('sld.supply'),
        cable: null,
        conductors: props.wiring.incoming.conductors,
        block: 'feedThrough',
        nBar: 'main',
        ownNPe: true,
      }
    : null;
  const terms =
    props.wiring && incoming
      ? layoutTerminals(
          [
            incoming,
            // PEN se připojuje na PE přípojnici (ČSN 33 2000-5-54), z ní propojka na N
            {
              panelDeviceId: BRIDGE_PE,
              channel: 0,
              circuit: '',
              label: 'PE',
              cable: null,
              conductors: ['PE'],
              block: 'feedThrough',
              nBar: 'main',
              ownNPe: true,
            },
            ...props.wiring.nBars.map((b): TerminalGroup => ({
              panelDeviceId: nBridgeId(b.id),
              channel: 0,
              circuit: '',
              label: b.label,
              cable: null,
              conductors: ['N'],
              block: 'feedThrough',
              nBar: 'main',
              ownNPe: true,
            })),
            ...(props.wiring.incoming.met
              ? [
                  {
                    panelDeviceId: BRIDGE_MET,
                    channel: 0,
                    circuit: '',
                    label: 'MET',
                    cable: null,
                    conductors: ['MET'],
                    block: 'feedThrough' as const,
                    nBar: 'main' as const,
                    ownNPe: true,
                  },
                ]
              : []),
            ...props.wiring.fuses.filter(
              (f) => !f.railId || !props.devices.some((d) => d.id === f.railId),
            ),
            ...props.wiring.terminals,
          ],
          48,
          props.perRow * MOD,
        )
      : { items: [], rows: 0 };
  // sběrné vodiče N od svorek na jejich N přípojnice (PE svorek jde DIN lištou)
  const tapped = terms.items.filter((it) => isOutput(it.g) && it.g.ownNPe);
  const nets = [
    ...(props.wiring?.nBars ?? []).map((b) => ({
      core: 'N',
      bar: nBridgeId(b.id),
      label: b.label,
      taps: tapped.filter((it) => it.g.nBar === b.id),
    })),
  ].filter((net) => net.taps.length > 0);
  // horní hrana svorek pod nejdelším svislým popiskem, spodní hrana (odtud vedou vodiče)
  // a sběrné vodiče N a PE pod rozdělením PEN
  const labelH = Math.max(
    0,
    ...terms.items.filter((it) => isOutput(it.g)).map((it) => it.g.label.length * LABEL_CH + 4),
  );
  const TERM_TOP = Math.max(14, Math.ceil(labelH));
  const TERM_BOTTOM = TERM_TOP + TERM_H;
  const NET_TOP = TERM_BOTTOM + 24;
  const termRowH = NET_TOP + nets.length * NET_STEP + 4;
  const byId = new Map(props.devices.map((d) => [d.id, d]));

  // polohy svorek přístroje od jeho levého kraje (kreslený obdélník je o 2 px užší než moduly)
  const devW = (pd: PanelDevice) => width(pd) * MOD - 2;
  const poleDx = (pd: PanelDevice, pole: string | null) =>
    poleShare(props.wiring, pd, pole) * devW(pd);

  // --- stromeček: všechny vodiče ve společném svazku, pořadí bez zbytečného křížení
  // (při tažení přístroje vodiče zůstávají na jeho místě, přerovnají se po puštění)
  const slotX = (pd: PanelDevice) => 48 + pd.slot!.index * MOD;
  const pinOf = (e: ConductorEnd): WirePin | null => {
    if (e.at === 'device') {
      const pd = byId.get(e.deviceId);
      return pd
        ? {
            channel: pd.slot!.row + (e.bottom ? 1 : 0),
            side: e.bottom ? 'top' : 'bottom',
            x: slotX(pd) + e.share * devW(pd),
            termRow: null,
          }
        : null;
    }
    const it = terms.items.find((t) => endKey(t.g) === e.key);
    if (!it) return null;
    let x: number | null;
    if (e.at === 'bar') x = it.x + e.share * (it.tw - 2);
    else if (!isIncoming(it.g)) x = coreX(it.g, it.x, e.core ?? '');
    else {
      const lines = it.g.conductors.filter((c) => /^L/.test(c)).length || 1;
      const k = e.core ? it.g.conductors.indexOf(e.core) : -1;
      x = k >= 0 ? it.x + k * INC_W + (INC_W - 2) / 2 : it.x + (lines * INC_W) / 2 - 1;
    }
    return x === null ? null : { channel: 0, side: 'top', x, termRow: it.row };
  };
  // propojky přípojnic a N svorek vedou nad žlabem, kreslí se zvlášť
  const wires: FrontWire[] = (props.wiring ? panelConductors(props.wiring, props.devices) : [])
    .filter((w) => w.use !== 'bar' && w.use !== 'tap')
    .flatMap((w) => {
      const start = pinOf(w.from);
      const end = pinOf(w.to);
      return start && end ? [{ ...w, start, end }] : [];
    });
  const treeInput = {
    nets: conductorNets(wires),
    bounds: { left: 38, right: 48 + props.perRow * MOD + 10, step: LANE, channels: props.rows + 1 },
  };
  // výpočet jen při změně zapojení, ne při každém pohybu myši
  const treeKey = JSON.stringify(treeInput);
  const tree = useMemo(() => {
    const { nets: n, bounds } = JSON.parse(treeKey) as typeof treeInput;
    return planTree(n, bounds);
  }, [treeKey]);

  const g = frontGeometry(props.wiring !== null, terms.rows * termRowH, tree.channelLanes);
  const W =
    g.padX * 2 +
    props.perRow * MOD +
    (props.wiring ? Math.max(0, tree.tracks.right * LANE - 24) : 0);
  const H = g.padT + props.rows * g.rowH + (props.wiring ? 8 : g.padT);
  const rowTop = (r: number) => g.padT + r * g.rowH;
  const laneY = (channel: number, lane: number) =>
    channel === 0
      ? 24 + terms.rows * termRowH + 8 + lane * LANE
      : rowTop(channel - 1) + g.top + g.devH + COMB_GAP + lane * LANE;
  /** Svislý svazek: vpravo se skříň rozšíří, vlevo se při mnoha vodičích zhustí. */
  const trackX = (n: Pick<TreeNet, 'gutter'>, track: number | null) =>
    track === null
      ? null
      : n.gutter === 'right'
        ? treeInput.bounds.right + track * LANE
        : treeInput.bounds.left - track * Math.min(LANE, 30 / Math.max(1, tree.tracks.left));
  const pinY = (q: WirePin) =>
    q.termRow !== null
      ? 24 + q.termRow * termRowH + TERM_BOTTOM
      : q.side === 'top'
        ? rowTop(q.channel - 1) + g.top + g.devH
        : rowTop(q.channel) + g.top;
  const wirePath = (w: FrontWire) => {
    const route = tree.routes[w.net]!;
    const mid = treePath(w.start, w.end, route, trackX(w, route.track), laneY);
    const all = [{ x: w.start.x, y: pinY(w.start) }, ...mid, { x: w.end.x, y: pinY(w.end) }];
    return all.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join(' ');
  };
  // obsazené vstupy binárních vstupů (vodiče kontaktů do svorek nevedou přes řadové svorky)
  const connections = useProjectStore((s) => s.project.connections);
  const usedInputs = new Set(
    Object.values(connections).flatMap((c) =>
      c.to.kind === 'panelDevice' && byId.get(c.to.panelDeviceId)?.kind === 'knxBinaryInput'
        ? [`${c.to.panelDeviceId}#${c.to.channel}`]
        : [],
    ),
  );
  const pick = (id: Id | null) => {
    setShownBar(null);
    props.onSelect(id);
  };
  const toLocal = (ev: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) * W) / r.width, y: ((ev.clientY - r.top) * H) / r.height };
  };
  const snap = (x: number, yCenter: number, step = 1) => ({
    row: Math.max(0, Math.min(props.rows - 1, Math.floor((yCenter - g.padT) / g.rowH))),
    index: Math.max(0, Math.round((x - g.padX) / MOD / step) * step),
  });
  /** Místo pro přístroj tažený z nabídky: jeho střed pod kurzorem, uvnitř lišty. */
  const dropSlot = (ev: React.DragEvent, item: PanelItem): Placement => {
    const q = toLocal(ev);
    const pd = newRailItem(project, props.panelId, {
      ...item,
      label: t(`panelDevice.kind.${item.kind}`),
    });
    const at = snap(q.x - (width(pd) * MOD) / 2, q.y);
    const index = Math.min(at.index, Math.max(0, props.perRow - width(pd)));
    return checkPlacement(project, pd, at.row, index, { size });
  };
  // při tažení se sousedé rozestoupí už v náhledu
  // (pojistka tažená ze svorek ještě na liště není)
  const dragOwner = drag ? fuseOwner(drag.id) : null;
  const ownerDevice = dragOwner ? byId.get(dragOwner) : undefined;
  const dragged = drag
    ? (byId.get(drag.id) ??
      (ownerDevice ? fuseDevice(ownerDevice, dcFuse(project, ownerDevice)?.fuseA) : undefined))
    : undefined;
  /** Tažená pojistka je nad svorkami, ne nad lištami přístrojů. */
  const overTerminals = (d: { y: number }) => d.y + g.devH / 2 < g.padT;
  const target =
    drag && dragged && !(dragOwner && overTerminals(drag))
      ? snap(drag.x, drag.y + g.devH / 2, dragOwner ? FUSE_MODULES : 1)
      : null;
  /** Kde by přístroj při puštění skončil. */
  const plan =
    target && dragged
      ? checkPlacement(
          project,
          dragged,
          target.row,
          Math.min(target.index, Math.max(0, props.perRow - width(dragged))),
          { size },
        )
      : ghost;
  const spread = plan && !plan.refusal ? plan : null;
  const moving = drag !== null && plan !== null && !stays(dragged, plan);
  const pos = (pd: PanelDevice) => {
    const dragging = drag?.id === pd.id;
    return {
      x: dragging ? drag.x : g.padX + (spread?.others[pd.id] ?? pd.slot!.index) * MOD,
      y: dragging ? drag.y : rowTop(pd.slot!.row) + g.top,
    };
  };
  // zvýraznění vodičů vybraného přístroje (nebo přívodu): jeho vodiče zesílí, ostatní zesvětlají
  const sel = props.selected;
  const bar = sel === null ? shownBar : null;
  const shown = bar;
  const hl = (...ids: (Id | null | undefined)[]) =>
    sel === null ? (bar ? 'dim' : '') : ids.some((id) => (id ?? INCOMING) === sel) ? 'hl' : 'dim';
  /** Totéž pro vodič, který končí na některé z přípojnic `bars`. */
  const hlBar = (bars: Id[], ...ids: (Id | null | undefined)[]) =>
    bar ? (bars.includes(bar) ? 'hl' : 'dim') : hl(...ids);
  /** N přípojnice, na které vodič z výpočtu tras končí. */
  const barsOf = (w: FrontWire): Id[] =>
    [w.from, w.to].flatMap((e) => (e.at === 'bar' ? [`${BRIDGE_PREFIX}${e.key}` as Id] : []));
  // lišty, po kterých jde PE svorek vybraného přístroje (u chrániče i obvodů pod ním) na PE přípojnici
  const peTaps = tapped.filter((it) => {
    if (!it.g.conductors.includes('PE')) return false;
    const pd = byId.get(it.g.panelDeviceId);
    return sel === null
      ? bar === BRIDGE_PE
      : pd !== undefined && (pd.id === sel || it.g.nBar === sel);
  });
  const peBar = terms.items.find((it) => it.g.panelDeviceId === BRIDGE_PE);
  const peRows = peTaps.length
    ? [...new Set([peBar?.row ?? 0, ...peTaps.map((it) => it.row)])].sort((a, b) => a - b)
    : [];

  const said =
    plan && (ghost || moving) ? { text: placementText(t, plan), bad: !!plan.refusal } : props.note;
  return (
    <>
      <ZoomBox width={W} testId="panel-zoom" barHost={props.zoomHost}>
        {(zoom) => (
          <svg
            ref={svgRef}
            className="panel-front"
            data-testid="panel-front"
            viewBox={`0 0 ${W} ${H}`}
            width={W}
            height={H}
            style={zoom === null ? undefined : { width: W * zoom, maxWidth: 'none' }}
            onPointerMove={(ev) => {
              if (!drag) return;
              const q = toLocal(ev);
              setDrag({ ...drag, x: q.x - drag.dx, y: q.y - drag.dy });
            }}
            onPointerUp={() => {
              if (!drag) return;
              setDrag(null);
              if (dragOwner && overTerminals(drag)) {
                if (dragged?.slot) props.onFusePark(dragOwner);
                return;
              }
              if (dragged && target && moving)
                props.onMove(
                  dragged,
                  target.row,
                  Math.min(target.index, Math.max(0, props.perRow - width(dragged))),
                );
            }}
            onPointerLeave={() => setDrag(null)}
            onDragOver={(ev) => {
              if (!panelDrag.item || !ev.dataTransfer.types.includes(PANEL_DRAG_TYPE)) return;
              ev.preventDefault();
              const at = dropSlot(ev, panelDrag.item);
              ev.dataTransfer.dropEffect = at.refusal ? 'none' : 'copy';
              if (JSON.stringify(at) !== JSON.stringify(ghost)) setGhost(at);
              if (props.note) props.onNote(null);
            }}
            onDragLeave={(ev) => {
              if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
              // nepřípustné puštění prohlížeč ohlásí jen odchodem, důvod zůstane napsaný
              if (ghost?.refusal) props.onNote({ text: ghost.refusal, bad: true });
              setGhost(null);
            }}
            onDrop={(ev) => {
              const item = panelDrag.item;
              setGhost(null);
              if (!item || !ev.dataTransfer.types.includes(PANEL_DRAG_TYPE)) return;
              ev.preventDefault();
              const at = dropSlot(ev, item);
              if (at.refusal) props.onNote({ text: at.refusal, bad: true });
              else props.onAdd(item, { row: at.row, index: at.index });
            }}
          >
            <defs>
              {/* zelenožlutý ochranný vodič */}
              <pattern
                id="pf-pe-stripes"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="8" height="8" fill="#16a34a" />
                <rect width="4" height="8" fill="#facc15" />
              </pattern>
            </defs>
            <rect
              x={1}
              y={1}
              width={W - 2}
              height={H - 2}
              rx={8}
              className="pf-box"
              onClick={() => pick(null)}
            />
            {Array.from({ length: props.rows }, (_, r) => (
              <g key={r}>
                <rect
                  x={g.padX - 6}
                  y={rowTop(r) + g.top + g.devH / 2 - 9}
                  width={props.perRow * MOD + 12}
                  height={18}
                  className="pf-rail"
                />
                {Array.from({ length: props.perRow }, (_, i) => (
                  <rect
                    key={i}
                    data-testid="panel-slot"
                    data-row={r}
                    data-index={i}
                    onClick={() => {
                      const pd = props.selected && project.panelDevices[props.selected];
                      if (pd) props.onMove(pd, r, i);
                    }}
                    x={g.padX + i * MOD + 2}
                    y={rowTop(r) + g.top + 4}
                    width={MOD - 4}
                    height={g.devH - 8}
                    className="pf-free"
                  />
                ))}
              </g>
            ))}
            {props.wiring && (
              <g className="pf-wiring" data-testid="panel-wiring">
                {/* kabelové žlaby, ve kterých svazky vedou */}
                {tree.channelLanes.map((n, c) =>
                  n > 0 || c === 0 ? (
                    <rect
                      key={`duct-${c}`}
                      x={g.padX - 6}
                      y={laneY(c, 0) - 5}
                      width={props.perRow * MOD + 12}
                      height={Math.max(n - 1, 3) * LANE + 10}
                      className="pf-duct"
                    >
                      <title>{t('panelView.duct')}</title>
                    </rect>
                  ) : null,
                )}
                {props.wiring.links.map((l, i) => {
                  const to = byId.get(l.to);
                  const from = l.from ? byId.get(l.from) : null;
                  if (!to || from === undefined || l.kind === 'busbar') return null;
                  const ph = conductorPhases(props.wiring, l.to);
                  const own = wires.filter((w) => w.link === l);
                  return (
                    <g
                      key={i}
                      data-testid="panel-wire"
                      data-from={from?.label ?? ''}
                      data-to={to.label}
                      data-kind={l.kind}
                      data-phases={ph.filter(Boolean).join(',')}
                    >
                      {own.map((w, j) => (
                        <path
                          key={j}
                          data-core={w.core}
                          className={`pf-wire ${l.kind} ${coreClass(w.core)} ${hl(l.from, l.to)}`}
                          d={wirePath(w)}
                        />
                      ))}
                      <title>
                        {[
                          t(`panelView.link_${l.kind}`, {
                            from: from?.label ?? t('sld.supply'),
                            to: to.label,
                          }),
                          l.kind === 'dc' || l.kind === 'dcParallel'
                            ? 'V+, GND'
                            : ph[0]
                              ? ph.join(', ')
                              : t('panelView.phaseUnknown'),
                        ].join('\n')}
                      </title>
                    </g>
                  );
                })}
              </g>
            )}
            {props.devices.map((pd) => {
              const w = width(pd);
              const { x, y } = pos(pd);
              return (
                <g
                  key={pd.id}
                  data-testid="panel-front-device"
                  data-entity={pd.id}
                  data-nopan
                  tabIndex={0}
                  role="button"
                  aria-pressed={props.selected === pd.id}
                  aria-label={`${pd.label || '?'}, ${t(`panelDevice.kind.${pd.kind}`)}, ${placementText(
                    t,
                    { ...pd.slot!, w, moved: [], others: {}, refusal: null },
                  )}`}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      // vybraný přístroj Enter otevře
                      if (props.selected === pd.id && ev.key === 'Enter') focusDetail();
                      else pick(fuseOwner(pd.id) ?? pd.id);
                    }
                    const dir = ARROWS[ev.key];
                    if (!dir || ev.ctrlKey || ev.metaKey || ev.altKey) return;
                    ev.preventDefault();
                    pick(fuseOwner(pd.id) ?? pd.id);
                    if (pd.locked)
                      return props.onNote({ text: t('panelView.lockedPlace'), bad: true });
                    const at = stepPlacement(project, pd.id, dir, size);
                    if (at) props.onMove(pd, at.row, at.index);
                    else
                      props.onNote({ text: t('panelView.noStep', { label: pd.label }), bad: true });
                  }}
                  data-label={pd.label}
                  data-row={pd.slot!.row}
                  data-index={pd.slot!.index}
                  data-review={pd.review ?? undefined}
                  className={`pf-dev ${props.selected === pd.id ? 'selected' : props.related.has(pd.id) ? 'related' : ''} ${pd.slot!.manual ? 'manual' : ''} ${pd.review === 'pending' ? 'pending' : ''}`}
                  transform={`translate(${x} ${y})`}
                  onPointerDown={(ev) => {
                    pick(pd.id);
                    // Pravé tlačítko musí otevřít nabídku přístroje, zachycení by ji poslalo na SVG.
                    if (ev.button !== 0) return;
                    try {
                      svgRef.current?.setPointerCapture(ev.pointerId);
                    } catch {
                      // syntetická událost bez platného ukazatele – přetažení funguje i bez zachycení
                    }
                    if (pd.locked) return;
                    const q = toLocal(ev);
                    setDrag({ id: pd.id, dx: q.x - x, dy: q.y - y, x, y });
                  }}
                >
                  {fuseOwner(pd.id) ? (
                    <RailFuse pd={pd} h={g.devH} label />
                  ) : (
                    <>
                      <rect
                        width={w * MOD - 2}
                        height={g.devH}
                        rx={3}
                        style={{ fill: KIND_COLOR[pd.kind] ?? '#f8fafc' }}
                      />
                      <rect
                        x={4}
                        y={g.devH / 2 - 10}
                        width={w * MOD - 10}
                        height={20}
                        className="pf-face"
                      />
                      {props.wiring &&
                        POLE_KINDS.has(pd.kind) &&
                        devicePoles(props.wiring, pd).flatMap((pole) =>
                          [5, g.devH - 5].map((cy) => (
                            <circle
                              key={`${pole}-${cy}`}
                              cx={poleDx(pd, pole)}
                              cy={cy}
                              r={3}
                              data-testid="pf-port"
                              data-pole={pole}
                              className={`pf-port ${pole === 'N' ? 'n' : ''}`}
                            />
                          )),
                        )}
                      {props.wiring &&
                        isMainsPsu(pd) &&
                        devicePoles(props.wiring, pd).map((pole) => (
                          <circle
                            key={pole}
                            cx={poleDx(pd, pole)}
                            cy={g.devH - 5}
                            r={3}
                            data-testid="pf-port"
                            data-pole={pole}
                            className={`pf-port ${pole === 'N' ? 'n' : ''}`}
                          />
                        ))}
                      {props.wiring &&
                        (pd.kind === 'knxActuator' || pd.kind === 'knxBinaryInput') && (
                          <>
                            {pd.kind === 'knxActuator' &&
                              !isLedActuator(pd) &&
                              // žaluziový aktor má dole napájení elektroniky L a N
                              (isBlindActuator(pd) ? ['L', 'N'] : ['L']).map((pole) => (
                                <circle
                                  key={pole}
                                  cx={poleDx(pd, pole)}
                                  cy={g.devH - 5}
                                  r={3}
                                  data-testid="pf-port"
                                  data-pole={pole}
                                  className={`pf-port ${pole === 'N' ? 'n' : ''}`}
                                />
                              ))}
                            {isBlindActuator(pd) &&
                              Array.from({ length: pd.channels ?? 0 }, (_, c) =>
                                BLIND_TERMINALS.map((core, j) => (
                                  <circle
                                    key={`${c}-${core}`}
                                    cx={channelShare(props.wiring, pd, c + 1, j, 3) * devW(pd)}
                                    cy={5}
                                    r={2.5}
                                    data-testid="pf-port"
                                    data-pole={`${channelName(c + 1)}${core === 'L' ? 'L' : core === 'BK' ? '▲' : '▼'}`}
                                    className={`pf-port${core === 'L' ? '' : usedInputs.has(`${pd.id}#${c + 1}`) ? ' used' : ''}`}
                                  >
                                    <title>
                                      {t(`panelView.blindTerminal.${core}`, {
                                        channel: channelName(c + 1),
                                      })}
                                    </title>
                                  </circle>
                                )),
                              )}
                            {!isBlindActuator(pd) &&
                              Array.from({ length: pd.channels ?? 0 }, (_, c) => (
                                <circle
                                  key={c}
                                  cx={channelShare(props.wiring, pd, c + 1) * devW(pd)}
                                  cy={5}
                                  r={3}
                                  data-testid="pf-port"
                                  data-pole={isLedActuator(pd) ? channelName(c + 1) : undefined}
                                  className={`pf-port${usedInputs.has(`${pd.id}#${c + 1}`) ? ' used' : ''}`}
                                />
                              ))}
                          </>
                        )}
                      {props.wiring && (isLedActuator(pd) || pd.kind === 'dcSupply') && (
                        <>
                          {(['V+', 'GND'] as const).map((pole) => (
                            <circle
                              key={pole}
                              cx={dcShare(props.wiring, pd, pole) * devW(pd)}
                              cy={5}
                              r={3}
                              data-testid="pf-port"
                              data-pole={pole}
                              className={`pf-port ${coreClass(pole)}`}
                            />
                          ))}
                          {[
                            ...(isLedActuator(pd)
                              ? Array.from({ length: pd.channels ?? 0 }, (_, c) => ({
                                  name: channelName(c + 1),
                                  at: channelShare(props.wiring, pd, c + 1),
                                }))
                              : []),
                            ...(['V+', 'GND'] as const).map((name) => ({
                              name,
                              at: dcShare(props.wiring, pd, name),
                            })),
                          ].map((q) => (
                            <text key={q.name} x={q.at * devW(pd)} y={14} className="pf-port-name">
                              {q.name}
                            </text>
                          ))}
                        </>
                      )}
                      {props.wiring && hasKnxTerminal(pd) && (
                        <g
                          transform={`translate(${knxShare(pd) * devW(pd)} ${g.devH - 8})`}
                          data-testid="pf-knx"
                        >
                          <rect x={-6} width={6} height={7} className="pf-knx minus" />
                          <rect width={6} height={7} className="pf-knx plus" />
                          <title>{t('panelView.knxTerminal')}</title>
                        </g>
                      )}
                      <text
                        x={(w * MOD - 2) / 2}
                        y={
                          !props.wiring ? 16 : isLedActuator(pd) || pd.kind === 'dcSupply' ? 27 : 22
                        }
                        className="pf-label"
                      >
                        {pd.label || '?'}
                      </text>
                      {pd.phases && (
                        <text
                          x={(w * MOD - 2) / 2}
                          y={props.wiring ? 34 : 30}
                          className="pf-phase"
                          data-testid="pf-phase"
                        >
                          {phaseText(pd.phases)}
                        </text>
                      )}
                      <text
                        x={(w * MOD - 2) / 2}
                        y={g.devH - (props.wiring ? 13 : 8)}
                        className="pf-meta"
                      >
                        {meta(t, pd)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            {drag && dragged && !byId.has(drag.id) && (
              <g
                transform={`translate(${drag.x} ${drag.y})`}
                className="pf-dev"
                data-testid="pf-fuse-drag"
              >
                <RailFuse pd={dragged} h={g.devH} label />
              </g>
            )}
            {props.wiring && (
              <g className="pf-wiring">
                {/* hřebenová propojka chrániče: jedno izolované těleso pod přístroji, ven jdou jen zuby */}
                {panelCombs(props.wiring, props.devices).map(({ from: rcd, to, phases, teeth }) => {
                  const top = rowTop(rcd.slot!.row) + g.top + g.devH;
                  const cls = hl(rcd.id, ...to.map((d) => d.id));
                  const at = teeth.map((q) => {
                    const pd = byId.get(q.deviceId)!;
                    return { ...q, x: slotX(pd) + q.share * devW(pd) };
                  });
                  const xs = at.map((q) => q.x);
                  return (
                    <g
                      key={rcd.id}
                      data-testid="panel-busbar"
                      data-from={rcd.label}
                      data-phases={phases.join(',')}
                    >
                      {at.map((q) => (
                        <line
                          key={`${q.core}-${q.deviceId}`}
                          data-phase={q.core}
                          x1={q.x}
                          y1={top - 2}
                          x2={q.x}
                          y2={top + 6}
                          className={`pf-busbar-tooth ${q.core.toLowerCase()} ${hl(rcd.id, q.deviceId)}`}
                        />
                      ))}
                      <rect
                        x={Math.min(...xs) - 6}
                        y={top + 5}
                        width={Math.max(...xs) - Math.min(...xs) + 12}
                        height={COMB_H}
                        rx={2}
                        className={`pf-busbar ${cls}`}
                      />
                      <title>{t('panelView.link_busbar', { from: rcd.label })}</title>
                    </g>
                  );
                })}
                {/* svorkovnice vývodů nahoře ve skříni: kabely končí na svorkách podle svých žil */}
                <g data-testid="panel-terminals">
                  {/* řadové svorky jsou ve skutečnosti na vlastní DIN liště nahoře ve skříni */}
                  {Array.from({ length: terms.rows }, (_, r) => (
                    <rect
                      key={`rail-${r}`}
                      data-testid="panel-terminal-rail"
                      x={g.padX - 6}
                      y={24 + r * termRowH + TERM_TOP + TERM_H / 2 - 9}
                      width={props.perRow * MOD + 12}
                      height={18}
                      className="pf-rail"
                    />
                  ))}
                  {peRows.map((r) => (
                    <rect
                      key={`pe-${r}`}
                      data-testid="panel-rail-pe"
                      data-row={r}
                      x={g.padX - 6}
                      y={24 + r * termRowH + TERM_TOP + TERM_H / 2 - 9}
                      width={props.perRow * MOD + 12}
                      height={18}
                      className="pf-rail-pe"
                    >
                      <title>{t('panelView.railPe')}</title>
                    </rect>
                  ))}
                  {peRows.length > 0 && (
                    <text
                      x={W - 12}
                      y={18}
                      className="pf-rail-pe-note"
                      data-testid="panel-rail-pe-note"
                    >
                      {t('panelView.railPe')}
                    </text>
                  )}
                  <text x={12} y={18} className="pf-term-title">
                    {t('panelView.terminals')}
                    <tspan className="pf-term-count" data-testid="panel-terminal-blocks">
                      {(['lnpe', 'll', 'feedThrough', 'fuse'] as const)
                        .filter((k) => props.wiring!.blocks[k] > 0)
                        .map(
                          (k) => ` · ${t(`panelView.blocks.${k}`, { n: props.wiring!.blocks[k] })}`,
                        )
                        .join('')}
                    </tspan>
                  </text>
                  {terms.items.map(({ g: tg, x, row, tw }, k) => {
                    const ty = 24 + row * termRowH;
                    if (isBridge(tg.panelDeviceId)) {
                      const c = tg.conductors[0]!;
                      const n =
                        c === 'MET'
                          ? null
                          : c === 'N'
                            ? (props.wiring!.nBars.find((b) => nBridgeId(b.id) === tg.panelDeviceId)
                                ?.count ?? 0)
                            : props.wiring!.peCount;
                      return (
                        <g
                          key={tg.panelDeviceId}
                          data-testid={c === 'MET' ? 'panel-met' : 'panel-bridge'}
                          data-kind={c}
                          data-label={tg.label}
                          data-count={n ?? undefined}
                          data-rail={c === 'PE' ? props.wiring!.peRail : undefined}
                          className={`pf-term-group incoming ${bar === tg.panelDeviceId ? 'bar-shown' : ''}`}
                          onClick={() => {
                            if (c === 'MET') return;
                            props.onSelect(null);
                            setShownBar(bar === tg.panelDeviceId ? null : tg.panelDeviceId);
                          }}
                        >
                          <text x={x + tw / 2} y={ty + TERM_TOP - 3} className="pf-term-label">
                            {tg.label}
                          </text>
                          <rect
                            x={x}
                            y={ty + TERM_TOP}
                            width={tw - 2}
                            height={TERM_H}
                            rx={3}
                            className={`pf-term pf-bridge ${TERM_CLASS(c)}`}
                          />
                          <text
                            x={x + (tw - 2) / 2}
                            y={ty + TERM_TOP + TERM_H / 2 + 4}
                            className="pf-bridge-count"
                          >
                            {n ?? 'MET'}
                          </text>
                          <title>
                            {c === 'MET'
                              ? t('panelView.met')
                              : [
                                  t('panelView.bridgeCount', { c: tg.label, n }),
                                  c === 'PE' && t('panelView.peRail', { n: props.wiring!.peRail }),
                                ]
                                  .filter(Boolean)
                                  .join('\n')}
                          </title>
                        </g>
                      );
                    }
                    const active = props.selected === tg.panelDeviceId;
                    if (tg.block === 'fuse') {
                      const fuse = props.wiring!.fuses.find((f) => f === tg)!;
                      const rating =
                        fuse.fuseA === null ? '? A' : `${fuse.fuseA.toLocaleString('cs-CZ')} A`;
                      return (
                        <g
                          key={`fuse-${tg.panelDeviceId}`}
                          data-testid="panel-fuse"
                          data-label={tg.label}
                          className={`pf-term-group ${active ? 'active' : ''}`}
                          data-nopan
                          onPointerDown={(ev) => {
                            pick(tg.panelDeviceId);
                            if (byId.get(tg.panelDeviceId)?.locked) return;
                            try {
                              svgRef.current?.setPointerCapture(ev.pointerId);
                            } catch {
                              // syntetická událost – viz tažení přístroje
                            }
                            const q = toLocal(ev);
                            const dx = (FUSE_MODULES * MOD) / 2;
                            const dy = g.devH / 2;
                            setDrag({
                              id: fuseRailId(tg.panelDeviceId),
                              dx,
                              dy,
                              x: q.x - dx,
                              y: q.y - dy,
                            });
                          }}
                        >
                          <text
                            transform={`translate(${x + tw / 2 + 2.5} ${ty + TERM_TOP - 3}) rotate(-90)`}
                            className="pf-term-label vertical"
                          >
                            {tg.label}
                          </text>
                          <g transform={`translate(${x} ${ty + TERM_TOP})`}>
                            <rect width={FUSE_W - 1} height={TERM_H} rx={1} className="pf-body" />
                            {/* značka pojistky: obdélník s vodičem procházejícím středem */}
                            <path d={`M${(FUSE_W - 1) / 2} 3 V23`} className="pf-fuse-line" />
                            <rect
                              x={(FUSE_W - 1) / 2 - 3}
                              y={6}
                              width={6}
                              height={14}
                              className="pf-fuse"
                            />
                            <text
                              x={(FUSE_W - 1) / 2}
                              y={33}
                              className={`pf-fuse-rating ${overTerminal(fuse.fuseA) ? 'over' : ''}`}
                            >
                              {rating}
                            </text>
                          </g>
                          <title>
                            {t(
                              overTerminal(fuse.fuseA)
                                ? 'panelView.fuseTitleOver'
                                : 'panelView.fuseTitle',
                              {
                                type: FUSE_TERMINAL.type,
                                fuse: FUSE_TERMINAL.fuse,
                                rating,
                                from: fuse.supplyIds
                                  .map((id) => byId.get(id)?.label ?? '?')
                                  .join(' + '),
                                to: byId.get(tg.panelDeviceId)?.label ?? '?',
                              },
                            )}
                          </title>
                        </g>
                      );
                    }
                    const own = wires.filter((w) => w.group === tg);
                    return (
                      <g
                        key={`${tg.label}-${k}`}
                        data-testid={
                          tg.panelDeviceId === INCOMING ? 'panel-incoming' : 'panel-terminal-group'
                        }
                        data-label={tg.label}
                        data-conductors={tg.conductors.join(',')}
                        className={`pf-term-group ${active ? 'active' : ''} ${tg.panelDeviceId === INCOMING ? 'incoming' : ''}`}
                        onClick={() => pick(tg.panelDeviceId)}
                      >
                        {own.map((w) => (
                          <path
                            key={w.net}
                            d={wirePath(w)}
                            data-core={w.core}
                            className={`pf-out-wire ${coreClass(w.core)} ${hl(...w.ids)}`}
                          />
                        ))}
                        {isIncoming(tg) ? (
                          <text x={x + tw / 2} y={ty + TERM_TOP - 3} className="pf-term-label">
                            {tg.label}
                          </text>
                        ) : (
                          <text
                            transform={`translate(${x + tw / 2 + 2.5} ${ty + TERM_TOP - 3}) rotate(-90)`}
                            className="pf-term-label vertical"
                          >
                            {tg.label}
                          </text>
                        )}
                        {isIncoming(tg)
                          ? tg.conductors.map((c, i) => (
                              <g key={i} transform={`translate(${x + i * INC_W} ${ty + TERM_TOP})`}>
                                <rect
                                  width={INC_W - 2}
                                  height={TERM_H}
                                  rx={1.5}
                                  data-core={c}
                                  className={`pf-term ${TERM_CLASS(c)}`}
                                />
                                {c === 'PEN' && (
                                  <>
                                    <rect width={INC_W - 2} height={4} className="pf-pen-end" />
                                    <rect
                                      y={TERM_H - 4}
                                      width={INC_W - 2}
                                      height={4}
                                      className="pf-pen-end"
                                    />
                                  </>
                                )}
                                <circle
                                  cx={(INC_W - 2) / 2}
                                  cy={9}
                                  r={2.5}
                                  className="pf-term-screw"
                                />
                                <text x={(INC_W - 2) / 2} y={27} className="pf-term-c">
                                  {c}
                                </text>
                              </g>
                            ))
                          : terminalBodies(tg).map((tiers, i) => (
                              <g
                                key={i}
                                data-testid={
                                  ['panel-feed-through', 'panel-ll', 'panel-lnpe'][tiers.length - 1]
                                }
                                transform={`translate(${x + i * TERM_W} ${ty + TERM_TOP})`}
                              >
                                {/* šedé tělo, v každém patře barevná páčka a otvor pro vodič */}
                                <rect
                                  width={TERM_W - 1}
                                  height={TERM_H}
                                  rx={1}
                                  className="pf-body"
                                />
                                {tiers.map((c, k) => (
                                  <g key={c} transform={`translate(1 ${2 + k * 12.5})`}>
                                    <rect
                                      width={TERM_W - 3}
                                      height={6.5}
                                      rx={1}
                                      data-core={c}
                                      className={`pf-term ${TERM_CLASS(c)}`}
                                    />
                                    <rect
                                      x={1.5}
                                      y={7.5}
                                      width={TERM_W - 6}
                                      height={3}
                                      rx={0.5}
                                      className="pf-clamp"
                                    />
                                  </g>
                                ))}
                              </g>
                            ))}
                        <title>
                          {[
                            tg.circuit,
                            tg.cable ?? t('panelView.cableUnknown'),
                            tg.conductors
                              .map((c) => (c === 'BK' || c === 'BN' ? t(`panelView.core.${c}`) : c))
                              .join(', '),
                          ].join('\n')}
                        </title>
                      </g>
                    );
                  })}
                  {(() => {
                    // PEN → PE přípojnice → propojka na hlavní N (rozdělení PEN); N/PE přívodu TN-S, TT;
                    // PE → MET; N za chráničem: z výstupu chrániče na jeho N svorkovnici
                    const at = (id: Id) => terms.items.find((it) => it.g.panelDeviceId === id);
                    const inc = terms.items[0];
                    const bn = at(nBridgeId('main'));
                    const bpe = at(BRIDGE_PE);
                    const met = at(BRIDGE_MET);
                    if (!inc || !bn || !bpe) return null;
                    const yb = (row: number) => 24 + row * termRowH + TERM_BOTTOM;
                    const cx = (it: { x: number; tw: number }) => it.x + (it.tw - 2) / 2;
                    const xc = (c: string) => {
                      const k = inc.g.conductors.indexOf(c);
                      return k < 0 ? null : inc.x + k * INC_W + (INC_W - 2) / 2;
                    };
                    const y0 = yb(inc.row);
                    const paths: {
                      d: string;
                      cls: string;
                      testId?: string;
                      rcd?: string;
                      title?: string;
                      /** Přístroje, ke kterým vodič patří (zvýraznění); bez nich přívod. */
                      ids?: (Id | null)[];
                      /** Přípojnice na koncích vodiče. */
                      bars?: Id[];
                    }[] = [];
                    const netPaths: {
                      d: string;
                      core: string;
                      label: string;
                      count: number;
                      hl: string;
                    }[] = [];
                    const xPen = xc('PEN');
                    if (xPen !== null) {
                      paths.push({
                        d: `M${xPen} ${y0} V${y0 + 8} H${cx(bpe)} V${yb(bpe.row)}`,
                        cls: 'pf-link pe',
                        testId: 'panel-pen-to-pe',
                        bars: [BRIDGE_PE],
                      });
                      paths.push({
                        d: `M${cx(bpe) + 4} ${yb(bpe.row)} V${y0 + 14} H${cx(bn)} V${yb(bn.row)}`,
                        cls: 'pf-link n',
                        testId: 'panel-pen-split',
                        bars: [BRIDGE_PE, nBridgeId('main')],
                      });
                    }
                    const xN = xc('N');
                    if (xN !== null)
                      paths.push({
                        d: `M${xN} ${y0} V${y0 + 14} H${cx(bn)} V${yb(bn.row)}`,
                        cls: 'pf-link n',
                        bars: [nBridgeId('main')],
                      });
                    const xPe = xc('PE');
                    if (xPe !== null)
                      paths.push({
                        d: `M${xPe} ${y0} V${y0 + 8} H${cx(bpe)} V${yb(bpe.row)}`,
                        cls: 'pf-link pe',
                        bars: [BRIDGE_PE],
                      });
                    if (met)
                      paths.push({
                        d: `M${cx(bpe) - 4} ${yb(bpe.row)} V${y0 + 20} H${cx(met)} V${yb(met.row)}`,
                        cls: 'pf-link pe',
                        testId: 'panel-met-link',
                        bars: [BRIDGE_PE],
                      });
                    for (const w of wires)
                      if (w.use === 'rcdN' || w.use === 'nFeed')
                        paths.push({
                          d: wirePath(w),
                          cls: 'pf-link n rcd',
                          testId: w.use === 'rcdN' ? 'panel-rcd-n' : 'panel-n-feed',
                          ids: w.ids,
                          bars: barsOf(w),
                          rcd: byId.get(w.ids[0]!)?.label ?? '',
                        });
                    for (const w of wires)
                      if (w.use === 'peFeed')
                        paths.push({
                          d: wirePath(w),
                          cls: 'pf-link pe rcd',
                          testId: 'panel-pe-feed',
                          ids: w.ids,
                          bars: barsOf(w),
                        });
                    for (const w of wires)
                      if (w.use === 'bus')
                        paths.push({
                          d: wirePath(w),
                          cls: 'pf-link knx',
                          testId: 'panel-knx-bus',
                          ids: w.ids,
                          title: t('panelView.knxBus'),
                        });
                    for (const [j, net] of nets.entries()) {
                      const bar = at(net.bar);
                      if (!bar) continue;
                      const points = [
                        { x: bar.x + bar.tw - 7, row: bar.row },
                        ...net.taps.map((it) => ({ x: coreX(it.g, it.x, net.core)!, row: it.row })),
                      ];
                      const rowsUsed = [...new Set(points.map((q) => q.row))].sort((u, v) => u - v);
                      const yl = (r: number) => 24 + r * termRowH + NET_TOP + j * NET_STEP;
                      const d = points.map((q) => `M${q.x} ${yb(q.row)} V${yl(q.row)}`);
                      // svorky ve více řadách spojuje svislý vodič vlevo od lišt
                      const trunk = rowsUsed.length > 1 ? [12 + j * NET_STEP] : [];
                      for (const r of rowsUsed) {
                        const xs = [...trunk, ...points.filter((q) => q.row === r).map((q) => q.x)];
                        d.push(`M${Math.min(...xs)} ${yl(r)} H${Math.max(...xs)}`);
                      }
                      if (trunk.length)
                        d.push(`M${trunk[0]} ${yl(rowsUsed[0]!)} V${yl(rowsUsed.at(-1)!)}`);
                      netPaths.push({
                        d: d.join(' '),
                        core: net.core,
                        label: net.label,
                        count: net.taps.length,
                        // N přípojnice patří svému chrániči; vodiče přístroje v ní jen neztlumit
                        hl:
                          (sel && net.bar === nBridgeId(sel)) || net.bar === shown
                            ? 'hl'
                            : net.taps.some((it) => it.g.panelDeviceId === sel)
                              ? ''
                              : hl(net.bar),
                      });
                    }
                    return (
                      <g>
                        {netPaths.map((q) => (
                          <path
                            key={q.label}
                            d={q.d}
                            className={`pf-net n ${q.hl}`}
                            data-testid="panel-net"
                            data-bar={q.label}
                            data-count={q.count}
                          >
                            <title>{t('panelView.net', { bar: q.label, count: q.count })}</title>
                          </path>
                        ))}
                        {paths.map((q, k) => (
                          <path
                            key={k}
                            d={q.d}
                            className={`${q.cls} ${hlBar(q.bars ?? [], ...(q.ids ?? [INCOMING]))}`}
                            data-testid={q.testId}
                            data-rcd={q.rcd}
                          >
                            {q.title && <title>{q.title}</title>}
                          </path>
                        ))}
                        {xPen !== null && (
                          <circle cx={cx(bpe) + 4} cy={yb(bpe.row)} r={3} className="pf-split-dot">
                            <title>{t('panelView.penSplit')}</title>
                          </circle>
                        )}
                      </g>
                    );
                  })()}
                </g>
              </g>
            )}
            {/* tečka = vodič tu odbočuje z kmene; křížení bez tečky spojené není */}
            {treeInput.nets.map((n) => {
              const route = tree.routes[n.id];
              const of = wires.filter((w) => w.net === n.id);
              if (!route || !of[0]) return null;
              const ids = of.flatMap((w) => w.ids);
              return treeJunctions(n, route, trackX(n, route.track)).map((q) => (
                <circle
                  key={`${n.id}-${q.channel}-${q.x}`}
                  data-testid="panel-junction"
                  cx={q.x}
                  cy={laneY(q.channel, route.lanes[q.channel]!)}
                  r={1.8}
                  className={`pf-junction ${coreClass(of[0]!.core)} ${hlBar(barsOf(of[0]!), ...ids)}`}
                />
              ));
            })}
            {plan && (ghost || moving) && (
              <rect
                data-testid={ghost ? 'panel-drop-ghost' : 'panel-move-ghost'}
                data-free={plan.refusal === null}
                data-row={plan.row}
                data-index={plan.index}
                x={g.padX + plan.index * MOD}
                y={rowTop(plan.row) + g.top}
                width={plan.w * MOD - 2}
                height={g.devH}
                rx={3}
                className={`pf-ghost ${plan.refusal ? 'taken' : ''}`}
              />
            )}
          </svg>
        )}
      </ZoomBox>
      <p
        className={`panel-place ${said?.bad ? 'bad' : ''}`}
        role="status"
        data-testid="panel-place"
        title={said?.text}
      >
        {said?.text ?? t('panelView.placeHint')}
      </p>
    </>
  );
}

/** Krátký popis fází přístroje: `L2`, `L1+L3`, `3F`. */
function phaseText(ph: LinePhase[]): string {
  return ph.length === 3 ? '3F' : ph.join('+');
}

const PHASE_CHOICES: Record<number, LinePhase[][]> = {
  1: [['L1'], ['L2'], ['L3']],
  2: [
    ['L1', 'L2'],
    ['L2', 'L3'],
    ['L1', 'L3'],
  ],
  3: [['L1', 'L2', 'L3']],
};

/** Volba počtu fází (1F/2F/3F) a u 1F/2F konkrétních fází. */
function PhaseFields(props: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { pd } = props;
  const n = pd.phases?.length ?? 0;
  const set = (phases: LinePhase[] | null) => dispatch(updatePanelDevice({ id: pd.id, phases }));
  return (
    <>
      <SelectField
        label={t('panelView.phaseCount')}
        value={n ? String(n) : ''}
        testId="pd-phase-count"
        options={[
          ['', t('panelView.phaseUnset')],
          ['1', '1F'],
          ['2', '2F'],
          ['3', '3F'],
        ]}
        onChange={(v) => set(v ? PHASE_CHOICES[Number(v)]![0]! : null)}
      />
      {(n === 1 || n === 2) && (
        <SelectField
          label={t('panelView.phases')}
          value={pd.phases!.join(',')}
          testId="pd-phases"
          options={PHASE_CHOICES[n]!.map((c) => [c.join(','), phaseText(c)] as [string, string])}
          onChange={(v) => set(v.split(',') as LinePhase[])}
        />
      )}
    </>
  );
}

function meta(t: TFunction, pd: PanelDevice): string {
  if (pd.kind === 'breaker' || pd.kind === 'rcbo')
    return `${pd.characteristic ?? ''}${pd.ratedCurrentA ?? ''}`;
  if (pd.kind === 'dcSupply')
    return [pd.dcVoltageV && `${pd.dcVoltageV} V`, pd.dcPowerW && `${pd.dcPowerW} W`]
      .filter(Boolean)
      .join(' ');
  if (pd.kind === 'rcd') return pd.ratedCurrentA ? `${pd.ratedCurrentA}A` : '';
  if (pd.kind === 'knxBinaryInput')
    return pd.channels ? t('panelDevice.inputsShort', { n: pd.channels }) : '';
  if (pd.kind === 'knxActuator')
    return [
      pd.channels ? `${pd.channels}×` : '',
      pd.channelType ? t(`panelDevice.channelType.${pd.channelType}`) : '',
    ]
      .filter(Boolean)
      .join(' ');
  return '';
}

function DeviceDetail(props: {
  pd: PanelDevice;
  size: { rows: number; perRow: number };
  links: PanelDeviceLinks;
  rows: readonly CircuitRow[];
  wiring: PanelWiring | null;
  onPlace: (pd: RailItem, row: number, index: number) => void;
  onSub: (sub: PanelSub) => void;
  onOpen: (panelId: Id, device: Id | null) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const p = useProjectStore((s) => s.project);
  const { pd } = props;
  const commandError = useProjectStore((s) => s.commandError);
  // hlášení patří k úpravě tohoto přístroje, ne k dřívějším krokům jinde
  useEffect(() => useProjectStore.setState({ commandError: null }), [pd.id]);
  const siblings = Object.values(p.panelDevices)
    .filter((x) => x.panelId === pd.panelId && x.id !== pd.id)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
  const rcds = siblings.filter((x) => x.kind === 'rcd');
  return (
    <fieldset data-testid="panel-view-device">
      <SelectionHead
        of={{ kind: 'panelDevice', id: pd.id }}
        kind={t(`panelDevice.kind.${pd.kind}`)}
        title={t('panelView.device', { label: pd.label || '?' })}
        detail={meta(t, pd) && <p className="meta">{meta(t, pd)}</p>}
        place={p.panels[pd.panelId]?.label ?? ''}
        locked={pd.locked}
        pending={pd.review === 'pending'}
      />
      <button
        data-testid="pd-duplicate"
        onClick={() => {
          const newId = ids.next();
          dispatch(duplicatePanelDevice({ id: pd.id, newId }));
          const { project, setPanelSelection } = useProjectStore.getState();
          if (project.panelDevices[newId]) setPanelSelection(newId);
        }}
      >
        {t('panelDevice.duplicate')}
      </button>
      <DisconnectButton id={pd.id} />
      <h4>{t('panelView.place')}</h4>
      <p className="meta" data-testid="pd-position">
        {pd.slot
          ? placementText(t, { ...pd.slot, w: width(pd), moved: [], others: {}, refusal: null })
          : t('panelView.noPlace')}
        {pd.slot?.manual && ` · ${t('panelView.manual')}`}
      </p>
      <PlaceForm
        key={`${pd.id}-${pd.slot?.row}-${pd.slot?.index}`}
        pd={pd}
        size={props.size}
        onPlace={(row, index) => props.onPlace(pd, row, index)}
      />
      <PanelLinks
        pd={pd}
        links={props.links}
        rows={props.rows}
        wiring={props.wiring}
        onSelect={(id) => useProjectStore.getState().setPanelSelection(id)}
        onSub={props.onSub}
        onOpen={props.onOpen}
      />
      <PanelDeviceParameters key={pd.id} pd={pd} />
      {commandError && (
        <p className="hint warn" role="alert" data-testid="panel-command-error">
          {t('editor.commandRejected', { message: commandError })}
        </p>
      )}
      {(pd.kind === 'rcd' || pd.kind === 'breaker' || pd.kind === 'rcbo') && (
        <PhaseFields pd={pd} />
      )}
      {(pd.kind === 'breaker' || pd.kind === 'rcbo') && (
        <SelectField
          label={t('panelView.fedBy')}
          value={pd.rcdId ?? ''}
          testId="pd-fed-from"
          options={[
            ['', t('panelView.fedByMain')],
            ...rcds.map(
              (x) => [x.id, `${x.label} · ${t('panelDevice.kind.rcd')}`] as [string, string],
            ),
          ]}
          onChange={(v) =>
            dispatch(updatePanelDevice({ id: pd.id, rcdId: (v || null) as Id | null }))
          }
        />
      )}
      <SupplyField pd={pd} label={t('panelView.fedBy')} testId="pd-fed-from" />
      <OptionalNumberField
        label={`${t('panelView.modules')} (${t('panelView.modulesDefault', { n: defaultModules({ ...pd, modules: null }) })})`}
        value={pd.modules}
        testId="pd-modules"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, modules: v }))}
      />
      {pd.slot?.manual && (
        <button data-testid="pd-unpin" onClick={() => dispatch(unpinPanelDevice({ id: pd.id }))}>
          {t('panelView.unpin')}
        </button>
      )}
      <TextField
        label={t('panelView.description')}
        value={pd.description ?? ''}
        testId="pd-description"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, description: v.trim() || null }))}
      />
      {(pd.kind === 'breaker' || pd.kind === 'rcbo') && (
        <>
          <OptionalNumberField
            label={t('panelView.breakingKa')}
            value={pd.breakingKa}
            onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, breakingKa: v }))}
          />
          <TextField
            label={t('panelView.feederCable')}
            value={pd.feederCable ?? ''}
            testId="pd-feeder-cable"
            onCommit={(v) =>
              dispatch(updatePanelDevice({ id: pd.id, feederCable: v.trim() || null }))
            }
          />
        </>
      )}
      <TextField
        label={t('panelView.note')}
        value={pd.note ?? ''}
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, note: v.trim() || null }))}
      />
      {pd.review === 'pending' && (
        <div className="panel-review" data-testid="pd-review">
          <span className="meta">
            {t('panelImport.fromDrawing')}
            {pd.reason && ` · ${pd.reason}`}
          </span>
          <button
            data-testid="pd-review-accept"
            onClick={() => dispatch(acceptPanelReview({ panelId: pd.panelId, ids: [pd.id] }))}
          >
            {t('panelImport.accept')}
          </button>
        </div>
      )}
    </fieldset>
  );
}
