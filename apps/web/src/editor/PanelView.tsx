import {
  ENCLOSURE_MOUNTINGS,
  type Id,
  LINE_PHASES,
  type LinePhase,
  type PanelDevice,
  type NetworkType,
  updateProjectSettings,
} from '@ed/core';
import {
  type LayoutIssue,
  acceptPanelReview,
  defaultModules,
  layoutPanel,
  movePanelDevice,
  previewPanelLayout,
  setPanelFeed,
  unpinPanelDevice,
  updateEnclosure,
  updatePanelDevice,
  type PanelWiring,
  terminalBodies,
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
function frontGeometry(wiring: boolean, bandH: number) {
  return wiring
    ? { padX: 48, padT: 24 + bandH + 24, top: 44, rowH: 176, devH: 100 }
    : { padX: PAD, padT: PAD, top: 10, rowH: ROW_H, devH: ROW_H - 20 };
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
  wiring: PanelWiring | null;
}) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  /** Klik na PE přípojnici: ukázat lišty, kterými jde PE řadových svorek. */
  const [peShown, setPeShown] = useState(false);
  const [drag, setDrag] = useState<{ id: Id; dx: number; dy: number; x: number; y: number } | null>(
    null,
  );
  const W0 = 48 * 2 + props.perRow * MOD;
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
  const g = frontGeometry(props.wiring !== null, terms.rows * termRowH);
  const W = props.wiring ? W0 : g.padX * 2 + props.perRow * MOD;
  const H = g.padT + props.rows * g.rowH + (props.wiring ? 8 : g.padT);
  const rowTop = (r: number) => g.padT + r * g.rowH;
  const toLocal = (ev: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) * W) / r.width, y: ((ev.clientY - r.top) * H) / r.height };
  };
  const snap = (x: number, yCenter: number) => ({
    row: Math.max(0, Math.min(props.rows - 1, Math.floor((yCenter - g.padT) / g.rowH))),
    index: Math.max(0, Math.round((x - g.padX) / MOD)),
  });
  const pos = (pd: PanelDevice) => {
    const dragging = drag?.id === pd.id;
    return {
      x: dragging ? drag.x : g.padX + pd.slot!.index * MOD,
      y: dragging ? drag.y : rowTop(pd.slot!.row) + g.top,
    };
  };
  const byId = new Map(props.devices.map((d) => [d.id, d]));

  /** Vodič: z horní hrany zdroje nahoru do pruhu nad řadou, případně levým okrajem do jiné řady. */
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
  const poleX = (pd: PanelDevice, pole: string | null) => {
    const { x } = pos(pd);
    if (pd.kind === 'knxActuator') return x + MOD / 2;
    const poles = polesOf(pd);
    const i = poles.indexOf(pole ?? 'L');
    // neznámá fáze širokého přístroje: prostřední pól
    const at = i >= 0 ? i : poles.includes('L2') && !pole ? 1 : 0;
    return x + ((at + 0.5) / poles.length) * (width(pd) * MOD - 2);
  };
  /** Svorka vývodu aktoru: kanály po celé šířce, `j` z `n` žil kanálu vedle sebe. */
  const channelX = (pd: PanelDevice, channel: number, j: number, n: number) => {
    const used = (props.wiring?.terminals ?? [])
      .filter((x) => x.panelDeviceId === pd.id)
      .map((x) => x.channel);
    const pitch = (width(pd) * MOD - 2) / Math.max(1, pd.channels ?? 0, ...used);
    return pos(pd).x + (channel - 0.5) * pitch + ((j - (n - 1) / 2) * pitch) / Math.max(2, n);
  };
  const outBottom = (pd: PanelDevice) => !inBottom(pd);
  /** `j` = pořadí fázového vodiče v souběhu (rozestup vodorovných úseků). */
  const port = (
    pd: PanelDevice,
    bottom: boolean,
    lane: number,
    phase: LinePhase | null,
    j: number,
  ) => {
    const d = pos(pd);
    return {
      x: poleX(pd, phase),
      y: bottom ? d.y + g.devH : d.y,
      lane: bottom ? d.y + g.devH + 17 + (lane % 3) * 3 + j * 2 : d.y - 16 - (lane % 4) * 6 - j * 2,
      bottom,
    };
  };
  const wirePath = (
    from: PanelDevice | null,
    to: PanelDevice,
    lane: number,
    phase: LinePhase | null,
    j: number,
  ): string => {
    const tp = port(to, inBottom(to), lane, phase, j);
    const gutter = 10 + (lane % 4) * 6 + j * 2;
    if (!from) {
      // z přívodní svorky své fáze (jednofázový přívod má jen L), jinak ze středu fázových svorek
      const inc = terms.items[0]!;
      const lines = inc.g.conductors.filter((c) => /^L/.test(c)).length || 1;
      const k = phase ? Math.max(0, inc.g.conductors.indexOf(phase)) : -1;
      const xIn = k >= 0 ? inc.x + k * INC_W + (INC_W - 2) / 2 : inc.x + (lines * INC_W) / 2 - 1;
      const yIn = 24 + inc.row * termRowH + TERM_BOTTOM;
      const band = 24 + terms.rows * termRowH + 20 + (lane % 4) * 6 + j * 2;
      return to.slot!.row === 0 && !tp.bottom && drag?.id !== to.id
        ? `M${xIn} ${yIn} V${band} H${tp.x} V${tp.y}`
        : `M${xIn} ${yIn} V${band} H${gutter} V${tp.lane} H${tp.x} V${tp.y}`;
    }
    const fp = port(from, outBottom(from), lane, phase, j);
    if (
      from.slot!.row === to.slot!.row &&
      fp.bottom === tp.bottom &&
      drag?.id !== from.id &&
      drag?.id !== to.id
    )
      return `M${fp.x} ${fp.y} V${fp.lane} H${tp.x} V${tp.y}`;
    return `M${fp.x} ${fp.y} V${fp.lane} H${gutter} V${tp.lane} H${tp.x} V${tp.y}`;
  };
  // zvýraznění vodičů vybraného přístroje (nebo přívodu): jeho vodiče zesílí, ostatní zesvětlají
  const sel = props.selected;
  const hl = (...ids: (Id | null | undefined)[]) =>
    sel === null ? '' : ids.some((id) => (id ?? INCOMING) === sel) ? 'hl' : 'dim';
  // lišty, po kterých jde PE svorek vybraného přístroje (u chrániče i obvodů pod ním) na PE přípojnici
  const peTaps = tapped.filter((it) => {
    if (!it.g.conductors.includes('PE')) return false;
    const pd = byId.get(it.g.panelDeviceId);
    return sel === null ? peShown : pd !== undefined && (pd.id === sel || it.g.nBar === sel);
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
            onClick={() => props.onSelect(null)}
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
              {props.wiring.links.map((l, i) => {
                const to = byId.get(l.to);
                const from = l.from ? byId.get(l.from) : null;
                if (!to || from === undefined || l.kind === 'busbar') return null;
                const ph = phasesOf(l.to);
                return (
                  <g
                    key={i}
                    data-testid="panel-wire"
                    data-from={from?.label ?? ''}
                    data-to={to.label}
                    data-kind={l.kind}
                    data-phases={ph.filter(Boolean).join(',')}
                  >
                    {ph.map((x, j) => (
                      <path
                        key={j}
                        className={`pf-wire ${l.kind} ${x?.toLowerCase() ?? ''} ${hl(l.from, l.to)}`}
                        d={wirePath(from, to, i, x, j)}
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
                  props.onSelect(pd.id);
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
                        cx={poleX(pd, pole) - x}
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
                      <circle cx={poleX(pd, null) - x} cy={g.devH - 5} r={3} className="pf-port" />
                    )}
                    {Array.from({ length: pd.channels ?? 0 }, (_, c) => (
                      <circle
                        key={c}
                        cx={channelX(pd, c + 1, 0, 1) - x}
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
              {/* hřebenové propojky chráničů: lišta pod přístroji z výstupu chrániče do vstupů jističů */}
              {props.devices
                .filter((rcd) =>
                  props.wiring!.links.some((l) => l.from === rcd.id && l.kind === 'busbar'),
                )
                .map((rcd) => {
                  const members = props
                    .wiring!.links.filter((l) => l.from === rcd.id && l.kind === 'busbar')
                    .map((l) => byId.get(l.to))
                    .filter((d): d is PanelDevice => d !== undefined);
                  const r = pos(rcd);
                  // lišta pro každou fázi, kterou jističe odebírají; zub jen k jističům této fáze
                  const bars = ([...LINE_PHASES, null] as (LinePhase | null)[])
                    .map((ph, j) => ({
                      ph,
                      j,
                      to: members.filter((d) => phasesOf(d.id).includes(ph)),
                    }))
                    .filter((b) => b.to.length > 0);
                  return (
                    <g
                      key={rcd.id}
                      data-testid="panel-busbar"
                      data-from={rcd.label}
                      data-phases={bars.map((b) => b.ph ?? '').join(',')}
                    >
                      {bars.map(({ ph, j, to }) => {
                        const top = r.y + g.devH;
                        const y = top + 5 + (j % 3) * 3.5;
                        const xs = [rcd, ...to].map((d) => poleX(d, ph));
                        const cls = `${ph?.toLowerCase() ?? ''} ${hl(rcd.id, ...to.map((d) => d.id))}`;
                        return (
                          <g key={ph ?? 'x'} data-phase={ph ?? ''}>
                            <line
                              x1={Math.min(...xs)}
                              y1={y}
                              x2={Math.max(...xs)}
                              y2={y}
                              className={`pf-busbar ${cls}`}
                            />
                            {xs.map((x, i) => (
                              <line
                                key={i}
                                x1={x}
                                y1={top}
                                x2={x}
                                y2={y}
                                className={`pf-busbar-tooth ${cls}`}
                              />
                            ))}
                          </g>
                        );
                      })}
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
                {/* kabelový žlab mezi svorkami a přístroji */}
                <rect
                  x={g.padX - 6}
                  y={24 + terms.rows * termRowH - 2}
                  width={props.perRow * MOD + 12}
                  height={g.padT - (24 + terms.rows * termRowH) - 4}
                  className="pf-duct"
                />
                <text
                  x={g.padX + (props.perRow * MOD) / 2}
                  y={24 + terms.rows * termRowH + 13}
                  className="pf-duct-label"
                >
                  {t('panelView.duct')}
                </text>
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
                        className="pf-term-group incoming"
                        onClick={() => {
                          if (c !== 'PE') return;
                          props.onSelect(null);
                          setPeShown(!peRows.length || sel !== null);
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
                  const dev = byId.get(tg.panelDeviceId);
                  const active = props.selected === tg.panelDeviceId;
                  // vodič od horní svorky přístroje k L svorce skupiny
                  // (žaluzie má dva spínané směry, tedy dva vodiče)
                  const wires: { d: string; core: string }[] = [];
                  const blind = tg.conductors.filter((c) => c === 'BK' || c === 'BN');
                  const low = tg.conductors.every((c) => /^(\d+|PE)$/.test(c));
                  const lines = tg.conductors.filter((c) => /^L\d$/.test(c));
                  const cores = [
                    ...(isIncoming(tg)
                      ? []
                      : blind.length
                        ? blind
                        : lines.length
                          ? lines
                          : low
                            ? terminalBodies(tg).map((b) => b[0]!)
                            : [terminalBodies(tg)[0]![0]!]),
                    // jistič s chráničem má vlastní svorku N
                    ...(tg.nBar === 'device' && tg.ownNPe ? ['N'] : []),
                  ];
                  for (const [j, core] of cores.entries()) {
                    // N aktoru napájeného jističem s chráničem vede ze svorky N tohoto jističe
                    const src = core === 'N' && dev?.supplyId ? byId.get(dev.supplyId) : dev;
                    if (!src?.slot) continue;
                    const d = pos(src);
                    // aktor má svorky po kanálech, ostatní přístroje po pólech
                    const own = cores.filter((c) => c !== 'N');
                    const xd =
                      src.kind === 'knxActuator'
                        ? channelX(src, tg.channel, j, own.length)
                        : poleX(src, core === 'L' ? (phasesOf(src.id)[0] ?? null) : core);
                    const laneY = d.y - 20 - (k % 4) * 4;
                    const bandBottom = 24 + terms.rows * termRowH + 4 + (k % 5) * 3 + j * 1.5;
                    const xt = coreX(tg, x, core)!;
                    const yt = ty + TERM_BOTTOM;
                    const path =
                      src.slot.row === 0 && drag?.id !== src.id
                        ? `M${xd} ${d.y} V${bandBottom} H${xt} V${yt}`
                        : `M${xd} ${d.y} V${laneY} H${W - 14 - (k % 4) * 5} V${bandBottom} H${xt} V${yt}`;
                    // jednofázový vývod má barvu fáze svého jističe
                    const ph = core === 'L' && dev ? (phasesOf(dev.id)[0] ?? '') : core;
                    wires.push({ d: path, core: ph || core });
                  }
                  return (
                    <g
                      key={`${tg.label}-${k}`}
                      data-testid={
                        tg.panelDeviceId === INCOMING ? 'panel-incoming' : 'panel-terminal-group'
                      }
                      data-label={tg.label}
                      data-conductors={tg.conductors.join(',')}
                      className={`pf-term-group ${active ? 'active' : ''} ${tg.panelDeviceId === INCOMING ? 'incoming' : ''}`}
                      onClick={() => props.onSelect(tg.panelDeviceId)}
                    >
                      {wires.map((q) => (
                        <path
                          key={q.core}
                          d={q.d}
                          className={`pf-out-wire ${q.core.toLowerCase()} ${hl(tg.panelDeviceId)}`}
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
                    });
                    paths.push({
                      d: `M${cx(bpe) + 4} ${yb(bpe.row)} V${y0 + 14} H${cx(bn)} V${yb(bn.row)}`,
                      cls: 'pf-link n',
                      testId: 'panel-pen-split',
                    });
                  }
                  const xN = xc('N');
                  if (xN !== null)
                    paths.push({
                      d: `M${xN} ${y0} V${y0 + 14} H${cx(bn)} V${yb(bn.row)}`,
                      cls: 'pf-link n',
                    });
                  const xPe = xc('PE');
                  if (xPe !== null)
                    paths.push({
                      d: `M${xPe} ${y0} V${y0 + 8} H${cx(bpe)} V${yb(bpe.row)}`,
                      cls: 'pf-link pe',
                    });
                  if (met)
                    paths.push({
                      d: `M${cx(bpe) - 4} ${yb(bpe.row)} V${y0 + 20} H${cx(met)} V${yb(met.row)}`,
                      cls: 'pf-link pe',
                      testId: 'panel-met-link',
                    });
                  for (const b of props.wiring!.nBars) {
                    if (b.id === 'main') continue;
                    const bar = at(nBridgeId(b.id));
                    const rcd = byId.get(b.id);
                    if (!bar || !rcd?.slot) continue;
                    const r = pos(rcd);
                    // N z výstupu chrániče (dole) pravým okrajem nahoru na N svorkovnici chrániče
                    const xr = poleX(rcd, 'N');
                    const yo = r.y + g.devH;
                    const k = props.wiring!.nBars.indexOf(b);
                    const right = W - 14 - (k % 4) * 5;
                    const band = 24 + terms.rows * termRowH + 10;
                    paths.push({
                      d: `M${xr} ${yo} V${yo + 30 - (k % 3)} H${right} V${band} H${cx(bar)} V${yb(bar.row)}`,
                      cls: 'pf-link n rcd',
                      testId: 'panel-rcd-n',
                      rcd: rcd.label,
                      ids: [rcd.id],
                    });
                  }
                  // vstupní N chráničů a RCBO z hlavní N přípojnice (za rozdělením PEN)
                  for (const [k, id] of props.wiring!.neutralFeeds.entries()) {
                    const pd = byId.get(id);
                    if (!pd?.slot) continue;
                    const q = pos(pd);
                    const xn = poleX(pd, 'N');
                    const below = inBottom(pd);
                    const band = 24 + terms.rows * termRowH + 47 + (k % 3) * 2;
                    const gutter = 36 + (k % 3) * 2;
                    const yd = below ? q.y + g.devH : q.y;
                    const lane = below ? yd + 27 : yd - 10 - (k % 3) * 2;
                    const direct = pd.slot.row === 0 && !below && drag?.id !== id;
                    paths.push({
                      d: `M${bn.x + 6} ${yb(bn.row)} V${band} H${direct ? xn : gutter}${direct ? '' : ` V${lane} H${xn}`} V${yd}`,
                      cls: 'pf-link n rcd',
                      testId: 'panel-n-feed',
                      rcd: pd.label,
                      ids: [id],
                    });
                  }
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
                        sel && net.bar === nBridgeId(sel)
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
                          className={`${q.cls} ${hl(...(q.ids ?? [INCOMING]))}`}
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
