import type { Id, Project } from '@ed/core';
import { useState, useRef } from 'react';
import {
  updateRackDevice,
  rackRefusal,
  isActive,
  portConnector,
  switchPortAt,
} from '@ed/lowvoltage';
import { useTranslation } from 'react-i18next';
import { selectRack, useNavStore } from '../navigate';
import { focusDetail } from '../objectActions';
import { useProjectStore } from '../store';

/** Výška 1 U v čelním pohledu, px. */
const U_PX = 22;
const FRONT_W = 300;

/** Zapojené porty přístroje, od 0. */
export const linkedPorts = (p: Project, id: Id) =>
  new Set([
    ...Object.values(p.rackLinks).flatMap((l) =>
      [l.a, l.b].flatMap((e) => (e.rackDeviceId === id ? [e.port] : [])),
    ),
    ...Object.values(p.portLinks).flatMap((l) =>
      l.rackDeviceId === id
        ? [l.rackPort]
        : l.switchDeviceId === id && l.switchPort !== null
          ? [l.switchPort]
          : [],
    ),
  ]);

/** Čelní pohled racku 19″. Klik vybere přístroj nebo rovnou jeho port. */
export function RackFront({ rackId }: { rackId: Id }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { device: selected, port } = useNavStore((s) => s.rack);
  const rack = p.racks[rackId]!;
  const drag = useRef<{ id: Id; start: number; moved: boolean } | null>(null);
  const [drop, setDrop] = useState<{ u: number; h: number; invalid: boolean } | null>(null);
  const dispatch = useProjectStore((s) => s.dispatch);
  const devs = Object.values(p.rackDevices)
    .filter((x) => x.rackId === rack.id)
    .sort((a, b) => a.positionU - b.positionU);
  return (
    <svg
      className="rack-front"
      data-testid="rack-front"
      width={FRONT_W + 40}
      height={rack.heightU * U_PX + 8}
      role="group"
      aria-label={t('rack.front')}
    >
      <rect
        x={28}
        y={2}
        width={FRONT_W + 8}
        height={rack.heightU * U_PX + 4}
        className="rack-frame"
      />
      {Array.from({ length: rack.heightU }, (_, i) => (
        <g key={i}>
          <text x={22} y={4 + i * U_PX + U_PX * 0.68} className="rack-u" textAnchor="end">
            {i + 1}
          </text>
          <line
            x1={32}
            x2={FRONT_W + 32}
            y1={4 + (i + 1) * U_PX}
            y2={4 + (i + 1) * U_PX}
            className="rack-grid"
          />
        </g>
      ))}
      {devs.map((d) => {
        const y = 4 + (d.positionU - 1) * U_PX;
        const h = d.heightU * U_PX;
        const used = linkedPorts(p, d.id);
        const per = Math.max(
          1,
          Math.ceil(d.ports / Math.max(1, d.heightU * (d.ports > 24 ? 2 : 1))),
        );
        const cell = Math.min(10, (FRONT_W - 70) / Math.max(1, per));
        return (
          <g
            key={d.id}
            data-testid="rack-device"
            data-kind={d.kind}
            data-entity={d.id}
            className={`rack-dev rack-dev-${d.kind}${selected === d.id ? ' selected' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={selected === d.id}
            aria-label={`${d.label}, ${t(`rack.kind.${d.kind}`)}`}
            onPointerDown={(e) => {
              drag.current = null;
              if (e.button !== 0 || d.locked || (e.target as Element).hasAttribute('data-port'))
                return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: d.id, start: e.clientY, moved: false };
            }}
            onPointerMove={(e) => {
              const a = drag.current;
              if (!a || a.id !== d.id || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const delta = e.clientY - a.start;
              if (!a.moved && Math.abs(delta) < 5) return;
              a.moved = true;
              const u = d.positionU + Math.round(delta / U_PX);
              setDrop({ u, h: d.heightU, invalid: !!rackRefusal(p, rackId, u, d.heightU, d.id) });
            }}
            onPointerUp={(e) => {
              const a = drag.current;
              if (!a || a.id !== d.id) return;
              if (a.moved) {
                const u = d.positionU + Math.round((e.clientY - a.start) / U_PX);
                if (u !== d.positionU && !rackRefusal(p, rackId, u, d.heightU, d.id))
                  dispatch(updateRackDevice({ id: d.id, positionU: u }));
                selectRack(d.id);
              }
              drag.current = null;
              setDrop(null);
            }}
            onLostPointerCapture={() => {
              drag.current = null;
              setDrop(null);
            }}
            onClick={() => selectRack(d.id)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              // vybraný přístroj Enter otevře
              if (selected === d.id && e.key === 'Enter') focusDetail();
              else selectRack(d.id);
            }}
          >
            <rect x={34} y={y + 1} width={FRONT_W - 4} height={h - 2} rx={2} />
            <text x={40} y={y + U_PX * 0.68} className="rack-dev-label">
              {d.label}
            </text>
            {Array.from({ length: d.ports }, (_, i) => {
              const info = isActive(d) ? switchPortAt(d, i) : null;
              const on = selected === d.id && port === i;
              return (
                <rect
                  key={i}
                  x={100 + (i % per) * cell}
                  y={y + 4 + Math.floor(i / per) * (U_PX / 2)}
                  width={cell - 2}
                  height={U_PX / 2 - 4}
                  data-port={i + 1}
                  className={[
                    'rack-port',
                    used.has(i) && 'used',
                    info && (info.sfp ? 'sfp' : info.poe && 'poe'),
                    on && 'on',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectRack(d.id, i);
                  }}
                >
                  <title>
                    {[
                      t('network.port', { n: i + 1 }),
                      info && portConnector(info),
                      t(used.has(i) ? 'rack.portUsed' : 'rack.portFree'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </title>
                </rect>
              );
            })}
          </g>
        );
      })}
      {drop && (
        <rect
          pointerEvents="none"
          x={34}
          width={FRONT_W - 4}
          y={4 + (drop.u - 1) * U_PX}
          height={drop.h * U_PX}
          fill={drop.invalid ? 'var(--ui-danger)' : 'var(--ui-accent)'}
          opacity=".65"
        />
      )}
    </svg>
  );
}
