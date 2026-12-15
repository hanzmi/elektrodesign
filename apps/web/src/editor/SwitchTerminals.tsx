import { type Id, type Point, type Project } from '@ed/core';
import {
  type SwitchTerminal,
  switchArmEnds,
  switchTerminals,
  switchWiring,
  symbolOf,
  travellerNeighbours,
} from '@ed/electrical';
import { Circle, Group } from 'react-konva';
import { type DeviceView, SYMBOL_MM, symbolCenter } from './DeviceLayer';

/** Svorky spínače v souřadnicích podlaží, v pořadí ramen značky. */
export function terminalPoints(v: DeviceView): Point[] {
  const rad = (v.pose.rotationDeg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  return switchArmEnds(symbolOf(v.item), SYMBOL_MM, v.pose.wallId === null).map(([x, y]) => ({
    x: v.pose.x + x * cos - y * sin,
    y: v.pose.y + x * sin + y * cos,
  }));
}

/**
 * Místo ikony stavu: vpravo nahoře u značky; řazení 6 a 7 tam má svorku, proto vedle kroužku.
 */
export function statusPoint(v: DeviceView): Point {
  const ends = terminalPoints(v);
  const wiring = switchWiring(v.item);
  if (ends.length && (wiring === 'staircase' || wiring === 'cross')) {
    const rad = (v.pose.rotationDeg * Math.PI) / 180;
    const side = { x: -Math.sin(rad), y: Math.cos(rad) };
    const k = SYMBOL_MM * 0.6 * (side.x - side.y >= 0 ? 1 : -1);
    const mean = (f: (q: Point) => number) => ends.reduce((s, q) => s + f(q), 0) / ends.length;
    return { x: mean((q) => q.x) + side.x * k, y: mean((q) => q.y) + side.y * k };
  }
  const c = symbolCenter(v);
  return { x: c.x + SYMBOL_MM * 0.42, y: c.y - SYMBOL_MM * 0.42 };
}

/** Výstup spínače řazení 5, na kterém světlo je; jinak null. */
export function outputPoint(p: Project, sw: DeviceView, lightId: Id): Point | null {
  const t = switchTerminals(p, sw.item, sw.device.id).find(
    (x) => x.kind === 'output' && x.devices.includes(lightId),
  );
  return (t && terminalPoints(sw)[t.arms[0]!]) ?? null;
}

/** Dva vodiče mezi svorkami spínačů řazení 6 a 7, spárované tak, aby se nekřížily. */
export function travellerWires(p: Project, a: DeviceView, b: DeviceView): [Point, Point][] {
  const pair = (v: DeviceView, other: Id) => {
    const i = Math.max(0, travellerNeighbours(p, v.device.id).indexOf(other));
    return terminalPoints(v).slice(i * 2, i * 2 + 2);
  };
  const [a1, a2] = pair(a, b.device.id);
  const [b1, b2] = pair(b, a.device.id);
  if (!a1 || !a2 || !b1 || !b2) return [];
  const d = (q: Point, r: Point) => Math.hypot(q.x - r.x, q.y - r.y);
  return d(a1, b1) + d(a2, b2) <= d(a1, b2) + d(a2, b1)
    ? [
        [a1, b1],
        [a2, b2],
      ]
    : [
        [a1, b2],
        [a2, b1],
      ];
}

/**
 * Svorky spínačů řazení 5, 6 a 7 na koncích ramen značky: plná = připojená, prázdná = volná.
 * U vybraného spínače se kliknutím na svorku vybírá, co se na ni připojí.
 */
export function SwitchTerminals(props: {
  project: Project;
  views: DeviceView[];
  px: (n: number) => number;
  activeId: Id | null;
  picking: boolean;
  onPick: (deviceId: Id, terminal: SwitchTerminal) => void;
}) {
  const { px } = props;
  return (
    <Group>
      {props.views.flatMap((v) => {
        const terminals = switchTerminals(props.project, v.item, v.device.id);
        if (!terminals.length) return [];
        const points = terminalPoints(v);
        const active = props.activeId === v.device.id;
        const r = active ? Math.max(px(4), SYMBOL_MM * 0.075) : Math.max(px(2.5), SYMBOL_MM * 0.06);
        return terminals.flatMap((term) =>
          term.arms.map((arm) => {
            const at = points[arm];
            if (!at) return null;
            return (
              <Circle
                key={`${v.device.id}-${arm}`}
                x={at.x}
                y={at.y}
                radius={r}
                fill={term.devices.length ? '#12b76a' : '#fff'}
                stroke={active ? '#175cd3' : '#475467'}
                strokeWidth={r * 0.35}
                hitStrokeWidth={px(8)}
                listening={active || props.picking}
                onClick={(e) => {
                  if (e.evt.button !== 0) return;
                  e.cancelBubble = true;
                  props.onPick(v.device.id, term);
                }}
                onTap={(e) => {
                  e.cancelBubble = true;
                  props.onPick(v.device.id, term);
                }}
              />
            );
          }),
        );
      })}
    </Group>
  );
}
