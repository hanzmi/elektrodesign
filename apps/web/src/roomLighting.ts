import type { Project, Id } from '@ed/core';
import { resolveDevice, pointInPolygon, dirOf, type Vec2 } from '@ed/geometry';
import {
  deviceQuantities,
  grid,
  photometry,
  visible,
  ledPreviewGroups,
  ledColorWattsPerM,
  ledWattsPerM,
  projectPrice,
  type ItemOf,
} from '@ed/electrical';
export function roomLighting(p: Project, id: Id, poly: Vec2[], plane: number, itemOf: ItemOf) {
  const room = p.rooms[id]!,
    floorId = room.floorId,
    g = grid(poly);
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
      ...(cct ? { warmShare } : {}),
      watts,
      lumens: d.light?.lumens ?? watts * 100,
      beamDeg: d.light?.beamDeg ?? 120,
    };
    const z = res.heightMm ?? (d.mounting === 'floor' ? 0 : room.clearHeightMm);
    const outside = strip && (!pointInPolygon(b, poly) || !visible(a, b, poly));
    const e = { a, b, z, flux: light.lumens * length, beam: light.beamDeg };
    const lux = photometry(e, plane, poly);
    const valid = !outside && z > plane && z <= room.clearHeightMm;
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
        lux,
        cct,
        estimated: cct && !channels,
        warmShare,
        channelW: [warmW, watts - warmW],
        channelLm: [light.lumens * warmShare, light.lumens * (1 - warmShare)],
        colors: strip && !!ledColorWattsPerM(p, itemOf, d.id) && !!d.led?.colorWattsPerM?.length,
        values: valid ? g.points.map((pt) => (pt ? lux(pt) : 0)) : [],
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
  return { g, lights, groups, outputs, stripCosts };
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
) {
  const output = new Map(
    lights.map((l) => {
      const master = (levels[groups.get(l.d.id) ?? l.d.id] ?? 100) / 100;
      const warm = l.cct ? (mix[outputs.get(l.d.id) ?? l.d.id]?.[0] ?? 100) / 100 : 1;
      const cool = l.cct ? (mix[outputs.get(l.d.id) ?? l.d.id]?.[1] ?? 100) / 100 : 1;
      const ratio = master * (warm * l.warmShare + cool * (1 - l.warmShare));
      const watts = l.length * master * (warm * l.channelW[0]! + cool * l.channelW[1]!);
      return [l.d.id, { ratio, watts, flux: l.light.lumens * l.length * ratio }];
    }),
  );
  const values = g.points.map((pt, i) =>
    pt ? lights.reduce((sum, l) => sum + (l.values[i] ?? 0) * output.get(l.d.id)!.ratio, 0) : null,
  );
  const samples = values.filter((x): x is number => x !== null);
  const avg = samples.reduce((a, b) => a + b, 0) / (samples.length || 1);
  const watts = lights.reduce((sum, l) => sum + output.get(l.d.id)!.watts, 0);
  return { values, output, samples, avg, watts };
}
