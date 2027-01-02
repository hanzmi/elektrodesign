import type { CatalogCategory, CatalogItem } from '@ed/catalog';
import type { Project } from '@ed/core';
import {
  COLOR_DEFAULTS,
  HIDDEN_LAYERS,
  type HiddenLayer,
  type RoutedCable,
  hiddenLines,
  kelvinTint,
} from '@ed/electrical';
import { type Xyz, applyPlacement, projectSun, resolveDevice, withoutShape } from '@ed/geometry';
import {
  type HouseLamp,
  type HouseModel,
  type HouseTube,
  type IfcFitting,
  type IfcFittingType,
  anonymousProject,
  houseModel,
  packFiles,
  stripJpeg,
  writeGlb,
  writeIfc,
} from '@ed/io';
import type { TFunction } from 'i18next';
import { LAYER_COLORS } from '../editor/layer-colors';
import { litRooms } from '../twinLight';

/** Předání domu projektantovi a do vizualizačních programů. Bez DOM, stejně pro okno i MCP. */
export const HANDOVER_FORMATS = ['ifc', 'glb', 'blender'] as const;
export type HandoverFormat = (typeof HANDOVER_FORMATS)[number];
export interface HandoverOptions {
  format: HandoverFormat;
  /** Rozvody a výztuž, které se mají přidat. */
  layers?: readonly HiddenLayer[] | undefined;
  furniture?: boolean | undefined;
  surroundings?: boolean | undefined;
  lights?: boolean | undefined;
  anonymous?: boolean | undefined;
  /** Okamžik pro Slunce; bez něj soubor Slunce nemá. */
  utcMs?: number | undefined;
}
export interface HandoverInput {
  asset: (id: string) => Uint8Array | null;
  itemOf: (code: string) => CatalogItem | null;
  cables: readonly RoutedCable[];
}
export interface Handover {
  title: string;
  extension: 'ifc' | 'glb' | 'zip';
  bytes: Uint8Array;
  /** Co v souboru je. */
  written: Record<string, number>;
  /** Co v něm chybí, je zjednodušené nebo vynechané a proč. */
  omitted: string[];
}

const ENTITY: Partial<Record<CatalogCategory, IfcFittingType>> = {
  ...{ socket: 'IFCOUTLET.POWEROUTLET', socket400: 'IFCOUTLET.POWEROUTLET' },
  ...{ fixedOutlet: 'IFCJUNCTIONBOX.POWER', switch: 'IFCSWITCHINGDEVICE.TOGGLESWITCH' },
  ...{ knxPushbutton: 'IFCSWITCHINGDEVICE.KEYPAD', luminaire: 'IFCLIGHTFIXTURE.POINTSOURCE' },
  ...{ panel: 'IFCELECTRICDISTRIBUTIONBOARD.DISTRIBUTIONBOARD', knxSensor: 'IFCSENSOR.NOTDEFINED' },
  ...{ windowContact: 'IFCSENSOR.NOTDEFINED', dataOutlet: 'IFCOUTLET.DATAOUTLET' },
  ...{ tvOutlet: 'IFCOUTLET.AUDIOVISUALOUTLET', wifiAp: 'IFCCOMMUNICATIONSAPPLIANCE.NOTDEFINED' },
  ...{ ezsDetector: 'IFCSENSOR.NOTDEFINED', ezsContact: 'IFCSENSOR.NOTDEFINED' },
  ezsSiren: 'IFCALARM.NOTDEFINED',
};
export function ifcFittings(p: Project, itemOf: HandoverInput['itemOf']) {
  const out: IfcFitting[] = [];
  let unplaced = 0;
  for (const d of Object.values(p.devices)) {
    const item = itemOf(d.catalogCode);
    const at = resolveDevice(p, d);
    const floor = p.floors[d.floorId];
    if (!at || !floor) {
      unplaced++;
      continue;
    }
    const top = d.mounting === 'ceiling' ? floor.clearHeightMm : 0;
    out.push({
      ...{ id: d.id, floorId: d.floorId, name: item?.name ?? d.catalogCode },
      entity: (item && ENTITY[item.category]) ?? 'IFCBUILDINGELEMENTPROXY.ELEMENT',
      ...{ x: at.pose.x, y: at.pose.y, zMm: at.heightMm ?? top, rotationDeg: at.pose.rotationDeg },
    });
  }
  return { fittings: out, unplaced };
}
/** Navržená svítidla při plném výkonu. */
export function houseLamps(p: Project, itemOf: HandoverInput['itemOf'], name: string): HouseLamp[] {
  return p.floorOrder.flatMap((floorId) => {
    const floor = p.floors[floorId];
    if (!floor) return [];
    const at = (q: { x: number; y: number }, z: number): Xyz => {
      const w = applyPlacement(q, floor.placement);
      return [w.x, w.y, floor.elevationMm + z];
    };
    return litRooms(p, floorId, itemOf).flatMap(({ scene }) =>
      scene.lights
        .filter((l) => l.valid)
        .map(({ d, source, light }): HouseLamp => {
          const k = light.colorK ?? COLOR_DEFAULTS.colorK;
          const [r, g, b] = kelvinTint(k);
          const top = Math.max(r, g, b);
          return {
            ...{ id: d.id, name: `${name} ${d.id.slice(-6)}`, floorId, lumens: source.flux },
            // světlo leží těsně před svítidlem, aby ho strop nebo stěna nepohltily
            ...{ a: at(source.a, source.z - 15), b: at(source.b, source.z - 15) },
            ...{ rgb: [r / top, g / top, b / top], beamDeg: source.beam },
            ...(source.up && { up: true }),
            ...(light.colorK === undefined && { assumedColor: true }),
          };
        }),
    );
  });
}
/** Přímé světlo jasného dne na plochu kolmou ke Slunci (IES: 127,5 klx · e^(−0,21 / sin h)). */
export const sunLux = (elevationDeg: number) =>
  elevationDeg <= 0 ? 0 : 127_500 * Math.exp(-0.21 / Math.sin((elevationDeg * Math.PI) / 180));

/** Dům jako model v metrech; stejný používá GLB, balíček pro Blender i kvalitní obrázek. */
export function houseScene(
  p: Project,
  o: Omit<HandoverOptions, 'format'> & { ownUse?: boolean },
  x: HandoverInput,
  t: TFunction,
): HouseModel & { lamps: HouseLamp[]; sun: { direction: Xyz; lux: number } | null } {
  const layers = new Set<string>(o.layers);
  const tubes: HouseTube[] = layers.size
    ? hiddenLines(p, x.cables).parts.flatMap((q) =>
        layers.has(q.layer) ? [{ ...q, color: LAYER_COLORS[q.layer] }] : [],
      )
    : [];
  const at = o.utcMs === undefined ? null : projectSun(p, o.utcMs);
  const sun = at?.up ? { direction: at.direction, lux: sunLux(at.elevationDeg) } : null;
  const lamps = o.lights ? houseLamps(p, x.itemOf, t('houseModel.object.lamp')) : [];
  const cameras = (p.visual?.views ?? []).map((v) => ({
    ...{ id: v.id, name: v.name, fovDeg: v.fovDeg },
    position: [v.position.x, v.position.y, v.position.z] as Xyz,
    target: [v.target.x, v.target.y, v.target.z] as Xyz,
  }));
  const house = houseModel(p, {
    asset: (id) => {
      const bytes = x.asset(id);
      return bytes && o.anonymous ? stripJpeg(bytes) : bytes;
    },
    name: (type) =>
      type === 'pipe' || type === 'instance'
        ? t('houseModel.object.' + type)
        : t('visual.type.' + type),
    ...{ surroundings: !!o.surroundings, furniture: !!o.furniture, tubes, cameras, lamps },
    ...{ ownUse: !!o.ownUse, ...(sun && { sun }) },
  });
  return { ...house, lamps, sun };
}

export function houseHandover(
  source: Project,
  o: HandoverOptions,
  x: HandoverInput,
  t: TFunction,
  now = new Date(),
): Handover {
  if (!source.floorOrder.length) throw Error(t('home.need.floor'));
  const p = o.anonymous
    ? anonymousProject(source, (kind) => t('houseModel.anonymous.' + kind))
    : source;
  const title = o.anonymous ? t('houseModel.anonymous.house') : p.name;
  const shown = (o.layers ?? []).map((l) => t('visual.hidden.layer.' + l));
  const hidden = HIDDEN_LAYERS.filter((l) => !o.layers?.includes(l));
  const off = [
    ...(hidden.length
      ? [
          t('houseModel.omitted.layers', {
            list: hidden.map((l) => t('visual.hidden.layer.' + l)).join(', '),
          }),
        ]
      : []),
    ...(o.furniture ? [] : [t('houseModel.omitted.furniture')]),
    ...withoutShape(p).map((x) => t('houseModel.omitted.shape.' + x.kind, { n: x.n })),
  ];
  if (o.format === 'ifc') {
    const layers = new Set<string>(o.layers);
    const tubes = hiddenLines(p, x.cables).parts.flatMap((q) =>
      layers.has(q.layer) ? [{ ...q, color: LAYER_COLORS[q.layer] }] : [],
    );
    const { fittings, unplaced } = ifcFittings(p, x.itemOf);
    const r = writeIfc(p, now.toISOString().slice(0, 19), {
      furniture: !!o.furniture,
      ...(layers.size && { tubes, fittings }),
    });
    return {
      ...{ title, extension: 'ifc', written: r.written },
      bytes: new TextEncoder().encode(r.text),
      omitted: [
        ...off,
        ...(layers.size ? [] : [t('houseModel.omitted.devices')]),
        ...(unplaced && layers.size ? [t('houseModel.omitted.unplaced', { n: unplaced })] : []),
        t('houseModel.omitted.ifcShapes'),
        ...(p.plot ? [t('houseModel.omitted.plot')] : []),
        ...r.lost.map((l) =>
          t('houseModel.omitted.group', { name: t('ifc.group.' + l.group), n: l.count }),
        ),
      ],
    };
  }
  const model = houseScene(p, o, x, t);
  const omitted = [
    ...off,
    ...(o.surroundings ? [] : [t('houseModel.omitted.surroundings')]),
    ...(o.lights ? [] : [t('houseModel.omitted.lights')]),
    ...(model.data.nodes!.some((n) => n.camera) ? [] : [t('houseModel.omitted.cameras')]),
    ...model.gaps.map((g) => t('houseModel.gap.' + g.code, { what: g.what, n: g.n })),
    t('houseModel.omitted.rooms'),
  ];
  const revision = { schemaVersion: p.schemaVersion, vytvoreno: now.toISOString() };
  const glb = writeGlb(model.data, { ...revision, originMm: model.originMm, jednotky: 'm' });
  const written = {
    [t('houseModel.count.objects')]: model.objects,
    [t('houseModel.count.triangles')]: model.triangles,
    [t('houseModel.count.images')]: model.data.images.length,
  };
  if (o.format === 'glb') return { title, extension: 'glb', bytes: glb, written, omitted };
  const sun = o.utcMs === undefined ? null : projectSun(p, o.utcMs);
  const scene = {
    ...revision,
    jednotky: 'm',
    osy: 'glTF: x doprava, y nahoru, z podle osy y výkresu; Blender po importu: x, −z, y',
    originMm: { x: model.originMm[0], vyska: model.originMm[1], y: model.originMm[2] },
    slunce: sun && {
      utc: new Date(sun.utcMs).toISOString(),
      azimutDeg: sun.azimuthDeg,
      vyskaDeg: sun.elevationDeg,
      osvetlenostLx: sun.up ? Math.round(sunLux(sun.elevationDeg)) : 0,
      // otočení oblohy v Blenderu: horní okraj výkresu je po importu +Y
      horniOkrajVykresuDeg: sun.setup.topAzimuthDeg,
      ukazkoveUdaje: sun.setup.sample,
    },
    kamery: (p.visual?.views ?? []).map((v) => ({
      ...{ id: v.id, nazev: v.name, zornyUhelDeg: v.fovDeg, expozice: v.exposure ?? null },
    })),
    vrstvy: shown,
  };
  return {
    ...{ title, extension: 'zip', written, omitted },
    bytes: packFiles({
      'dum.glb': glb,
      'scena.json': JSON.stringify(scene, null, 2),
      'protokol.txt': [
        t('houseModel.protocol.title', { date: now.toLocaleString('cs-CZ') }),
        '',
        ...Object.entries(written).map(([k, n]) => `${k}: ${n}`),
        '',
        t('houseModel.protocol.omitted'),
        ...omitted.map((l) => '- ' + l),
        '',
      ].join('\r\n'),
      'CTETE-NEJDRIV.txt': t('houseModel.readme').replaceAll('\n', '\r\n'),
    }),
  };
}
/** Přílohy, které model potřebuje. */
export const handoverAssets = (p: Project): string[] => [
  ...new Set(
    [
      ...(p.visual?.materials ?? []).flatMap((m) => [m.texture?.assetId, m.normal?.assetId]),
      ...(p.visual?.models ?? []).map((m) => m.assetId),
    ].flatMap((id) => id ?? []),
  ),
];
