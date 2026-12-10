import {
  ENCLOSURE_MOUNTINGS,
  type Id,
  PANEL_DEVICE_KINDS,
  type PanelDevice,
  type PanelDeviceKind,
} from '@ed/core';
import {
  type LayoutIssue,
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
} from '@ed/electrical';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type PanelSub, useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { CircuitTableView, PanelSchema } from './PanelDiagram';

const SUB_VIEWS: PanelSub[] = ['front', 'schema', 'circuits'];

/** Měřítko čelního pohledu: px na modul (17,5 mm) a výška řady. */
const MOD = 36;
const ROW_H = 120;
const PAD = 24;

const KIND_COLOR: Partial<Record<PanelDeviceKind, string>> = {
  rcd: '#dbeafe',
  rcbo: '#e0e7ff',
  breaker: '#f1f5f9',
  mainSwitch: '#fee2e2',
  spd: '#fef3c7',
  meter: '#ecfccb',
  knxPsu: '#dcfce7',
  knxIp: '#dcfce7',
  knxActuator: '#dcfce7',
  knxBinaryInput: '#dcfce7',
  terminalN: '#e0f2fe',
  terminalPe: '#d9f99d',
  terminalBlock: '#f5f5f4',
};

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
  const setSub = useProjectStore((s) => s.setPanelSub);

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
        <SelectField
          label={t('panelView.addMore')}
          value=""
          testId="panel-view-add"
          options={[
            ['', '+'],
            ...PANEL_DEVICE_KINDS.map((k) => [k, t(`panelDevice.kind.${k}`)] as [string, string]),
          ]}
          onChange={(v) => {
            if (!v) return;
            const kind = v as PanelDeviceKind;
            dispatch(
              addPanelDevice({
                panelId: panel.id,
                kind,
                label: nextPanelDeviceLabel(p, panel.id, kind),
              }),
            );
          }}
        />
        {sel && sel.panelId === panel.id && <DeviceDetail pd={sel} />}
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
        {sub === 'circuits' && (
          <CircuitTableView panelId={panel.id} selected={selected} onSelect={setSelected} />
        )}
        {sub === 'front' && (
          <>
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

/** Čelní pohled: řady DIN lišt, přístroje jako obdélníky, přetažení přichytí na modul. */
function Front(props: {
  rows: number;
  perRow: number;
  devices: PanelDevice[];
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  onMove: (id: Id, row: number, index: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: Id; dx: number; dy: number; x: number; y: number } | null>(
    null,
  );
  const W = PAD * 2 + props.perRow * MOD;
  const H = PAD * 2 + props.rows * ROW_H;
  const toLocal = (ev: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) * W) / r.width, y: ((ev.clientY - r.top) * H) / r.height };
  };
  const snap = (x: number, y: number) => ({
    row: Math.max(0, Math.min(props.rows - 1, Math.floor((y - PAD) / ROW_H))),
    index: Math.max(0, Math.round((x - PAD) / MOD)),
  });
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
        const s = snap(drag.x, drag.y + ROW_H / 2);
        if (pd) s.index = Math.min(s.index, Math.max(0, props.perRow - width(pd)));
        setDrag(null);
        if (pd && (s.row !== pd.slot?.row || s.index !== pd.slot?.index))
          props.onMove(drag.id, s.row, s.index);
      }}
      onPointerLeave={() => setDrag(null)}
    >
      <rect x={1} y={1} width={W - 2} height={H - 2} rx={8} className="pf-box" />
      {Array.from({ length: props.rows }, (_, r) => (
        <g key={r}>
          <rect
            x={PAD - 6}
            y={PAD + r * ROW_H + ROW_H / 2 - 9}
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
              x={PAD + i * MOD + 2}
              y={PAD + r * ROW_H + 14}
              width={MOD - 4}
              height={ROW_H - 28}
              className="pf-free"
            />
          ))}
        </g>
      ))}
      {props.devices.map((pd) => {
        const w = width(pd);
        const dragging = drag?.id === pd.id;
        const x = dragging ? drag.x : PAD + pd.slot!.index * MOD;
        const y = dragging ? drag.y : PAD + pd.slot!.row * ROW_H + 10;
        return (
          <g
            key={pd.id}
            data-testid="panel-front-device"
            data-label={pd.label}
            data-row={pd.slot!.row}
            data-index={pd.slot!.index}
            className={`pf-dev ${props.selected === pd.id ? 'selected' : ''} ${pd.slot!.manual ? 'manual' : ''}`}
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
              height={ROW_H - 20}
              rx={3}
              style={{ fill: KIND_COLOR[pd.kind] ?? '#f8fafc' }}
            />
            <rect
              x={4}
              y={(ROW_H - 20) / 2 - 10}
              width={w * MOD - 10}
              height={20}
              className="pf-face"
            />
            <text x={(w * MOD - 2) / 2} y={16} className="pf-label">
              {pd.label || '?'}
            </text>
            <text x={(w * MOD - 2) / 2} y={ROW_H - 28} className="pf-meta">
              {meta(pd)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function meta(pd: PanelDevice): string {
  if (pd.kind === 'breaker' || pd.kind === 'rcbo')
    return `${pd.characteristic ?? ''}${pd.ratedCurrentA ?? ''}`;
  if (pd.kind === 'rcd') return pd.ratedCurrentA ? `${pd.ratedCurrentA}A` : '';
  if (pd.kind === 'knxActuator') return pd.channels ? `${pd.channels}×` : '';
  return '';
}

function DeviceDetail(props: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { pd } = props;
  return (
    <fieldset data-testid="panel-view-device">
      <legend>{t('panelView.device', { label: pd.label || '?' })}</legend>
      <p className="meta">{t(`panelDevice.kind.${pd.kind}`)}</p>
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
    </fieldset>
  );
}
