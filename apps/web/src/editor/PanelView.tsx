import {
  ENCLOSURE_MOUNTINGS,
  type Id,
  LINE_PHASES,
  type LinePhase,
  type PanelDevice,
  type PanelDeviceKind,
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
  setPanelFeed,
  unpinPanelDevice,
  updateEnclosure,
  updatePanelDevice,
  type PanelWiring,
  planTree,
  terminalBodies,
  treeJunctions,
  type TreeNet,
  treePath,
  type TreePin,
  type TerminalGroup,
  panelWiring,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type PanelSub, useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { CircuitTableView, PanelFrontExports, PanelSchema, useCircuitRows } from './PanelDiagram';
import { PanelDeviceParameters } from './PanelProperties';
import { KIND_COLOR } from './panel-colors';
import { PANEL_DRAG_TYPE, panelDrag } from './panel-drag';
import { ZoomBox } from './ZoomBox';

const SUB_VIEWS: PanelSub[] = ['front', 'schema', 'circuits', '3d'];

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

const width = (pd: PanelDevice) => Math.max(1, Math.ceil(defaultModules(pd)));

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
  const circuitRows = useCircuitRows(panel?.id ?? null);
  const wiring = useMemo(
    () => (panel ? panelWiring(p, panel.id, circuitRows) : null),
    [p, panel, circuitRows],
  );
  const setSub = useProjectStore((s) => s.setPanelSub);
  const [importOpen, setImportOpen] = useState(false);

  if (!panel)
    return (
      <div className="panel-view" data-testid="panel-view">
        <p className="hint">{t('panelView.none')}</p>
      </div>
    );

  const devices = Object.values(p.panelDevices).filter((d) => d.panelId === panel.id);
  const preview = previewPanelLayout(p, panel.id);
  const e = panel.enclosure;
  const rows = e.rows ?? preview.rows;
  const perRow = e.modulesPerRow ?? preview.modulesPerRow;
  const placed = devices.filter((d) => d.slot && d.slot.row < rows);
  const unplaced = devices.filter((d) => !d.slot || d.slot.row >= rows);
  const used = placed.reduce((s, d) => s + width(d), 0);
  const parentBreakers = Object.values(p.panelDevices).filter(
    (d) => d.panelId !== panel.id && (d.kind === 'breaker' || d.kind === 'rcbo'),
  );
  const sel = selected ? p.panelDevices[selected] : undefined;
  const pending = devices.filter((d) => d.review === 'pending');

  return (
    <div className="panel-view" data-testid="panel-view">
      <aside className="panel-view-side">
        <SelectField
          label={t('panelView.panel')}
          value={panel.id}
          testId="panel-view-select"
          options={panels.map((x) => [x.id, x.label || '?'])}
          onChange={(v) => {
            setPanelViewId(v as Id);
            setSelected(null);
          }}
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
        {sel && sel.panelId === panel.id && <DeviceDetail pd={sel} />}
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
        <fieldset>
          <legend>{t('panelView.enclosure')}</legend>
          <OptionalNumberField
            label={t('panelView.rows')}
            value={e.rows}
            testId="enc-rows"
            onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, rows: v }))}
          />
          <OptionalNumberField
            label={t('panelView.modulesPerRow')}
            value={e.modulesPerRow}
            testId="enc-per-row"
            onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, modulesPerRow: v }))}
          />
          <OptionalNumberField
            label={t('panelView.reservePct')}
            value={e.reservePct}
            testId="enc-reserve"
            onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, reservePct: v }))}
          />
          <SelectField
            label={t('panelView.mounting')}
            value={e.mounting ?? ''}
            options={[
              ['', t('panelView.mountingNone')],
              ...ENCLOSURE_MOUNTINGS.map(
                (m) => [m, t(`panelView.mounting_${m}`)] as [string, string],
              ),
            ]}
            onChange={(v) =>
              dispatch(
                updateEnclosure({
                  panelId: panel.id,
                  mounting: (v || null) as (typeof ENCLOSURE_MOUNTINGS)[number] | null,
                }),
              )
            }
          />
          <TextField
            label={t('panelView.manufacturer')}
            value={e.manufacturer ?? ''}
            onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, manufacturer: v }))}
          />
          <TextField
            label={t('panelView.type')}
            value={e.type ?? ''}
            onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, type: v }))}
          />
        </fieldset>
        <SelectField
          label={t('panelView.feed')}
          value={panel.feedDeviceId ?? ''}
          testId="panel-feed"
          options={[
            ['', t('panelView.feedNone')],
            ...parentBreakers.map(
              (d) =>
                [d.id, `${p.panels[d.panelId]?.label ?? '?'} · ${d.label}`] as [string, string],
            ),
          ]}
          onChange={(v) =>
            dispatch(setPanelFeed({ panelId: panel.id, feedDeviceId: (v || null) as Id | null }))
          }
        />
      </aside>
      <section className="panel-view-main">
        <div className="panel-subtabs" role="tablist">
          {SUB_VIEWS.map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={sub === v}
              data-testid={`panel-sub-${v}`}
              className={sub === v ? 'active' : ''}
              onClick={() => setSub(v)}
            >
              {t(`panelView.sub_${v}`)}
            </button>
          ))}
        </div>
        {sub === 'schema' && (
          <PanelSchema panelId={panel.id} selected={selected} onSelect={setSelected} />
        )}
        {sub === '3d' && (
          <Suspense fallback={<p className="hint">{t('panel3d.loading')}</p>}>
            <Panel3D
              panelId={panel.id}
              selected={selected}
              onSelect={setSelected}
              wiring={wiring}
            />
          </Suspense>
        )}
        {sub === 'circuits' && (
          <CircuitTableView panelId={panel.id} selected={selected} onSelect={setSelected} />
        )}
        {sub === 'front' && (
          <>
            <PanelFrontExports panelId={panel.id} />
            <label className="check panel-wiring-toggle">
              <input
                type="checkbox"
                data-testid="panel-wiring-toggle"
                checked={showWiring}
                onChange={(e) => setShowWiring(e.target.checked)}
              />
              {t('panelView.showWiring')}
            </label>
            <p className="meta" data-testid="panel-usage">
              {e.rows === null || e.modulesPerRow === null
                ? t('panelView.usageNoEnclosure', {
                    rows: preview.rows,
                    perRow: preview.modulesPerRow,
                  })
                : t('panelView.usage', { used, total: rows * perRow, free: rows * perRow - used })}
            </p>
            <Issues
              issues={preview.issues}
              panelId={panel.id}
              labelOf={(id) => p.panelDevices[id as Id]?.label ?? '?'}
            />
            <Front
              rows={rows}
              perRow={perRow}
              devices={placed}
              selected={selected}
              onSelect={setSelected}
              onMove={(id, row, index) => dispatch(movePanelDevice({ id, row, index }))}
              onAdd={(kind, row, index) => {
                dispatch(
                  addPanelDevice({
                    panelId: panel.id,
                    kind,
                    label: nextPanelDeviceLabel(p, panel.id, kind),
                    slot: { row, index },
                  }),
                );
                // vybrat nový přístroj, ať jde rovnou nastavit
                const added = Object.values(useProjectStore.getState().project.panelDevices).find(
                  (d) => d.panelId === panel.id && d.slot?.row === row && d.slot.index === index,
                );
                if (added) setSelected(added.id);
              }}
              wiring={showWiring ? wiring : null}
            />
            {unplaced.length > 0 && (
              <div className="panel-unplaced" data-testid="panel-unplaced">
                <h4>{t('panelView.unplaced')}</h4>
                <p className="hint">{t('panelView.unplacedHint')}</p>
                <div className="row">
                  {unplaced.map((d) => (
                    <button
                      key={d.id}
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
const BRIDGE_PE = '__bridge_pe__' as Id;
const BRIDGE_MET = '__met__' as Id;
const nBridgeId = (bar: Id | 'main') => `__bridge_n_${bar}` as Id;
const isBridge = (id: Id) => id.startsWith('__bridge_') || id === BRIDGE_MET;

/** Přístroje, jejichž póly se kreslí jako svorky nahoře a dole. */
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
  const center = x + i * TERM_W + (TERM_W - 1) / 2;
  return tiers.length === 1
    ? center
    : center + (tiers.indexOf(core) - (tiers.length - 1) / 2) * 2.5;
}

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
        : terminalBodies(g).length * TERM_W;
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
/** Vodič čelního pohledu; vodiče se stejným `net` mají společný kmen. */
interface FrontWire {
  use: 'link' | 'output' | 'rcdN' | 'nFeed';
  net: string;
  gutter: 'left' | 'right';
  from: WirePin;
  to: WirePin;
  core: string;
  /** Přístroje, ke kterým vodič patří (zvýraznění). */
  ids: Id[];
  link?: PanelWiring['links'][number];
  group?: TerminalGroup;
  label?: string;
}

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

/** Čelní pohled: řady DIN lišt, přístroje jako obdélníky, přetažení přichytí na modul. */
function Front(props: {
  rows: number;
  perRow: number;
  devices: PanelDevice[];
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  onMove: (id: Id, row: number, index: number) => void;
  /** Přístroj přetažený z horní lišty na volné místo. */
  onAdd: (kind: PanelDeviceKind, row: number, index: number) => void;
  wiring: PanelWiring | null;
}) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  /** Místo, kam by dopadl přístroj tažený z horní lišty. */
  const [ghost, setGhost] = useState<{
    row: number;
    index: number;
    w: number;
    free: boolean;
  } | null>(null);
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

  /**
   * Vstupy a výstupy přístrojů: chránič, hlavní vypínač, elektroměr a ostatní jsou napájené shora
   * a výstup mají dole; jističe a RCBO jsou napájené zespodu (z propojovací lišty pod nimi)
   * a vývod mají nahoře ke svorkám. Proud tak viditelně prochází každým přístrojem.
   */
  const inBottom = (pd: PanelDevice) =>
    pd.kind === 'breaker' || pd.kind === 'rcbo' || pd.kind === 'knxActuator';
  /** Fáze přívodu přístroje pro kreslení; null = neznámá, kreslí se jeden šedý vodič. */
  const phasesOf = (id: Id): (LinePhase | null)[] => {
    const ph = props.wiring?.phases[id] ?? [];
    return ph.length ? ph : [null];
  };
  /**
   * Svorky pólů zleva doprava: L1, L2, L3 a N vpravo, jako na skutečném přístroji (jeden pól na
   * modul). Úzký přístroj má jen své fáze. Polohu N určuje typ přístroje, tady je jen obvyklá.
   */
  const polesOf = (pd: PanelDevice): string[] => {
    if (pd.kind === 'knxActuator') return ['L'];
    const n =
      pd.kind === 'rcd' ||
      pd.kind === 'rcbo' ||
      ((pd.kind === 'mainSwitch' || pd.kind === 'meter') && (pd.poles === 2 || pd.poles === 4));
    const lines = width(pd) >= 3 ? [...LINE_PHASES] : phasesOf(pd.id).map((x) => x ?? 'L');
    return n ? [...lines, 'N'] : lines;
  };
  /** Poloha svorky pólu od levého kraje přístroje. */
  const poleDx = (pd: PanelDevice, pole: string | null) => {
    if (pd.kind === 'knxActuator') return MOD / 2;
    const poles = polesOf(pd);
    const i = poles.indexOf(pole ?? 'L');
    // neznámá fáze širokého přístroje: prostřední pól
    const at = i >= 0 ? i : poles.includes('L2') && !pole ? 1 : 0;
    return ((at + 0.5) / poles.length) * (width(pd) * MOD - 2);
  };
  /** Svorka vývodu aktoru: kanály po celé šířce, `j` z `n` žil kanálu vedle sebe. */
  const channelDx = (pd: PanelDevice, channel: number, j: number, n: number) => {
    const used = (props.wiring?.terminals ?? [])
      .filter((x) => x.panelDeviceId === pd.id)
      .map((x) => x.channel);
    const pitch = (width(pd) * MOD - 2) / Math.max(1, pd.channels ?? 0, ...used);
    return (channel - 0.5) * pitch + ((j - (n - 1) / 2) * pitch) / Math.max(2, n);
  };

  // --- stromeček: všechny vodiče ve společném svazku, pořadí bez zbytečného křížení
  // (při tažení přístroje vodiče zůstávají na jeho místě, přerovnají se po puštění)
  const slotX = (pd: PanelDevice) => 48 + pd.slot!.index * MOD;
  const devPin = (pd: PanelDevice, bottom: boolean, dx: number): WirePin => ({
    channel: pd.slot!.row + (bottom ? 1 : 0),
    side: bottom ? 'top' : 'bottom',
    x: slotX(pd) + dx,
    termRow: null,
  });
  const termPin = (row: number, x: number): WirePin => ({
    channel: 0,
    side: 'top',
    x,
    termRow: row,
  });
  const termOf = (id: Id) => terms.items.find((it) => it.g.panelDeviceId === id);
  const wires: FrontWire[] = [];
  for (const l of props.wiring?.links ?? []) {
    const to = byId.get(l.to);
    const from = l.from ? byId.get(l.from) : null;
    if (!to || from === undefined || l.kind === 'busbar') continue;
    for (const ph of phasesOf(l.to)) {
      let start: WirePin;
      if (from) start = devPin(from, !inBottom(from), poleDx(from, ph));
      else {
        // z přívodní svorky své fáze (jednofázový přívod má jen L), jinak ze středu fázových svorek
        const inc = terms.items[0]!;
        const lines = inc.g.conductors.filter((c) => /^L/.test(c)).length || 1;
        const k = ph ? inc.g.conductors.indexOf(ph) : -1;
        start = termPin(
          inc.row,
          k >= 0 ? inc.x + k * INC_W + (INC_W - 2) / 2 : inc.x + (lines * INC_W) / 2 - 1,
        );
      }
      wires.push({
        use: 'link',
        net: `link:${l.from ?? ''}:${ph ?? ''}`,
        gutter: 'left',
        from: start,
        to: devPin(to, inBottom(to), poleDx(to, ph)),
        core: ph ?? '',
        ids: [l.from ?? INCOMING, l.to],
        link: l,
      });
    }
  }
  for (const it of terms.items) {
    const tg = it.g;
    if (!isOutput(tg)) continue;
    const dev = byId.get(tg.panelDeviceId);
    // vodič od horní svorky přístroje k L svorce skupiny
    // (žaluzie má dva spínané směry, tedy dva vodiče)
    const blind = tg.conductors.filter((c) => c === 'BK' || c === 'BN');
    const low = tg.conductors.every((c) => /^(\d+|PE)$/.test(c));
    const lines = tg.conductors.filter((c) => /^L\d$/.test(c));
    const own = blind.length
      ? blind
      : lines.length
        ? lines
        : low
          ? terminalBodies(tg).map((b) => b[0]!)
          : [terminalBodies(tg)[0]![0]!];
    // jistič s chráničem má vlastní svorku N
    for (const [j, core] of [
      ...own,
      ...(tg.nBar === 'device' && tg.ownNPe ? ['N'] : []),
    ].entries()) {
      // N aktoru napájeného jističem s chráničem vede ze svorky N tohoto jističe
      const src = core === 'N' && dev?.supplyId ? byId.get(dev.supplyId) : dev;
      const xt = coreX(tg, it.x, core);
      if (!src?.slot || xt === null) continue;
      // aktor má svorky po kanálech, ostatní přístroje po pólech
      const dx =
        src.kind === 'knxActuator'
          ? channelDx(src, tg.channel, j, own.length)
          : poleDx(src, core === 'L' ? (phasesOf(src.id)[0] ?? null) : core);
      wires.push({
        use: 'output',
        net: `out:${tg.panelDeviceId}:${tg.channel}:${tg.label}:${core}`,
        gutter: 'right',
        from: devPin(src, false, dx),
        to: termPin(it.row, xt),
        // jednofázový vývod má barvu fáze svého jističe
        core: (core === 'L' && dev ? phasesOf(dev.id)[0] : null) ?? core,
        ids: [tg.panelDeviceId],
        group: tg,
      });
    }
  }
  const mainBar = termOf(nBridgeId('main'));
  if (props.wiring && mainBar) {
    // N z výstupu chrániče (dole) na jeho N přípojnici
    for (const b of props.wiring.nBars) {
      const bar = b.id === 'main' ? undefined : termOf(nBridgeId(b.id));
      const rcd = b.id === 'main' ? undefined : byId.get(b.id);
      if (!bar || !rcd) continue;
      wires.push({
        use: 'rcdN',
        net: `rcdN:${rcd.id}`,
        gutter: 'right',
        from: devPin(rcd, true, poleDx(rcd, 'N')),
        to: termPin(bar.row, bar.x + (bar.tw - 2) / 2),
        core: 'N',
        ids: [rcd.id],
        label: rcd.label,
      });
    }
    // vstupní N chráničů a RCBO z hlavní N přípojnice (za rozdělením PEN)
    for (const id of props.wiring.neutralFeeds) {
      const pd = byId.get(id);
      if (!pd) continue;
      wires.push({
        use: 'nFeed',
        net: 'nFeed',
        gutter: 'left',
        from: termPin(mainBar.row, mainBar.x + 6),
        to: devPin(pd, inBottom(pd), poleDx(pd, 'N')),
        core: 'N',
        ids: [id],
        label: pd.label,
      });
    }
  }
  const treeNets = new Map<string, TreeNet>();
  for (const w of wires) {
    const net = treeNets.get(w.net) ?? { id: w.net, gutter: w.gutter, pins: [] };
    treeNets.set(w.net, net);
    for (const q of [w.from, w.to])
      if (!net.pins.some((o) => o.channel === q.channel && o.side === q.side && o.x === q.x))
        net.pins.push({ channel: q.channel, side: q.side, x: q.x });
  }
  const treeInput = {
    nets: [...treeNets.values()],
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
    const mid = treePath(w.from, w.to, route, trackX(w, route.track), laneY);
    const all = [{ x: w.from.x, y: pinY(w.from) }, ...mid, { x: w.to.x, y: pinY(w.to) }];
    return all.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join(' ');
  };
  const pick = (id: Id | null) => {
    setShownBar(null);
    props.onSelect(id);
  };
  const toLocal = (ev: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) * W) / r.width, y: ((ev.clientY - r.top) * H) / r.height };
  };
  const snap = (x: number, yCenter: number) => ({
    row: Math.max(0, Math.min(props.rows - 1, Math.floor((yCenter - g.padT) / g.rowH))),
    index: Math.max(0, Math.round((x - g.padX) / MOD)),
  });
  /** Místo pro přístroj tažený z horní lišty: jeho střed pod kurzorem, uvnitř lišty. */
  const dropSlot = (ev: React.DragEvent, kind: PanelDeviceKind) => {
    const q = toLocal(ev);
    const w = Math.max(
      1,
      Math.ceil(defaultModules({ kind, poles: null, channels: null, modules: null })),
    );
    const at = snap(q.x - (w * MOD) / 2, q.y);
    const index = Math.min(at.index, Math.max(0, props.perRow - w));
    const free =
      w <= props.perRow &&
      !props.devices.some(
        (d) =>
          d.slot!.row === at.row && index < d.slot!.index + width(d) && d.slot!.index < index + w,
      );
    return { row: at.row, index, w, free };
  };
  const pos = (pd: PanelDevice) => {
    const dragging = drag?.id === pd.id;
    return {
      x: dragging ? drag.x : g.padX + pd.slot!.index * MOD,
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
    w.use === 'nFeed'
      ? [nBridgeId('main')]
      : w.use === 'rcdN'
        ? w.ids.map((id) => nBridgeId(id))
        : [];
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

  return (
    <ZoomBox width={W} testId="panel-zoom">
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
            const pd = props.devices.find((d) => d.id === drag.id);
            const s = snap(drag.x, drag.y + g.devH / 2);
            if (pd) s.index = Math.min(s.index, Math.max(0, props.perRow - width(pd)));
            setDrag(null);
            if (pd && (s.row !== pd.slot?.row || s.index !== pd.slot?.index))
              props.onMove(drag.id, s.row, s.index);
          }}
          onPointerLeave={() => setDrag(null)}
          onDragOver={(ev) => {
            if (!panelDrag.kind || !ev.dataTransfer.types.includes(PANEL_DRAG_TYPE)) return;
            ev.preventDefault();
            const at = dropSlot(ev, panelDrag.kind);
            ev.dataTransfer.dropEffect = at.free ? 'copy' : 'none';
            if (
              at.row !== ghost?.row ||
              at.index !== ghost.index ||
              at.w !== ghost.w ||
              at.free !== ghost.free
            )
              setGhost(at);
          }}
          onDragLeave={(ev) => {
            if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setGhost(null);
          }}
          onDrop={(ev) => {
            const kind = panelDrag.kind;
            setGhost(null);
            if (!kind || !ev.dataTransfer.types.includes(PANEL_DRAG_TYPE)) return;
            ev.preventDefault();
            const at = dropSlot(ev, kind);
            if (at.free) props.onAdd(kind, at.row, at.index);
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
                  onClick={() => props.selected && props.onMove(props.selected, r, i)}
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
                const ph = phasesOf(l.to);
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
                        className={`pf-wire ${l.kind} ${w.core.toLowerCase()} ${hl(l.from, l.to)}`}
                        d={wirePath(w)}
                      />
                    ))}
                    <title>
                      {[
                        t(`panelView.link_${l.kind}`, {
                          from: from?.label ?? t('sld.supply'),
                          to: to.label,
                        }),
                        ph[0] ? ph.join(', ') : t('panelView.phaseUnknown'),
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
                data-nopan
                data-label={pd.label}
                data-row={pd.slot!.row}
                data-index={pd.slot!.index}
                data-review={pd.review ?? undefined}
                className={`pf-dev ${props.selected === pd.id ? 'selected' : ''} ${pd.slot!.manual ? 'manual' : ''} ${pd.review === 'pending' ? 'pending' : ''}`}
                transform={`translate(${x} ${y})`}
                onPointerDown={(ev) => {
                  pick(pd.id);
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
                  polesOf(pd).flatMap((pole) =>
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
                {props.wiring && (pd.kind === 'knxActuator' || pd.kind === 'knxBinaryInput') && (
                  <>
                    {pd.kind === 'knxActuator' && (
                      <circle cx={poleDx(pd, null)} cy={g.devH - 5} r={3} className="pf-port" />
                    )}
                    {Array.from({ length: pd.channels ?? 0 }, (_, c) => (
                      <circle
                        key={c}
                        cx={channelDx(pd, c + 1, 0, 1)}
                        cy={5}
                        r={3}
                        data-testid="pf-port"
                        className="pf-port"
                      />
                    ))}
                  </>
                )}
                <text x={(w * MOD - 2) / 2} y={props.wiring ? 22 : 16} className="pf-label">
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
              </g>
            );
          })}
          {props.wiring && (
            <g className="pf-wiring">
              {/* hřebenová propojka chrániče: jedno izolované těleso pod přístroji, ven jdou jen zuby */}
              {props.devices
                .filter((rcd) =>
                  props.wiring!.links.some((l) => l.from === rcd.id && l.kind === 'busbar'),
                )
                .map((rcd) => {
                  const members = props
                    .wiring!.links.filter((l) => l.from === rcd.id && l.kind === 'busbar')
                    .map((l) => byId.get(l.to))
                    .filter((d): d is PanelDevice => d !== undefined);
                  // fáze, které jističe odebírají; zub jen k jističům této fáze
                  const top = rowTop(rcd.slot!.row) + g.top + g.devH;
                  const cls = hl(rcd.id, ...members.map((d) => d.id));
                  const bars = ([...LINE_PHASES, null] as (LinePhase | null)[])
                    .map((ph) => ({
                      ph,
                      to: members.filter((d) => phasesOf(d.id).includes(ph)),
                    }))
                    .filter((b) => b.to.length > 0)
                    .map(({ ph, to }) => ({
                      ph,
                      teeth: [rcd, ...to].map((d) => ({ id: d.id, x: slotX(d) + poleDx(d, ph) })),
                    }));
                  const xs = bars.flatMap((b) => b.teeth.map((q) => q.x));
                  return (
                    <g
                      key={rcd.id}
                      data-testid="panel-busbar"
                      data-from={rcd.label}
                      data-phases={bars.map((b) => b.ph ?? '').join(',')}
                    >
                      {bars.flatMap(({ ph, teeth }) =>
                        teeth.map((q) => (
                          <line
                            key={`${ph ?? 'x'}-${q.id}`}
                            data-phase={ph ?? ''}
                            x1={q.x}
                            y1={top - 2}
                            x2={q.x}
                            y2={top + 6}
                            className={`pf-busbar-tooth ${ph?.toLowerCase() ?? ''} ${hl(rcd.id, q.id)}`}
                          />
                        )),
                      )}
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
                    {' · '}
                    {t('panelView.blocks', {
                      lnpe: props.wiring.blocks.lnpe,
                      ll: props.wiring.blocks.ll,
                      ft: props.wiring.blocks.feedThrough,
                    })}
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
                          className={`pf-out-wire ${w.core.toLowerCase()} ${hl(...w.ids)}`}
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
                              <rect width={TERM_W - 1} height={TERM_H} rx={1} className="pf-body" />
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
                    /** Přístroje, ke kterým vodič patří (zvýraznění); bez nich přívod. */
                    ids?: Id[];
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
                        ...(w.label ? { rcd: w.label } : {}),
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
                        />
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
                className={`pf-junction ${of[0]!.core.toLowerCase()} ${hlBar(barsOf(of[0]!), ...ids)}`}
              />
            ));
          })}
          {ghost && (
            <rect
              data-testid="panel-drop-ghost"
              data-free={ghost.free}
              data-row={ghost.row}
              data-index={ghost.index}
              x={g.padX + ghost.index * MOD}
              y={rowTop(ghost.row) + g.top}
              width={ghost.w * MOD - 2}
              height={g.devH}
              rx={3}
              className={`pf-ghost ${ghost.free ? '' : 'taken'}`}
            />
          )}
        </svg>
      )}
    </ZoomBox>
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

function DeviceDetail(props: { pd: PanelDevice }) {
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
  const breakers = siblings.filter((x) => x.kind === 'breaker' || x.kind === 'rcbo');
  return (
    <fieldset data-testid="panel-view-device">
      <legend>{t('panelView.device', { label: pd.label || '?' })}</legend>
      <PanelDeviceParameters key={pd.id} pd={pd} />
      {commandError && (
        <p className="hint warn" role="alert" data-testid="panel-command-error">
          {t('editor.commandRejected', { message: commandError })}
        </p>
      )}
      {(pd.kind === 'rcd' || pd.kind === 'breaker' || pd.kind === 'rcbo') && (
        <PhaseFields pd={pd} />
      )}
      {pd.kind === 'breaker' && (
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
      {pd.kind === 'knxActuator' && (
        <SelectField
          label={t('panelView.fedBy')}
          value={pd.supplyId ?? ''}
          testId="pd-fed-from"
          options={[
            ['', t('panelView.fedByNone')],
            ...breakers.map(
              (x) => [x.id, `${x.label} · ${t(`panelDevice.kind.${x.kind}`)}`] as [string, string],
            ),
          ]}
          onChange={(v) =>
            dispatch(updatePanelDevice({ id: pd.id, supplyId: (v || null) as Id | null }))
          }
        />
      )}
      <OptionalNumberField
        label={`${t('panelView.modules')} (${t('panelView.modulesDefault', { n: defaultModules({ ...pd, modules: null }) })})`}
        value={pd.modules}
        testId="pd-modules"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, modules: v }))}
      />
      {pd.slot && (
        <p className="meta">
          {t('panelView.position', { row: pd.slot.row + 1, index: pd.slot.index + 1 })}
          {pd.slot.manual && ` · ${t('panelView.manual')}`}
        </p>
      )}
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
