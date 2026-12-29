import type { CatalogItem, WifiBand } from '@ed/catalog';
import type { Id, OpeningKind, Project, WallType } from '@ed/core';
import {
  type Vec2,
  applyPlacement,
  distance,
  openingEdges,
  pointInPolygon,
  resolveDevice,
  resolveFloorRooms,
  segmentIntersection,
} from '@ed/geometry';

/**
 * Odhad pokrytí Wi-Fi: šíření volným prostorem a útlum stěn, otvorů a stropů na přímé dráze.
 * Bez odrazů, ohybu, rušení, nábytku a směrovosti antény. Slouží k porovnání poloh AP, ne místo měření.
 */

/**
 * Vlastnosti materiálů podle ITU-R P.2040-4 (09/2025), tabulka 3, řádky pro 1–40 a 1–100 GHz:
 * εr = a, vodivost σ = c · f^d (S/m, f v GHz). Platí pro plný materiál, ne pro dutinové cihly,
 * výztuž ani pokovené sklo.
 */
export const RADIO_MATERIALS = {
  brick: { a: 3.91, c: 0.0238, d: 0.16 },
  concrete: { a: 5.24, c: 0.0462, d: 0.7822 },
  plasterboard: { a: 2.73, c: 0.0085, d: 0.9395 },
  wood: { a: 1.99, c: 0.0047, d: 1.0718 },
  glass: { a: 6.31, c: 0.0036, d: 1.3394 },
} as const;
export type RadioMaterial = keyof typeof RADIO_MATERIALS;
export const RADIO_MATERIAL_NAMES = Object.keys(RADIO_MATERIALS) as RadioMaterial[];

/**
 * Střed pásma v GHz a nejvyšší povolený vyzářený výkon (e.i.r.p.) uvnitř budov v dBm podle
 * VO-R/12/11.2021-11 ČTÚ: 100 mW v 2400–2483,5 MHz, 200 mW v 5150–5350 MHz a 23 dBm
 * v 5945–6425 MHz. Vyšší výkon v 5470–5725 MHz se nepředpokládá.
 */
export const WIFI_BANDS: Record<WifiBand, { ghz: number; maxEirpDbm: number }> = {
  '2.4': { ghz: 2.442, maxEirpDbm: 20 },
  '5': { ghz: 5.25, maxEirpDbm: 23 },
  '6': { ghz: 6.185, maxEirpDbm: 23 },
};

/** Mez pokrytí, dBm: hodnota, na kterou Cisco navrhuje okraj buňky pro hlas. Uživatel ji mění. */
export const WIFI_LIMIT_DBM = -67;

const db = (ratio: number) => 10 * Math.log10(ratio);

/**
 * Útlum desky v dB. Pohlcení: P.2040-4 rovnice (27a) na šikmé dráze uvnitř materiálu (Snell).
 * Odraz na obou lících: sečtené výkony bez interference, protože tloušťku na zlomek vlnové
 * délky (několik mm) projekt nezná.
 */
export function slabLossDb(
  material: RadioMaterial,
  thicknessMm: number,
  ghz: number,
  sinAngle = 0,
): number {
  const { a, c, d } = RADIO_MATERIALS[material];
  const rate = (1636 * c * ghz ** d) / Math.sqrt(a);
  const path = thicknessMm / 1000 / Math.sqrt(1 - sinAngle ** 2 / a);
  const pass = 10 ** (-(rate * path) / 10);
  const r = ((Math.sqrt(a) - 1) / (Math.sqrt(a) + 1)) ** 2;
  return -db(((1 - r) ** 2 * pass) / (1 - (r * pass) ** 2));
}

/** Ztráta volným prostorem, dB. Blíž než 0,5 m se nepočítá, vztah tam neplatí. */
export const freeSpaceLossDb = (metres: number, ghz: number) =>
  32.45 + 20 * Math.log10(ghz) + 20 * Math.log10(Math.max(0.5, metres));

export interface WifiOptions {
  band: WifiBand;
  limitDbm: number;
  /** Výška přijímače nad podlahou, mm. */
  receiverMm: number;
  /** Vyzářený výkon pro AP, u kterých ho katalog nezná, dBm; null = nepočítat je. */
  fallbackEirpDbm: number | null;
  /** Materiál podle typu stěny; tloušťka null = celá stěna. */
  walls: Record<WallType, { material: RadioMaterial; thicknessMm: number | null }>;
  door: { material: RadioMaterial; thicknessMm: number };
  window: { material: RadioMaterial; thicknessMm: number };
  slab: RadioMaterial;
}
/** Výchozí předpoklady aplikace. Materiály projekt nezná, uživatel je má zkontrolovat. */
export const WIFI_DEFAULTS: WifiOptions = {
  band: '5',
  limitDbm: WIFI_LIMIT_DBM,
  receiverMm: 1000,
  fallbackEirpDbm: null,
  walls: {
    exterior: { material: 'brick', thicknessMm: null },
    loadBearing: { material: 'brick', thicknessMm: null },
    partition: { material: 'brick', thicknessMm: null },
    drywall: { material: 'plasterboard', thicknessMm: null },
  },
  door: { material: 'wood', thicknessMm: 40 },
  window: { material: 'glass', thicknessMm: 8 },
  slab: 'concrete',
};

const GLAZED: readonly OpeningKind[] = ['window', 'frenchDoor', 'liftSlide', 'tiltSlide'];

type Loss = (sinAngle: number) => number;
const lossOf = (x: { material: RadioMaterial; thicknessMm: number }, ghz: number): Loss => {
  // přímý dopad je nejčastější a šikmý se od něj liší málo; tabulka po 5 % sinu stačí
  const table = Array.from({ length: 21 }, (_, i) =>
    slabLossDb(x.material, x.thicknessMm, ghz, i / 20),
  );
  return (sin) => table[Math.round(Math.min(1, sin) * 20)]!;
};

/** Stěny a stropy celého domu v souřadnicích projektu. */
function obstacles(p: Project, o: WifiOptions) {
  const { ghz } = WIFI_BANDS[o.band];
  const cache = new Map<string, Loss>();
  const loss = (x: { material: RadioMaterial; thicknessMm: number }) => {
    const key = `${x.material}:${x.thicknessMm}`;
    let f = cache.get(key);
    if (!f) cache.set(key, (f = lossOf(x, ghz)));
    return f;
  };
  const openings = new Map<
    Id,
    { from: number; to: number; z0: number; z1: number; loss: Loss }[]
  >();
  for (const x of Object.values(p.openings)) {
    const e = openingEdges({ ...x, wallLengthMm: 0 });
    const list = openings.get(x.wallId) ?? [];
    list.push({
      from: e.startMm,
      to: e.endMm,
      z0: x.sillMm,
      z1: x.sillMm + x.heightMm,
      loss: x.kind === 'passage' ? () => 0 : loss(GLAZED.includes(x.kind) ? o.window : o.door),
    });
    openings.set(x.wallId, list);
  }
  const walls = Object.values(p.walls).flatMap((w) => {
    const [n, m] = [p.wallNodes[w.startNode], p.wallNodes[w.endNode]];
    const floor = p.floors[w.floorId];
    if (!n || !m || !floor) return [];
    const a = applyPlacement(n, floor.placement);
    const b = applyPlacement(m, floor.placement);
    const length = distance(a, b);
    if (!length) return [];
    const { material, thicknessMm } = o.walls[w.type];
    return [
      {
        a,
        b,
        length,
        along: { x: (b.x - a.x) / length, y: (b.y - a.y) / length },
        z0: floor.elevationMm,
        z1: floor.elevationMm + w.heightMm,
        openings: openings.get(w.id) ?? [],
        loss: loss({ material, thicknessMm: thicknessMm ?? w.thicknessMm }),
      },
    ];
  });
  const floors = Object.values(p.floors).sort((a, b) => a.elevationMm - b.elevationMm);
  const slabs = floors.slice(1).map((above, i) => {
    const under = floors[i]!;
    const z0 = under.elevationMm + under.clearHeightMm;
    const thicknessMm = above.elevationMm - z0;
    return {
      z: (z0 + above.elevationMm) / 2,
      /** Tloušťka skladby je rozdíl výšek podlaží; nula nebo záporná se nedá počítat. */
      loss: thicknessMm > 0 ? loss({ material: o.slab, thicknessMm }) : null,
    };
  });
  return { walls, slabs };
}
type Point3 = Vec2 & { z: number };

function pathLossDb({ walls, slabs }: ReturnType<typeof obstacles>, a: Point3, b: Point3) {
  const flat = distance(a, b);
  const full = Math.hypot(flat, b.z - a.z);
  let sum = 0;
  if (flat > 0) {
    const [minX, maxX] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
    const [minY, maxY] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
    for (const w of walls) {
      if (
        Math.max(w.a.x, w.b.x) < minX ||
        Math.min(w.a.x, w.b.x) > maxX ||
        Math.max(w.a.y, w.b.y) < minY ||
        Math.min(w.a.y, w.b.y) > maxY
      )
        continue;
      const hit = segmentIntersection(a, b, w.a, w.b);
      if (!hit) continue;
      const z = a.z + (b.z - a.z) * hit.t;
      if (z < w.z0 || z > w.z1) continue;
      const s = hit.u * w.length;
      const hole = w.openings.find(
        (h) => s > h.from && s < h.to && z > w.z0 + h.z0 && z < w.z0 + h.z1,
      );
      const across = Math.abs((b.x - a.x) * w.along.y - (b.y - a.y) * w.along.x) / full;
      sum += (hole ?? w).loss(Math.sqrt(Math.max(0, 1 - across ** 2)));
    }
  }
  for (const s of slabs)
    if (s.loss && a.z < s.z !== b.z < s.z) sum += s.loss(full ? flat / full : 0);
  return { metres: full / 1000, obstaclesDb: sum };
}

/** Pokrytí podlaží: mřížka bodů v místnostech, souhrn místností a použité AP. */
export function wifiCoverage(
  p: Project,
  floorId: Id,
  itemOf: (code: string) => CatalogItem | null,
  o: WifiOptions = WIFI_DEFAULTS,
) {
  const floor = p.floors[floorId]!;
  const { ghz, maxEirpDbm } = WIFI_BANDS[o.band];
  const solid = obstacles(p, o);
  const aps = Object.values(p.devices).flatMap((d) => {
    const item = itemOf(d.catalogCode);
    const at = p.floors[d.floorId];
    if (item?.category !== 'wifiAp' || !at) return [];
    const r = resolveDevice(p, d);
    if (!r) return [];
    const radio = item.lowVoltage?.wifi;
    const band = radio?.[o.band];
    // AP se známými údaji, které pásmo nemá, v něm opravdu nevysílá
    const eirpDbm = radio
      ? band
        ? Math.min(band.txDbm + band.gainDbi, maxEirpDbm)
        : null
      : o.fallbackEirpDbm;
    const height = r.heightMm ?? (d.mounting === 'ceiling' ? at.clearHeightMm : null);
    const state =
      radio && !band
        ? ('noBand' as const)
        : eirpDbm === null
          ? ('noPower' as const)
          : height === null
            ? ('noHeight' as const)
            : ('ok' as const);
    return [
      {
        deviceId: d.id,
        floorId: d.floorId,
        state,
        eirpDbm: state === 'ok' ? eirpDbm : null,
        point: { ...applyPlacement(r.pose, at.placement), z: at.elevationMm + (height ?? 0) },
        local: d.floorId === floorId ? { x: r.pose.x, y: r.pose.y } : null,
      },
    ];
  });
  const active = aps.filter((a) => a.state === 'ok');
  const signal = (q: Vec2) => {
    const world = { ...applyPlacement(q, floor.placement), z: floor.elevationMm + o.receiverMm };
    let best: { dbm: number; deviceId: Id } | null = null;
    for (const a of active) {
      const { metres, obstaclesDb } = pathLossDb(solid, a.point, world);
      const dbm = a.eirpDbm! - freeSpaceLossDb(metres, ghz) - obstaclesDb;
      if (!best || dbm > best.dbm) best = { dbm, deviceId: a.deviceId };
    }
    return best;
  };

  const rooms = resolveFloorRooms(p, floorId).rooms.flatMap((r) =>
    r.polygon?.length
      ? [{ id: r.id, polygon: r.polygon, samples: [] as { dbm: number; deviceId: Id }[] }]
      : [],
  );
  const all = rooms.flatMap((r) => r.polygon);
  const [xs, ys] = [all.map((q) => q.x), all.map((q) => q.y)];
  const min = { x: Math.min(...xs), y: Math.min(...ys) };
  const size = { w: Math.max(...xs) - min.x, h: Math.max(...ys) - min.y };
  // nejvýš asi 60 × 60 bodů, ne hustěji než po 20 cm
  const step = Math.max(200, size.w / 60, size.h / 60);
  const cols = all.length ? Math.max(1, Math.ceil(size.w / step)) : 0;
  const rows = all.length ? Math.max(1, Math.ceil(size.h / step)) : 0;
  const values = Array.from({ length: cols * rows }, (_, i): number | null => {
    const q = {
      x: min.x + ((i % cols) + 0.5) * step,
      y: min.y + (Math.floor(i / cols) + 0.5) * step,
    };
    const room = rooms.find((r) => pointInPolygon(q, r.polygon));
    const best = room ? signal(q) : null;
    if (best) room!.samples.push(best);
    return best?.dbm ?? null;
  });
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    floorId,
    band: o.band,
    limitDbm: o.limitDbm,
    aps: aps.map(({ deviceId, floorId: on, state, eirpDbm, local }) => ({
      deviceId,
      floorId: on,
      state,
      eirpDbm,
      local,
    })),
    /** Strop, u kterého podlaží nedávají kladnou tloušťku, se do útlumu nepočítá. */
    slabMissing: solid.slabs.some((s) => !s.loss),
    grid: { x: min.x, y: min.y, step, cols, rows, values },
    rooms: rooms.map(({ id, polygon, samples }) => {
      const ok = samples.filter((s) => s.dbm >= o.limitDbm).length;
      const weakest = samples.length ? Math.min(...samples.map((s) => s.dbm)) : null;
      const count = new Map<Id, number>();
      for (const s of samples) count.set(s.deviceId, (count.get(s.deviceId) ?? 0) + 1);
      return {
        roomId: id,
        polygon,
        weakestDbm: weakest === null ? null : round(weakest),
        coveredPct: samples.length ? Math.round((100 * ok) / samples.length) : null,
        /** AP, které je nejsilnější ve většině místnosti. */
        mainApId: [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      };
    }),
  };
}
export type WifiCoverage = ReturnType<typeof wifiCoverage>;
