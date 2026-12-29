import {
  type AutoRouteSettings,
  DEFAULT_AUTO_ROUTE,
  type Cable,
  type CableKind,
  type CommandContext,
  type FrozenPath,
  type Id,
  type Point,
  type Project,
  CommandError,
  defineCommand,
} from '@ed/core';
import type { Draft } from 'immer';

/**
 * Rozhodnutí uživatele o kabelech (M4 Q19): typ, průchozí body, volné vedení, zámek. Kabel bez
 * rozhodnutí entitu nemá – jeho cesta se počítá živě; entita bez rozhodnutí se smaže.
 */

type D = Draft<Project>;

export function cableOf(p: Project, deviceId: Id, kind: CableKind, port = 0): Cable | undefined {
  return Object.values(p.cables).find(
    (c) => c.deviceId === deviceId && c.kind === kind && c.port === port,
  );
}

function ensure(d: D, ctx: CommandContext, deviceId: Id, kind: CableKind, port = 0): Draft<Cable> {
  if (!d.devices[deviceId]) throw new CommandError(`Prvek ${deviceId} neexistuje.`);
  const found = Object.values(d.cables).find(
    (c) => c.deviceId === deviceId && c.kind === kind && c.port === port,
  );
  if (found) {
    if (found.locked && ctx.actor !== 'user')
      throw new CommandError('Zamčený kabel automatika nemění.');
    if (ctx.actor === 'user') found.origin = 'manual';
    return found;
  }
  const id = ctx.ids.next();
  d.cables[id] = {
    id,
    origin: ctx.actor === 'automation' ? 'auto' : 'manual',
    locked: false,
    deviceId,
    kind,
    port,
    cableType: null,
    viaRoutes: [],
    free: false,
    bends: [],
    frozen: null,
  };
  return d.cables[id]!;
}

/** Entita bez rozhodnutí (vše výchozí) zmizí – model drží jen to, co uživatel určil. */
function tidy(d: D, c: Draft<Cable>): void {
  if (
    !c.locked &&
    c.cableType === null &&
    c.viaRoutes.length === 0 &&
    !c.free &&
    !c.entry &&
    !c.frozen
  )
    delete d.cables[c.id];
}

const lockedGuard = (c: Draft<Cable>) => {
  if (c.locked) throw new CommandError('Kabel je zamčený – nejdřív ho odemkni.');
};

export interface CableRef {
  deviceId: Id;
  kind: CableKind;
  /** Port prvku (slaboproud: zásuvka 2× RJ45); výchozí 0. */
  port?: number;
}

export const setCableType = defineCommand<CableRef & { cableType: string | null }>(
  'cable.setType',
  (d, p, ctx) => {
    const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
    c.cableType = p.cableType?.trim() || null;
    tidy(d, c);
  },
);

/**
 * Trasy, kterými má kabel vést, v pořadí od prvku (ruční úprava vedení, M4 C7). Stejná trasa
 * dvakrát za sebou se sloučí; prázdný seznam vrátí automatické vedení.
 */
export const setCableRoutes = defineCommand<CableRef & { viaRoutes: Id[] }>(
  'cable.setRoutes',
  (d, p, ctx) => {
    for (const r of p.viaRoutes) if (!d.routes[r]) throw new CommandError(`Trasa ${r} neexistuje.`);
    const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
    lockedGuard(c);
    c.viaRoutes = p.viaRoutes.filter((r, i) => r !== p.viaRoutes[i - 1]);
    if (c.viaRoutes.length) c.free = false;
    tidy(d, c);
  },
);

/** Vedení jednoho kabelu stropem nebo podlahou; null = podle prvků na koncích. */
export const setCableEntry = defineCommand<
  CableRef & { entry: NonNullable<Cable['entry']> | null }
>('cable.setEntry', (d, p, ctx) => {
  const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
  lockedGuard(c);
  if (p.entry) c.entry = p.entry;
  else delete c.entry;
  tidy(d, c);
});

export const setCableFree = defineCommand<CableRef & { free: boolean }>(
  'cable.setFree',
  (d, p, ctx) => {
    const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
    lockedGuard(c);
    c.free = p.free;
    if (p.free) c.viaRoutes = [];
    else c.bends = [];
    tidy(d, c);
  },
);

/**
 * Tvar volného vodiče (M4b): body zalomení od prvku k cíli v půdorysu podlaží prvku. Vodič se tím
 * stane volným (mimo trasy); zpět na trasy ho vrátí `setCableFree(false)`. Jen uživatel.
 */
export const setCableBends = defineCommand<CableRef & { bends: Point[] }>(
  'cable.setBends',
  (d, p, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Tvar vodiče mění jen uživatel.');
    if (p.bends.some((b) => !Number.isFinite(b.x) || !Number.isFinite(b.y)))
      throw new CommandError('Neplatný bod zalomení.');
    const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
    lockedGuard(c);
    c.free = true;
    c.viaRoutes = [];
    c.bends = p.bends.map((b) => ({ x: b.x, y: b.y }));
  },
);

/**
 * Zamknutí uloží aktuální cestu (spočítanou v UI stejnou funkcí jako zobrazení), odemknutí ji
 * zahodí a kabel se zase počítá živě. Jen uživatel.
 */
export const setCableLocked = defineCommand<
  CableRef & { locked: boolean; frozen?: FrozenPath | null }
>('cable.setLocked', (d, p, ctx) => {
  if (ctx.actor !== 'user') throw new CommandError('Zámek kabelu mění jen uživatel.');
  const c = ensure(d, ctx, p.deviceId, p.kind, p.port ?? 0);
  if (p.locked) {
    if (!p.frozen) throw new CommandError('Zamčený kabel potřebuje uloženou cestu.');
    c.locked = true;
    c.frozen = structuredClone(p.frozen);
  } else {
    c.locked = false;
    c.frozen = null;
  }
  tidy(d, c);
});

export const setCableReserves = defineCommand<{
  ceilingMm?: number | null;
  ethernetMm?: number | null;
  purchasePct?: number | null;
  boxMm?: number | null;
  panelMm?: number | null;
  pct?: number | null;
}>('project.setCableReserves', (d, p, ctx) => {
  if (ctx.actor !== 'user') throw new CommandError('Rezervy zadává uživatel.');
  for (const key of ['ceilingMm', 'ethernetMm', 'purchasePct'] as const) {
    const v = p[key];
    if (v === undefined) continue;
    if (v === null) delete d.cableReserves[key];
    else if (!Number.isFinite(v) || v < 0 || (key === 'purchasePct' && v > 100))
      throw new CommandError('Rezervy musí být nezáporné, nákupní přirážka nejvýše 100 %.');
    else d.cableReserves[key] = v;
  }
  for (const v of [p.boxMm, p.panelMm])
    if (v !== undefined && v !== null && !(v >= 0))
      throw new CommandError('Rezerva je nezáporná délka v mm.');
  if (p.pct != null && !(p.pct >= 0 && p.pct <= 100))
    throw new CommandError('Montážní rezerva je 0 až 100 %.');
  if (p.pct === null) delete d.cableReserves.pct;
  else if (p.pct !== undefined) d.cableReserves.pct = p.pct;
  if (p.boxMm !== undefined) d.cableReserves.boxMm = p.boxMm;
  if (p.panelMm !== undefined) d.cableReserves.panelMm = p.panelMm;
});

/** Přepis váhy vedení (heuristika, M4 Q23); null vrátí výchozí hodnotu. */
export const setRoutingWeight = defineCommand<{ key: string; value: number | null }>(
  'project.setRoutingWeight',
  (d, p, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Váhy vedení mění uživatel.');
    if (p.value === null) delete d.routingWeights[p.key];
    else {
      if (!Number.isFinite(p.value) || p.value < 0)
        throw new CommandError('Váha je nezáporné číslo.');
      d.routingWeights[p.key] = p.value;
    }
  },
);

/** Nastavení automatického návrhu tras. */
export const setAutoRoute = defineCommand<Partial<AutoRouteSettings>>(
  'project.setAutoRoute',
  (d, p, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Nastavení návrhu tras mění uživatel.');
    if (p.wallOffsetMm !== undefined && !(p.wallOffsetMm > 0 && Number.isFinite(p.wallOffsetMm)))
      throw new CommandError('Vzdálenost od stěny je kladná délka v mm.');
    for (const v of [p.linkLimitM, p.channelLimitM])
      if (v !== undefined && (!Number.isFinite(v) || v <= 0))
        throw new CommandError('Mez délky musí být kladná.');
    if (p.patchLengthM !== undefined && (!Number.isFinite(p.patchLengthM) || p.patchLengthM < 0))
      throw new CommandError('Délka propojek nesmí být záporná.');
    for (const [key, v] of Object.entries(p.bendRadiiMm ?? {}))
      if (!key.trim() || !Number.isFinite(v) || v <= 0)
        throw new CommandError('Zadejte typ kabelu a kladný poloměr.');
    d.autoRoute = { ...DEFAULT_AUTO_ROUTE, ...d.autoRoute, ...p };
  },
);
