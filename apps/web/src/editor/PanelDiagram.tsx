import type { Id } from '@ed/core';
import { type CircuitRow, type SldSymbol, circuitTable, singleLineDiagram } from '@ed/electrical';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { metres, useCableTable, useRoutingOptions } from './routing';

/** Řádky tabulky obvodů rozvaděče (délky a typy kabelů z kabelové tabulky, napětí z profilu). */
export function useCircuitRows(panelId: Id | null): CircuitRow[] {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const cables = useCableTable();
  return useMemo(
    () =>
      panelId === null
        ? []
        : circuitTable(p, panelId, {
            itemOf: opts.itemOf,
            voltageV: opts.profile.defaults.voltageV,
            cables: cables.rows,
          }),
    [p, panelId, opts, cables],
  );
}

const S = 22; // poloviční velikost symbolu

/** Jednoduché značky ve stylu IEC 60617 vlastními tvary (M5 Q35: jen zobrazení v aplikaci). */
function Symbol(props: { s: SldSymbol; selected: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const { s } = props;
  const label = s.kind === 'supply' ? t('sld.supply') : s.label;
  const text = s.kind === 'supply' && s.text ? t('sld.supplyFrom', { from: s.text }) : s.text;
  return (
    <g
      data-testid="sld-symbol"
      data-label={s.label}
      data-kind={s.kind}
      className={`sld-sym ${props.selected ? 'selected' : ''}`}
      transform={`translate(${s.x} ${s.y})`}
      onClick={props.onClick}
    >
      <rect x={-S} y={-S} width={2 * S} height={2 * S} className="sld-hit" />
      {s.kind === 'supply' && <path d={`M${-S} ${-S / 2} L0 ${S / 2} L${S} ${-S / 2} Z`} />}
      {s.kind === 'meter' && (
        <>
          <rect x={-S * 0.8} y={-S * 0.6} width={S * 1.6} height={S * 1.2} />
          <text y={5} className="sld-in">
            kWh
          </text>
        </>
      )}
      {(s.kind === 'mainSwitch' ||
        s.kind === 'breaker' ||
        s.kind === 'rcbo' ||
        s.kind === 'rcd') && (
        <>
          <line x1={0} y1={-S} x2={0} y2={-S / 2} />
          <line x1={0} y1={-S / 2} x2={-S * 0.6} y2={S / 2} />
          <line x1={0} y1={S / 2} x2={0} y2={S} />
          {(s.kind === 'breaker' || s.kind === 'rcbo') && (
            <path d={`M-4 ${-S / 2 - 4} l8 8 M4 ${-S / 2 - 4} l-8 8`} />
          )}
          {(s.kind === 'rcd' || s.kind === 'rcbo') && (
            <ellipse cx={-S * 0.3} cy={S * 0.55} rx={S * 0.55} ry={S * 0.22} />
          )}
        </>
      )}
      {s.kind === 'spd' && (
        <>
          <rect x={-S / 3} y={-S * 0.7} width={(S * 2) / 3} height={S * 1.4} />
          <path d={`M0 ${-S * 0.4} l-4 8 h8 l-4 8`} />
          <line x1={-S / 2} y1={S} x2={S / 2} y2={S} />
        </>
      )}
      <text x={S + 6} y={-4} className="sld-label">
        {label}
      </text>
      {text && (
        <text x={S + 6} y={11} className="sld-meta">
          {text}
        </text>
      )}
    </g>
  );
}

export function PanelSchema(props: {
  panelId: Id;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
}) {
  const p = useProjectStore((s) => s.project);
  const rows = useCircuitRows(props.panelId);
  const d = useMemo(() => singleLineDiagram(p, props.panelId, rows), [p, props.panelId, rows]);
  return (
    <svg
      className="panel-sld"
      data-testid="panel-sld"
      viewBox={`0 0 ${d.width + 120} ${d.height}`}
      width={d.width + 120}
      height={d.height}
    >
      {d.busbars.map((b, i) => (
        <line key={i} x1={b.x1 - 10} y1={b.y} x2={b.x2 + 10} y2={b.y} className="sld-bus" />
      ))}
      {d.lines.map((l, i) => (
        <polyline
          key={i}
          points={l.points.map((q) => `${q.x},${q.y}`).join(' ')}
          className="sld-wire"
        />
      ))}
      {d.symbols.map((s, i) => (
        <Symbol
          key={i}
          s={s}
          selected={s.panelDeviceId !== null && s.panelDeviceId === props.selected}
          onClick={() => props.onSelect(s.panelDeviceId)}
        />
      ))}
      {d.outputs.map((o) => (
        <g
          key={o.circuit}
          data-testid="sld-output"
          transform={`translate(${o.x} ${o.y})`}
          className="sld-out"
        >
          <path d="M-5 -8 L0 0 L5 -8" />
          <text transform="translate(4 8) rotate(90)" className="sld-label">
            {o.circuit}
          </text>
          {o.lines.map((line, i) => (
            <text
              key={i}
              transform={`translate(${-10 - i * 12} 8) rotate(90)`}
              className="sld-meta"
            >
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}

export function CircuitTableView(props: {
  panelId: Id;
  selected: Id | null;
  onSelect: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const rows = useCircuitRows(props.panelId);
  if (!rows.length) return <p className="hint">{t('circuits.none')}</p>;
  const num = (v: number | null, digits = 0) =>
    v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
  return (
    <table className="circuit-table" data-testid="circuit-table">
      <thead>
        <tr>
          <th>{t('circuits.circuit')}</th>
          <th>{t('circuits.protection')}</th>
          <th>{t('circuits.rcd')}</th>
          <th>{t('circuits.phase')}</th>
          <th>{t('circuits.cable')}</th>
          <th>{t('circuits.length')}</th>
          <th>{t('circuits.rooms')}</th>
          <th>{t('circuits.devices')}</th>
          <th>{t('circuits.power')}</th>
          <th>{t('circuits.ib')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.circuit}
            data-testid="circuit-row"
            className={props.selected === r.panelDeviceId ? 'selected' : ''}
            onClick={() => props.onSelect(r.panelDeviceId)}
          >
            <td>{r.circuit}</td>
            <td>
              {r.protection ?? '—'}
              {r.poles ? ` · ${r.poles}P` : ''}
            </td>
            <td>{r.rcd ?? '—'}</td>
            <td>{r.phase ?? '—'}</td>
            <td>{r.cableTypes.join(', ') || '—'}</td>
            <td>{r.lengthMm === null ? '—' : `${metres(r.lengthMm)} m`}</td>
            <td>{r.rooms.join(', ') || '—'}</td>
            <td>{r.deviceIds.length || t('circuits.reserve')}</td>
            <td
              title={r.powerMissing ? t('circuits.powerMissing', { n: r.powerMissing }) : undefined}
            >
              {num(r.powerW)}
              {r.powerMissing > 0 && r.powerW !== null ? ' +?' : ''}
            </td>
            <td>{num(r.ibA, 1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
