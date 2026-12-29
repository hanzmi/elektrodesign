import type { Id, PanelDevice, Project } from '@ed/core';
import { directSupply } from './supply';

/** Co s přístrojem rozvaděče souvisí; id přístrojů jsou seřazená podle označení. */
export interface PanelDeviceLinks {
  /** Přístroje, za kterými je: chránič, jistič nebo zdroj. */
  above: Id[];
  /** Přístroje za ním. */
  below: Id[];
  /** Vývody (jističe), jejichž obvody přístroj jistí nebo chrání, včetně něj samotného. */
  circuits: Id[];
  /** Rozvaděče napájené z těchto vývodů. */
  panels: Id[];
}

const isOutlet = (d: PanelDevice) => d.kind === 'breaker' || d.kind === 'rcbo';

/** Přímí předchůdci přístroje v napájení. */
function feeders(p: Project, pd: PanelDevice): Id[] {
  const own = pd.channelSupplies ?? [];
  return [...new Set([pd.rcdId, directSupply(p, pd)?.id ?? null, ...own])].filter(
    (id): id is Id => !!id && id !== pd.id && p.panelDevices[id] !== undefined,
  );
}

export function panelDeviceLinks(p: Project, id: Id): PanelDeviceLinks {
  const pd = p.panelDevices[id];
  if (!pd) return { above: [], below: [], circuits: [], panels: [] };
  const byLabel = (a: Id, b: Id) =>
    p.panelDevices[a]!.label.localeCompare(p.panelDevices[b]!.label, 'cs', { numeric: true });
  const siblings = Object.values(p.panelDevices).filter((d) => d.panelId === pd.panelId);
  const up = new Map(siblings.map((d) => [d.id, feeders(p, d)]));
  const reach = (next: (id: Id) => Id[]) => {
    const seen = new Set<Id>();
    const queue = [id];
    for (let at = queue.pop(); at; at = queue.pop())
      for (const n of next(at))
        if (n !== id && !seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
    return [...seen].sort(byLabel);
  };
  const above = reach((x) => up.get(x) ?? []);
  const below = reach((x) => siblings.filter((d) => up.get(d.id)?.includes(x)).map((d) => d.id));
  const circuits = [id, ...below].filter((x) => isOutlet(p.panelDevices[x]!)).sort(byLabel);
  return {
    above,
    below,
    circuits,
    panels: Object.values(p.panels)
      .filter((o) => o.feedDeviceId && circuits.includes(o.feedDeviceId))
      .map((o) => o.id),
  };
}
