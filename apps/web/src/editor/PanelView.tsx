import {
  ENCLOSURE_MOUNTINGS,
  type Id,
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
  terminalConductors,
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

/** Svorka v měřítku lišty (12 px ≈ 6 mm, modul 36 px = 17,5 mm) a výška řady svorkovnice. */
const TERM_W = 12;
const TERM_H = 28;
/** Horní hrana svorky pod popiskem a její spodní hrana (odtud vedou vodiče) v řadě. */
const TERM_TOP = 14;
const TERM_BOTTOM = TERM_TOP + TERM_H;
const TERM_ROW_H = 66;
const TERM_GAP = 8;
const BRIDGE_W = 34;
/** Patra N a PE patrové svorky L/N/PE vedle fázové části. */
const LNPE_TIERS = 9;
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

/**
 * Svorky skupiny, které se kreslí: u vývodů jen fázové a další žíly – N a PE končí na společných
 * můstcích, kde se ukazuje jen počet připojených vodičů (žaluzie mají svorky pro všechny žíly).
 */
const shownConductors = (g: TerminalGroup) =>
  g.panelDeviceId === INCOMING || isBridge(g.panelDeviceId) ? g.conductors : terminalConductors(g);

/** Rozmístění skupin svorek do řad svorkovnice (zalomí se podle šířky skříně). */
function layoutTerminals(groups: TerminalGroup[], left: number, maxWidth: number) {
  // w = šířka skupiny i s popiskem, x a tw = poloha a šířka samotných svorek
  const out: { g: TerminalGroup; x: number; row: number; w: number; tw: number }[] = [];
  let x = 0;
  let row = 0;
  for (const g of groups) {
    const tw = isBridge(g.panelDeviceId)
      ? BRIDGE_W
      : shownConductors(g).length * TERM_W + (g.block === 'lnpe' ? LNPE_TIERS : 0);
    const w = Math.max(tw, Math.ceil(g.label.length * LABEL_CH));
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
  const g = frontGeometry(props.wiring !== null, terms.rows * TERM_ROW_H);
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
  const inBottom = (pd: PanelDevice) => pd.kind === 'breaker' || pd.kind === 'rcbo';
  const outBottom = (pd: PanelDevice) => !inBottom(pd);
  const port = (pd: PanelDevice, bottom: boolean, lane: number) => {
    const d = pos(pd);
    return {
      x: d.x + (width(pd) * MOD) / 2 + (lane % 3) * 3 - 3,
      y: bottom ? d.y + g.devH : d.y,
      lane: bottom ? d.y + g.devH + 12 + (lane % 3) * 3 : d.y - 16 - (lane % 4) * 6,
      bottom,
    };
  };
  const wirePath = (from: PanelDevice | null, to: PanelDevice, lane: number): string => {
    const tp = port(to, inBottom(to), lane);
    const gutter = 10 + (lane % 4) * 6;
    if (!from) {
      // z přívodních svorek (fázová svorka přístroje, jinak střed fázových svorek)
      const inc = terms.items[0]!;
      const phases = inc.g.conductors.filter((c) => /^L/.test(c)).length || 1;
      const k = to.phases?.length === 1 ? inc.g.conductors.indexOf(to.phases[0]!) : -1;
      const xIn =
        k >= 0 ? inc.x + k * TERM_W + (TERM_W - 2) / 2 : inc.x + (phases * TERM_W) / 2 - 1;
      const yIn = 24 + inc.row * TERM_ROW_H + TERM_BOTTOM;
      const band = 24 + terms.rows * TERM_ROW_H + 20 + (lane % 4) * 3;
      return to.slot!.row === 0 && !tp.bottom && drag?.id !== to.id
        ? `M${xIn} ${yIn} V${band} H${tp.x} V${tp.y}`
        : `M${xIn} ${yIn} V${band} H${gutter} V${tp.lane} H${tp.x} V${tp.y}`;
    }
    const fp = port(from, outBottom(from), lane);
    if (
      from.slot!.row === to.slot!.row &&
      fp.bottom === tp.bottom &&
      drag?.id !== from.id &&
      drag?.id !== to.id
    )
      return `M${fp.x} ${fp.y} V${fp.lane} H${tp.x} V${tp.y}`;
    return `M${fp.x} ${fp.y} V${fp.lane} H${gutter} V${tp.lane} H${tp.x} V${tp.y}`;
  };

  return (
    <svg
      ref={svgRef}
      className="panel-front"
      data-testid="panel-front"
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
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
      <rect x={1} y={1} width={W - 2} height={H - 2} rx={8} className="pf-box" />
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
            return (
              <path
                key={i}
                data-testid="panel-wire"
                data-from={from?.label ?? ''}
                data-to={to.label}
                data-kind={l.kind}
                className={`pf-wire ${l.kind}`}
                d={wirePath(from, to, i)}
              >
                <title>
                  {t(`panelView.link_${l.kind}`, {
                    from: from?.label ?? t('sld.supply'),
                    to: to.label,
                  })}
                </title>
              </path>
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
            <rect x={4} y={g.devH / 2 - 10} width={w * MOD - 10} height={20} className="pf-face" />
            <text x={(w * MOD - 2) / 2} y={16} className="pf-label">
              {pd.label || '?'}
            </text>
            {pd.phases && (
              <text x={(w * MOD - 2) / 2} y={30} className="pf-phase" data-testid="pf-phase">
                {phaseText(pd.phases)}
              </text>
            )}
            <text x={(w * MOD - 2) / 2} y={g.devH - 8} className="pf-meta">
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
              const xs = [rcd, ...members].map((d) => pos(d).x + (width(d) * MOD) / 2 - 1);
              const y = r.y + g.devH + 7;
              return (
                <g key={rcd.id} data-testid="panel-busbar" data-from={rcd.label}>
                  <line
                    x1={Math.min(...xs)}
                    y1={y}
                    x2={Math.max(...xs)}
                    y2={y}
                    className="pf-busbar"
                  />
                  {xs.map((x, i) => (
                    <line key={i} x1={x} y1={y - 7} x2={x} y2={y} className="pf-busbar-tooth" />
                  ))}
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
                y={24 + r * TERM_ROW_H + TERM_TOP + TERM_H / 2 - 9}
                width={props.perRow * MOD + 12}
                height={18}
                className="pf-rail"
              />
            ))}
            {/* kabelový žlab mezi svorkami a přístroji */}
            <rect
              x={g.padX - 6}
              y={24 + terms.rows * TERM_ROW_H - 2}
              width={props.perRow * MOD + 12}
              height={g.padT - (24 + terms.rows * TERM_ROW_H) - 4}
              className="pf-duct"
            />
            <text
              x={g.padX + (props.perRow * MOD) / 2}
              y={24 + terms.rows * TERM_ROW_H + 13}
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
                  ft: props.wiring.blocks.feedThrough,
                })}
              </tspan>
            </text>
            {terms.items.map(({ g: tg, x, row, tw }, k) => {
              const ty = 24 + row * TERM_ROW_H;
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
                    className="pf-term-group incoming"
                  >
                    <text x={x + tw / 2} y={ty + 11} className="pf-term-label">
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
                        : t('panelView.bridgeCount', { c: tg.label, n })}
                    </title>
                  </g>
                );
              }
              const dev = byId.get(tg.panelDeviceId);
              const active = props.selected === tg.panelDeviceId;
              // vodič od horní svorky přístroje k L svorce skupiny
              // (žaluzie má dva spínané směry, tedy dva vodiče)
              const wires: { d: string; core: string }[] = [];
              const cores = tg.conductors.filter((c) => c === 'BK' || c === 'BN');
              for (const [j, core] of (cores.length ? cores : ['L']).entries()) {
                if (!dev?.slot) break;
                const d = pos(dev);
                const xd = d.x + (width(dev) * MOD) / 2 + 4 + j * 4;
                const laneY = d.y - 20 - (k % 4) * 4;
                const bandBottom = 24 + terms.rows * TERM_ROW_H + 4 + (k % 5) * 3 + j * 1.5;
                const xt = x + j * TERM_W + (TERM_W - 2) / 2;
                const yt = ty + TERM_BOTTOM;
                const path =
                  dev.slot.row === 0 && drag?.id !== dev.id
                    ? `M${xd} ${d.y} V${bandBottom} H${xt} V${yt}`
                    : `M${xd} ${d.y} V${laneY} H${W - 14 - (k % 4) * 5} V${bandBottom} H${xt} V${yt}`;
                wires.push({ d: path, core });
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
                    <path key={q.core} d={q.d} className={`pf-out-wire ${q.core.toLowerCase()}`} />
                  ))}
                  <text x={x + tw / 2} y={ty + 11} className="pf-term-label">
                    {tg.label}
                  </text>
                  {tg.block === 'lnpe' && (
                    <g data-testid="panel-lnpe">
                      <rect
                        x={x - 2}
                        y={ty + TERM_TOP - 2}
                        width={tw + 2}
                        height={TERM_H + 4}
                        rx={3}
                        className="pf-lnpe"
                      />
                      <rect
                        x={x + TERM_W - 1}
                        y={ty + TERM_TOP + 2}
                        width={4}
                        height={TERM_H - 4}
                        className="pf-lnpe-tier n"
                      />
                      <rect
                        x={x + TERM_W + 3}
                        y={ty + TERM_TOP + 2}
                        width={4}
                        height={TERM_H - 4}
                        className="pf-lnpe-tier pe"
                      />
                    </g>
                  )}
                  {shownConductors(tg).map((c, i) => (
                    <g key={i} transform={`translate(${x + i * TERM_W} ${ty + TERM_TOP})`}>
                      <rect
                        width={TERM_W - 2}
                        height={TERM_H}
                        rx={1.5}
                        data-core={c}
                        className={`pf-term ${TERM_CLASS(c)}`}
                      />
                      {c === 'PEN' && (
                        <>
                          <rect width={TERM_W - 2} height={4} className="pf-pen-end" />
                          <rect
                            y={TERM_H - 4}
                            width={TERM_W - 2}
                            height={4}
                            className="pf-pen-end"
                          />
                        </>
                      )}
                      <circle cx={(TERM_W - 2) / 2} cy={7} r={2.5} className="pf-term-screw" />
                      <text x={(TERM_W - 2) / 2} y={21} className="pf-term-c">
                        {c}
                      </text>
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
              const yb = (row: number) => 24 + row * TERM_ROW_H + TERM_BOTTOM;
              const cx = (it: { x: number; tw: number }) => it.x + (it.tw - 2) / 2;
              const xc = (c: string) => {
                const k = inc.g.conductors.indexOf(c);
                return k < 0 ? null : inc.x + k * TERM_W + (TERM_W - 2) / 2;
              };
              const y0 = yb(inc.row);
              const paths: { d: string; cls: string; testId?: string; rcd?: string }[] = [];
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
                const xr = r.x + (width(rcd) * MOD) / 2 - 8;
                const yo = r.y + g.devH;
                const k = props.wiring!.nBars.indexOf(b);
                const right = W - 14 - (k % 4) * 5;
                const band = 24 + terms.rows * TERM_ROW_H + 10;
                paths.push({
                  d: `M${xr} ${yo} V${yo + 20 - (k % 3) * 2} H${right} V${band} H${cx(bar)} V${yb(bar.row)}`,
                  cls: 'pf-link n rcd',
                  testId: 'panel-rcd-n',
                  rcd: rcd.label,
                });
              }
              return (
                <g>
                  {paths.map((q, k) => (
                    <path
                      key={k}
                      d={q.d}
                      className={q.cls}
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
