import type { Project, Id, LightScene } from '@ed/core';
import { resolveDevice, pointInPolygon, dirOf, type Vec2 } from '@ed/geometry';
import {
  channelDrive,
  deviceQuantities,
  grid,
  lightModel,
  lightSource,
  roomLightModel,
  type LightPoint,
  visible,
  ledPreviewGroups,
  ledColorWattsPerM,
  ledWattsPerM,
  projectPrice,
  type ItemOf,
  roomLight,
  roomGlare,
  uniformity,
  wallDistance,
} from '@ed/electrical';
export function roomLighting(p: Project, id: Id, poly: Vec2[], plane: number, itemOf: ItemOf) {
  const room = p.rooms[id]!,
    floorId = room.floorId,
    g = grid(poly);
  const room3d = roomLightModel(p, id, poly);
  const model = lightModel(room3d);
  const level = (pt: Vec2): LightPoint => ({ ...pt, z: plane, n: [0, 0, 1] });
  const points = g.points.map((pt) => level(pt ?? { x: 0, y: 0 }));
  const lights = Object.values(p.devices).flatMap((d) => {
    const item = itemOf(d.catalogCode);
    if (d.floorId !== floorId || item?.category !== 'luminaire') return [];
    const res = resolveDevice(p, d);
    if (!res) return [];
    const a = res.pose,
      dir = dirOf(a.rotationDeg);
    if (!pointInPolygon({ x: a.x + (a.wallId ? dir.x : 0), y: a.y + (a.wallId ? dir.y : 0) }, poly))
      return [];
    const strip = item.led?.role === 'strip';
    const length = strip ? (d.led?.lengthM ?? 1) : 1;
    const b = strip ? { x: a.x + dir.x * length * 1000, y: a.y + dir.y * length * 1000 } : a;
    const watts = strip
      ? (ledWattsPerM(p, itemOf, d.id) ?? 10)
      : (d.light?.watts ?? item.electrical?.powerW ?? 10);
    const cct = strip && item.led?.channels === 2;
    const channels = cct ? ledColorWattsPerM(p, itemOf, d.id) : null;
    const warmW = channels?.[0] ?? watts / 2;
    const warmShare = d.light?.warmShare ?? warmW / watts;
    const light = {
      ...d.light,
      ...(cct ? { warmShare } : {}),
      watts,
      lumens: d.light?.lumens ?? watts * 100,
      beamDeg: d.light?.beamDeg ?? 120,
    };
    const z = res.heightMm ?? (d.mounting === 'floor' ? 0 : room.clearHeightMm);
    const outside = strip && (!pointInPolygon(b, poly) || !visible(a, b, poly));
    const source = lightSource(
      p,
      d,
      { a, b, z, flux: light.lumens * length, beam: light.beamDeg, rotationDeg: a.rotationDeg },
      poly,
    );
    const inside = g.points.flatMap((pt, i) => (pt ? [i] : []));
    const valid = !outside && z > plane && z <= room.clearHeightMm;
    const values = g.points.map(() => 0);
    if (valid)
      model
        .direct(
          source,
          inside.map((i) => points[i]!),
        )
        .forEach((v, k) => (values[inside[k]!] = v));
    return [
      {
        d,
        a,
        b,
        strip,
        length,
        light,
        z,
        valid,
        outside,
        source,
        lux: (pt: Vec2) => model.direct(source, [level(pt)])[0]!,
        cct,
        estimated: cct && !channels,
        warmShare,
        channelW: [warmW, watts - warmW],
        channelLm: [light.lumens * warmShare, light.lumens * (1 - warmShare)],
        colors: strip && !!ledColorWattsPerM(p, itemOf, d.id) && !!d.led?.colorWattsPerM?.length,
        values: valid ? values : [],
      },
    ];
  });

  const { groups, outputs } = ledPreviewGroups(
    p,
    itemOf,
    lights.filter((l) => l.strip).map((l) => l.d.id),
  );
  const stripCosts = deviceQuantities(
    lights.filter((l) => l.strip).map((l) => l.d),
    itemOf,
  ).map(({ code, item, lengthM, missingLength }) => {
    const priceCzk = projectPrice(p, 'device:' + code) ?? item?.priceCzk ?? null;
    return {
      code,
      name: item?.name ?? code,
      lengthM,
      missingLength,
      priceCzk,
      totalCzk:
        priceCzk === null || missingLength || lengthM === null
          ? null
          : Math.round(lengthM * Math.round(priceCzk * 100)) / 100,
    };
  });
  return { g, lights, groups, outputs, stripCosts, model, room3d, plane };
}

/** Řídká síť pro odrazy: mění se pozvolna, mezi body se dopočítá. */
function spread(
  { g, plane }: Pick<ReturnType<typeof roomLighting>, 'g' | 'plane'>,
  poly: Vec2[],
): { points: LightPoint[]; fill: (v: ArrayLike<number>) => number[] } {
  const nx = Math.min(20, g.cols),
    ny = Math.min(20, g.rows);
  const at = new Map<number, number>();
  const points: LightPoint[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const pt = { x: g.x + ((i + 0.5) * g.w) / nx, y: g.y + ((j + 0.5) * g.h) / ny };
      if (!pointInPolygon(pt, poly)) continue;
      at.set(j * nx + i, points.length);
      points.push({ ...pt, z: plane, n: [0, 0, 1] });
    }
  const near = (v: number, n: number) => {
    const f = Math.min(n - 1, Math.max(0, v));
    const lo = Math.floor(f);
    return [
      [lo, 1 - f + lo],
      [Math.min(n - 1, lo + 1), f - lo],
    ] as const;
  };
  return {
    points,
    fill: (v) =>
      g.points.map((pt) => {
        if (!pt) return 0;
        let sum = 0,
          weight = 0;
        for (const [i, wx] of near(((pt.x - g.x) / g.w) * nx - 0.5, nx))
          for (const [j, wy] of near(((pt.y - g.y) / g.h) * ny - 0.5, ny)) {
            const k = at.get(j * nx + i);
            if (k === undefined) continue;
            sum += v[k]! * wx * wy;
            weight += wx * wy;
          }
        return weight > 1e-9 ? sum / weight : 0;
      }),
  };
}

/** Odražené světlo každého zdroje při plném výkonu v bodech mapy. */
export function roomReflections(
  scene: ReturnType<typeof roomLighting>,
  poly: Vec2[],
): Map<Id, number[]> {
  const { points, fill } = spread(scene, poly);
  return new Map(
    scene.lights.flatMap((l): [Id, number[]][] =>
      l.valid ? [[l.d.id, fill(scene.model.indirect(l.source, points))]] : [],
    ),
  );
}

/** Činitel denní osvětlenosti v bodech mapy, %; mimo místnost null. */
export function roomDaylight(
  p: Project,
  scene: ReturnType<typeof roomLighting>,
  id: Id,
  poly: Vec2[],
): (number | null)[] {
  const { points, fill } = spread(scene, poly);
  const set = roomLight(p, id);
  const values = fill(
    scene.model.daylight(points, {
      transmission: set.glassPct / 100,
      ground: set.groundPct / 100,
    }),
  );
  return scene.g.points.map((pt, i) => (pt ? values[i]! : null));
}
/** Nastavení kanálů CCT po skupinách rozepíše na výstupy, se kterými počítá `lightingResult`. */
export function groupMix(
  { lights, groups, outputs }: ReturnType<typeof roomLighting>,
  mix: Record<string, number[]>,
): Record<string, number[]> {
  return Object.fromEntries(
    lights.flatMap(({ d, cct }) => {
      const values = mix[groups.get(d.id) ?? d.id];
      return cct && values ? [[outputs.get(d.id) ?? d.id, values]] : [];
    }),
  );
}
export function lightingResult(
  { g, lights, groups, outputs }: ReturnType<typeof roomLighting>,
  levels: Record<string, number>,
  mix: Record<string, number[]>,
  reflected?: ReadonlyMap<Id, number[]>,
) {
  const output = new Map(
    lights.map((l) => {
      const master = (levels[groups.get(l.d.id) ?? l.d.id] ?? 100) / 100;
      const own = l.cct ? mix[outputs.get(l.d.id) ?? l.d.id] : undefined;
      const drive = channelDrive(
        l.light,
        l.cct ? [l.channelW[0]!, l.channelW[1]!] : [l.light.watts ?? l.channelW[0]!, 0],
        [master * ((own?.[0] ?? 100) / 100), l.cct ? master * ((own?.[1] ?? 100) / 100) : 0],
      );
      const [warm, cool] = drive.levels;
      const ratio = l.cct ? warm * l.warmShare + cool * (1 - l.warmShare) : warm;
      return [
        l.d.id,
        {
          ...{ ratio, limited: drive.limited, channels: drive.levels },
          watts: l.length * drive.watts,
          flux: l.light.lumens * l.length * ratio,
        },
      ];
    }),
  );
  const values = g.points.map((pt, i) =>
    pt
      ? lights.reduce(
          (sum, l) =>
            sum +
            ((l.values[i] ?? 0) + (reflected?.get(l.d.id)?.[i] ?? 0)) * output.get(l.d.id)!.ratio,
          0,
        )
      : null,
  );
  const samples = values.filter((x): x is number => x !== null);
  const avg = samples.reduce((a, b) => a + b, 0) / (samples.length || 1);
  const watts = lights.reduce((sum, l) => sum + output.get(l.d.id)!.watts, 0);
  return { values, output, samples, avg, watts };
}

/** Nastavení scény po skupinách, jak ho čeká `lightingResult` (přes `groupMix`). */
export function sceneSettings(
  { lights, groups }: Pick<ReturnType<typeof roomLighting>, 'lights' | 'groups'>,
  s: Pick<LightScene, 'levels'>,
): { levels: Record<string, number>; mix: Record<string, number[]> } {
  const levels: Record<string, number> = {},
    mix: Record<string, number[]> = {};
  for (const { d, cct } of lights) {
    const key = groups.get(d.id) ?? d.id;
    const v = s.levels[d.id];
    // úseky jednoho světla svítí stejně, rozhoduje první uložený
    levels[key] ??= v?.levelPct ?? 0;
    if (cct && v) mix[key] ??= [v.warmPct ?? 100, v.coolPct ?? 100];
  }
  return { levels, mix };
}

/** Současné nastavení náhledu jako obsah scény. */
export function captureScene(
  { lights, groups }: Pick<ReturnType<typeof roomLighting>, 'lights' | 'groups'>,
  levels: Record<string, number>,
  mix: Record<string, number[]>,
): LightScene['levels'] {
  return Object.fromEntries(
    lights.map(({ d, cct }) => {
      const key = groups.get(d.id) ?? d.id;
      const [warmPct = 100, coolPct = 100] = mix[key] ?? [];
      return [d.id, { levelPct: levels[key] ?? 100, ...(cct ? { warmPct, coolPct } : {}) }];
    }),
  );
}

/** Roční spotřeba scén, kWh; scéna bez doby svícení se nepočítá a je v `unknown`. */
export function yearlyKwh(scenes: { watts: number; hours: number | null }[]) {
  return {
    kwh: scenes.reduce((sum, s) => sum + (s.watts * (s.hours ?? 0)) / 1000, 0),
    unknown: scenes.filter((s) => s.hours === null).length,
  };
}

/** Rovnoměrnost bez okrajového pásma u stěn a nejhorší UGR ve výšce očí. */
export function lightQuality(
  p: Project,
  scene: ReturnType<typeof roomLighting>,
  poly: Vec2[],
  result: ReturnType<typeof lightingResult>,
  { borderMm, eyeMm }: { borderMm: number; eyeMm: number },
) {
  const inner = result.values.filter(
    (v, i): v is number => v !== null && wallDistance(scene.g.points[i]!, poly) >= borderMm,
  );
  return {
    u0: uniformity(inner),
    glare: roomGlare(
      scene.model,
      poly,
      scene.lights
        .filter((l) => l.valid)
        .map((l) => {
          const file = l.d.light?.photometryId && p.photometries[l.d.light.photometryId];
          return {
            source: l.source,
            ratio: result.output.get(l.d.id)!.ratio,
            luminous: file ? file.luminous : null,
          };
        }),
      eyeMm,
    ),
  };
}
