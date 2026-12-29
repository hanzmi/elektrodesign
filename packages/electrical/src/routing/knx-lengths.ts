import type { Id, Project } from '@ed/core';
import { ruleParam } from '@ed/rules';
import { type RoutedCable, type RoutingOptions, routeAll } from './route';

/**
 * Délky kabelu linie KNX TP1 (M4b, SPEC Modul 3, pravidlo `KNX.TP1_LENGTHS`): celková délka
 * segmentu, nejdelší cesta od zdroje (rozvaděč linie) k zařízení a nejdelší cesta mezi dvěma
 * zařízeními. Větve měříme po kabelu přes společného předka.
 */
export type BusLengthIssue =
  'segmentTooLong' | 'supplyTooFar' | 'devicesTooFar' | 'lengthUnknown' | 'loop';

export interface BusLengthLimits {
  segmentMaxM: number | null;
  supplyToDeviceMaxM: number | null;
  deviceToDeviceMaxM: number | null;
}

export interface BusLineLengths {
  lineId: Id;
  /** Součet známých délek kabelů linie, mm. */
  totalMm: number;
  /** Nejdelší známá cesta od rozvaděče linie k zařízení; null = linie nemá rozvaděč. */
  supplyMaxMm: number | null;
  /** Nejdelší cesta mezi dvěma zařízeními; null = méně než dvě zařízení se známou polohou. */
  deviceMaxMm: number | null;
  /** Kabely linie bez trasy (délka neznámá). */
  unrouted: number;
  limits: BusLengthLimits;
  issues: BusLengthIssue[];
}

const num = (v: unknown) => (typeof v === 'number' ? v : null);

export function busLengthLimits(
  p: Project,
  opts: Pick<RoutingOptions, 'profile'>,
): BusLengthLimits {
  const get = (key: keyof BusLengthLimits) =>
    num(ruleParam(opts.profile, p.rulesOverrides, 'KNX.TP1_LENGTHS', key));
  return {
    segmentMaxM: get('segmentMaxM'),
    supplyToDeviceMaxM: get('supplyToDeviceMaxM'),
    deviceToDeviceMaxM: get('deviceToDeviceMaxM'),
  };
}

export function busLineLengths(
  p: Project,
  opts: RoutingOptions,
  cables: readonly RoutedCable[] = routeAll(p, opts),
): BusLineLengths[] {
  const limits = busLengthLimits(p, opts);
  return Object.values(p.busLines)
    .sort((a, b) => a.area - b.area || a.line - b.line)
    .map((line) => {
      const own = cables.filter((c) => c.kind === 'bus' && c.lineId === line.id);
      const byDevice = new Map(own.map((c) => [c.deviceId, c]));
      const hasPanel = own.some((c) => c.toPanel);
      // vzdálenost od rozvaděče po řetězu; neznámá, je-li některý kabel cestou bez trasy
      const dist = new Map<Id, number | null>();
      const distOf = (id: Id, guard = 0): number | null => {
        if (dist.has(id)) return dist.get(id)!;
        const c = byDevice.get(id);
        let v: number | null = null;
        if (c && c.lengthMm !== null && guard < own.length) {
          const prev = c.toPanel ? 0 : distOf(c.toDeviceId, guard + 1);
          v = prev === null ? null : prev + c.lengthMm;
        }
        dist.set(id, v);
        return v;
      };
      const known: number[] = [];
      const paths = new Map<Id, Map<Id, number>>();
      let loop = false;
      for (const c of own) {
        const path = new Map<Id, number>();
        let length = 0;
        let edge = byDevice.get(c.deviceId);
        while (edge) {
          if (path.has(edge.deviceId)) {
            loop = true;
            break;
          }
          path.set(edge.deviceId, length);
          length += edge.lengthMm ?? 0;
          if (edge.toPanel) {
            path.set(edge.toDeviceId, length);
            break;
          }
          edge = byDevice.get(edge.toDeviceId);
        }
        if (distOf(c.deviceId) !== null) paths.set(c.deviceId, path);
      }
      for (const c of own) {
        const d = distOf(c.deviceId);
        if (d !== null) known.push(d);
      }
      // aktory linie v rozvaděči leží u zdroje
      const inPanel = Object.values(p.busMembers).some(
        (m) => m.lineId === line.id && m.member.kind === 'panelDevice',
      );
      if (inPanel && hasPanel) known.push(0);
      const unrouted = own.filter((c) => c.lengthMm === null).length;
      const totalMm = own.reduce((s, c) => s + (c.lengthMm ?? 0), 0);
      const supplyMaxMm = hasPanel && known.length ? Math.max(...known) : null;
      let deviceMaxMm = inPanel ? supplyMaxMm : null;
      for (const [a, pa] of paths)
        for (const [b, pb] of paths) {
          if (a >= b) continue;
          for (const [node, mm] of pa) {
            const other = pb.get(node);
            if (other === undefined) continue;
            deviceMaxMm = Math.max(deviceMaxMm ?? 0, mm + other);
            break;
          }
        }
      const over = (mm: number | null, maxM: number | null) =>
        mm !== null && maxM !== null && mm > maxM * 1000;
      const issues: BusLengthIssue[] = [];
      if (over(totalMm, limits.segmentMaxM)) issues.push('segmentTooLong');
      if (over(supplyMaxMm, limits.supplyToDeviceMaxM)) issues.push('supplyTooFar');
      if (over(deviceMaxMm, limits.deviceToDeviceMaxM)) issues.push('devicesTooFar');
      if (loop) issues.push('loop');
      if (unrouted > 0) issues.push('lengthUnknown');
      return { lineId: line.id, totalMm, supplyMaxMm, deviceMaxMm, unrouted, limits, issues };
    });
}
