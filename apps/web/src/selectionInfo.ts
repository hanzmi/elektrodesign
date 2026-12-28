import type { Id, Project } from '@ed/core';
import type { Finding } from '@ed/rules';
import type { Selection } from './store';

/** Co je u výběru nastavené ručně jinak než výchozí stav (klíče `selection.custom.*`). */
export type Custom =
  | 'installMode'
  | 'cableEntry'
  | 'cableType'
  | 'cableRoutes'
  | 'cableFree'
  | 'cableLocked'
  | 'floorBuildUp'
  | 'ceilingBuildUp'
  | 'openingFloor'
  | 'doorSize';

/** Ruční odchylky zůstanou vypsané v záhlaví i při sbalených podrobnostech. */
export function customOf(p: Project, s: Subject): Custom[] {
  const out = new Set<Custom>();
  if (s?.kind === 'device' || s?.kind === 'cable') {
    const d = p.devices[s.id];
    if (s.kind === 'device' && d?.installMode) out.add('installMode');
    if (s.kind === 'device' && d?.cableEntry) out.add('cableEntry');
    for (const c of Object.values(p.cables)) {
      if (c.deviceId !== s.id || (s.kind === 'cable' && c.kind !== s.cable)) continue;
      if (c.cableType) out.add('cableType');
      if (c.viaRoutes.length || c.entry) out.add('cableRoutes');
      if (c.free) out.add('cableFree');
      if (c.locked) out.add('cableLocked');
    }
  }
  if (s?.kind === 'room') {
    const r = p.rooms[s.id];
    if (r?.floorBuildUpMm != null) out.add('floorBuildUp');
    if (r?.ceilingBuildUpMm != null) out.add('ceilingBuildUp');
  }
  if (s?.kind === 'opening') {
    const o = p.openings[s.id];
    if (o?.floorRoomId) out.add('openingFloor');
    if (o?.doorSize) out.add('doorSize');
  }
  return [...out];
}

export type Subject = Selection | { kind: 'panelDevice'; id: Id };

/** Chyby a upozornění vybraného objektu; u rámečku všech jeho prvků. Rady se nevypisují. */
export function findingsOf(p: Project, findings: readonly Finding[], s: Subject): Finding[] {
  if (!s) return [];
  const ids = new Set<Id>(s.kind === 'assembly' ? (p.assemblies[s.id]?.members ?? []) : [s.id]);
  const kind = s.kind === 'assembly' || s.kind === 'cable' ? 'device' : s.kind;
  return findings.filter(
    (f) =>
      f.severity !== 'info' &&
      f.entity.kind === kind &&
      'id' in f.entity &&
      ids.has(f.entity.id as Id) &&
      (s.kind !== 'cable' || f.ruleId === 'CABLE'),
  );
}
