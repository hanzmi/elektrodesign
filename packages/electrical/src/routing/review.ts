import type { Project } from '@ed/core';
import type { RoutedCable } from './route';

type Status = 'PASS' | 'WARNING' | 'FAIL' | 'UNKNOWN' | 'REVIEW_REQUIRED';
export interface RouteCheck {
  rule: string;
  status: Status;
  value: number | null;
  limit: number | null;
  unit: 'mm' | 'm' | null;
  source: string;
  reason: string;
  action: string;
  segment?: number;
}

/** Geometrické projekce a prostor pro tečné kruhové oblouky v lomené čáře. */
export function reviewRoute(p: Project, c: RoutedCable) {
  const checks: RouteCheck[] = [];
  const source = 'Geometrie projektu';
  const segments = c.points
    .slice(1)
    .map((b, i) => {
      const a = c.points[i]!;
      const x = b.x - a.x,
        y = b.y - a.y,
        z = b.zMm + p.floors[b.floorId]!.elevationMm - a.zMm - p.floors[a.floorId]!.elevationMm;
      return { i, x, y, z, len: Math.hypot(x, y, z) };
    })
    .filter((s) => s.len > 1e-6);
  const known = c.lengthMm !== null && segments.length > 0;
  const horizontalMm = known
    ? Math.round(segments.reduce((n, s) => n + Math.hypot(s.x, s.y), 0))
    : null;
  const verticalMm = known ? Math.round(segments.reduce((n, s) => n + Math.abs(s.z), 0)) : null;
  const severity: Status = !known
    ? 'UNKNOWN'
    : c.findings.some((f) => ['lintelConflict', 'protectedArea', 'overfull'].includes(f))
      ? 'FAIL'
      : c.findings.length
        ? 'WARNING'
        : 'REVIEW_REQUIRED';
  checks.push({
    rule: 'PLAN.PATH',
    source,
    status: severity,
    value: c.lengthMm,
    limit: null,
    unit: 'mm',
    reason: !known
      ? 'Chybí cesta nebo její geometrie.'
      : 'Model nemusí obsahovat všechny překážky.',
    action: !known ? 'Doplňte vedení kabelu.' : 'Ověřte průchody a překážky na stavbě.',
  });
  const radius = c.cableType ? p.autoRoute?.bendRadiiMm?.[c.cableType] : undefined;
  const bends = segments.map((s, i) => {
    const prev = segments[i - 1];
    if (!prev) return 0;
    const cos = (s.x * prev.x + s.y * prev.y + s.z * prev.z) / (s.len * prev.len);
    return Math.acos(Math.max(-1, Math.min(1, cos)));
  });
  const tangents = bends.map((a) => Math.tan(a / 2));
  let max = Infinity,
    segment = 0;
  for (const [i, s] of segments.entries()) {
    const need = tangents[i]! + (tangents[i + 1] ?? 0);
    if (need > 1e-7 && s.len / need < max) {
      max = s.len / need;
      segment = s.i;
    }
  }
  if (Number.isFinite(max)) {
    checks.push({
      rule: 'PLAN.BEND',
      source: 'Minimální poloměr zadaný pro typ kabelu',
      segment,
      status: !known || !radius ? 'UNKNOWN' : max + 1e-6 < radius ? 'FAIL' : 'PASS',
      value: max,
      limit: radius ?? null,
      unit: 'mm',
      reason: 'Největší poloměr, který se vejde mezi sousední ohyby.',
      action: !radius
        ? 'Doplňte poloměr podle výrobce.'
        : max < radius
          ? 'Prodlužte přímý úsek nebo změňte trasu.'
          : 'Ověřte volný prostor kolem oblouku.',
    });
  }
  if (c.kind === 'data') {
    const length = c.lengthMm === null ? null : c.lengthMm / 1000;
    const permanent = p.autoRoute?.linkLimitM ?? 90;
    const patch = p.autoRoute?.patchLengthM;
    const channel = p.autoRoute?.channelLimitM ?? 100;
    for (const [rule, value, limit] of [
      ['PLAN.LINK', length, permanent],
      ['PLAN.CHANNEL', length === null || patch === undefined ? null : length + patch, channel],
    ] as const) {
      checks.push({
        rule,
        value,
        limit,
        unit: 'm',
        source: 'Projektový cíl pro měděný Ethernet',
        status:
          value === null
            ? 'UNKNOWN'
            : value > limit
              ? 'FAIL'
              : !known || !c.cableType || c.findings.includes('reservesMissing')
                ? 'UNKNOWN'
                : 'PASS',
        reason:
          rule === 'PLAN.LINK'
            ? 'Délka pevného spoje.'
            : 'Délka kanálu včetně propojovacích kabelů.',
        action:
          value === null
            ? 'Doplňte délky vedení a propojek.'
            : value > limit
              ? 'Zkraťte vedení nebo přesuňte síťový rozvaděč.'
              : 'Ověřte kategorii a omezení výrobce.',
      });
    }
  }
  return { horizontalMm, verticalMm, checks };
}
