import type {
  Equipment,
  Floor,
  Id,
  Opening,
  Passage,
  Project,
  Room,
  Wall,
  WallNode,
} from '@ed/core';
import {
  type BuildingData,
  type RoofFace,
  buildingModel,
  distance,
  floorWalls,
  furnitureBoxes,
  hasLeafSide,
  pointInPolygon,
  resolveFloorRooms,
  planeZ,
  roofTakeoff,
  roomFloors,
  signedArea,
  wallOutlines,
} from '@ed/geometry';
import type { z } from 'zod';
import type { HouseTube } from './house-model';
import { DIFF_GROUPS, type DiffGroup, GROUP_OF } from './backup';
import {
  floorSchema,
  openingSchema,
  passageSchema,
  roomSchema,
  wallNodeSchema,
  wallSchema,
} from './schema';
import {
  DERIVED,
  type StepEntity,
  StepError,
  type StepFile,
  type StepRef,
  type StepValue,
  StepWriter,
  readStep,
} from './step';

/**
 * Výměna stavby přes IFC4: podlaží, stěny s vrstvami, otvory s výplněmi, místnosti, prostupy a
 * nosné desky. Projekt má osu y dolů jako obrazovka, IFC nahoru; převod je zrcadlí. Délky v mm.
 * Údaje bez místa v IFC nese vlastní sada vlastností; geometrie se vždy čte z tvaru.
 */
const PSET = 'ElektroDesign';
const MAX_CHARS = 60_000_000;

// ---- stabilní ID: ULID i IFC GUID jsou 128 bitů, převod je vzájemně jednoznačný
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const GUID_RE = /^[0-3][0-9A-Za-z_$]{21}$/;
function recode(text: string, from: string, to: string, length: number): string {
  let n = 0n;
  for (const c of text) n = n * BigInt(from.length) + BigInt(from.indexOf(c));
  let out = '';
  for (let i = 0; i < length; i++, n /= BigInt(to.length))
    out = to[Number(n % BigInt(to.length))] + out;
  return out;
}
export const idToGuid = (id: Id): string => recode(id, B32, B64, 22);
export const guidToId = (guid: string): Id | null =>
  GUID_RE.test(guid) ? (recode(guid, B64, B32, 26) as Id) : null;

/** ID odvozené z textu: opakovaný export i import dá stejné. */
function derivedId(text: string): Id {
  const h = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0xdeadbeef];
  for (let i = 0; i < text.length; i++)
    for (let k = 0; k < 4; k++) {
      h[k] = Math.imul(h[k]! ^ (text.charCodeAt(i) + k * 131), 0x01000193 + k * 0x5bd1e994);
      h[k] = (h[k]! ^ (h[k]! >>> 15) ^ (h[(k + 3) % 4]! << 7)) >>> 0;
    }
  const n = h.reduce((s, v) => (s << 32n) + BigInt(v), 0n);
  let out = '';
  for (let i = 0, m = n; i < 26; i++, m >>= 5n) out = B32[Number(m & 31n)] + out;
  return out as Id;
}
const derivedGuid = (text: string) => idToGuid(derivedId(text));

// ---- zápis
export interface IfcExport {
  text: string;
  /** Počet zapsaných prvků podle typu IFC. */
  written: Record<string, number>;
  /** Skupiny projektu, které IFC nenese, a počet jejich položek. */
  lost: { group: DiffGroup; count: number }[];
}
/** Prvek na stěně, stropě nebo podlaze v souřadnicích podlaží; kvádr je značka, ne výrobek. */
export interface IfcFitting {
  id: Id;
  floorId: Id;
  name: string;
  entity: IfcFittingType;
  x: number;
  y: number;
  /** Výška nad podlahou podlaží. */
  zMm: number;
  rotationDeg: number;
}
/** Druh prvku v IFC a hodnota jeho výčtu. */
export type IfcFittingType =
  | 'IFCOUTLET.POWEROUTLET'
  | 'IFCOUTLET.DATAOUTLET'
  | 'IFCOUTLET.AUDIOVISUALOUTLET'
  | 'IFCSWITCHINGDEVICE.TOGGLESWITCH'
  | 'IFCSWITCHINGDEVICE.KEYPAD'
  | 'IFCLIGHTFIXTURE.POINTSOURCE'
  | 'IFCELECTRICDISTRIBUTIONBOARD.DISTRIBUTIONBOARD'
  | 'IFCSENSOR.NOTDEFINED'
  | 'IFCALARM.NOTDEFINED'
  | 'IFCCOMMUNICATIONSAPPLIANCE.NOTDEFINED'
  | 'IFCJUNCTIONBOX.POWER'
  | 'IFCBUILDINGELEMENTPROXY.ELEMENT';
export interface IfcOptions {
  /** Potrubí, kabely a výztuž se skutečnou polohou. */
  tubes?: readonly HouseTube[];
  fittings?: readonly IfcFitting[];
  furniture?: boolean;
}
const TUBES: Record<string, [string, string]> = {
  ...Object.fromEntries(
    ['sewage', 'radon', 'water', 'heating', 'gas'].map((k) => [
      k,
      ['IFCPIPESEGMENT', 'RIGIDSEGMENT'],
    ]),
  ),
  ventilation: ['IFCDUCTSEGMENT', 'RIGIDSEGMENT'],
  conduit: ['IFCCABLECARRIERSEGMENT', 'CONDUITSEGMENT'],
  cable: ['IFCCABLESEGMENT', 'CABLESEGMENT'],
  lowVoltage: ['IFCCABLESEGMENT', 'CABLESEGMENT'],
  earthing: ['IFCCABLESEGMENT', 'CONDUCTORSEGMENT'],
};
const SANITARY: Partial<Record<Equipment['kind'], string>> = {
  ...{ bath: 'BATH', shower: 'SHOWER', basin: 'WASHHANDBASIN', toilet: 'TOILETPAN' },
};
const APPLIANCE: Partial<Record<Equipment['kind'], string>> = {
  ...{ fridge: 'REFRIGERATOR', cooker: 'ELECTRICCOOKER', dishwasher: 'DISHWASHER' },
  washer: 'WASHINGMACHINE',
};
const FURNITURE: Partial<Record<Equipment['kind'], string>> = {
  ...{ bed: 'BED', sofa: 'SOFA', table: 'TABLE', desk: 'DESK', chair: 'CHAIR' },
  ...{ cabinet: 'FILECABINET', wallCabinet: 'SHELF' },
};
const CARRIED = new Set([
  'floors',
  'floorOrder',
  'wallNodes',
  'walls',
  'openings',
  'rooms',
  'passages',
  // vzhled a výkresy mají vlastní předání, v IFC by nedávaly smysl
  'visual',
  'drawings',
  // terén a okolí nejdou počítat na kusy, okno předání je hlásí vlastním řádkem
  'plot',
  'foundation',
  'roofs',
  'stairs',
]);

export function lostInIfc(p: Project, o: IfcOptions = {}): IfcExport['lost'] {
  const carried = new Set([
    ...CARRIED,
    ...(o.furniture ? ['equipment'] : []),
    ...(o.fittings ? ['devices'] : []),
    ...(o.tubes ? ['routes', 'routeNodes', 'routeEdges', 'cables', 'pipework', 'radon'] : []),
  ]);
  const counts = new Map<DiffGroup, number>();
  for (const [key, group] of Object.entries(GROUP_OF)) {
    const v = p[key as keyof Project];
    // nastavení má i prázdný projekt, vypisují se jen obsahové skupiny
    if (carried.has(key) || group === 'settings' || !v || typeof v !== 'object') continue;
    const n = Object.keys(v).length;
    if (n) counts.set(group, (counts.get(group) ?? 0) + n);
  }
  return DIFF_GROUPS.flatMap((group) =>
    counts.has(group) ? [{ group, count: counts.get(group)! }] : [],
  );
}

const IFC_STAIR = {
  straight: 'STRAIGHT_RUN_STAIR',
  quarter: 'QUARTER_TURN_STAIR',
  half: 'HALF_TURN_STAIR',
} as const;
type P2 = [number, number];
type P3 = [number, number, number];

export function writeIfc(p: Project, at: string, o: IfcOptions = {}): IfcExport {
  const f = new StepWriter();
  const written: Record<string, number> = {};
  const e = (name: string): StepValue => ({ enum: name });
  const pt = (c: readonly number[]) => f.add('IFCCARTESIANPOINT', [...c]);
  const dir = (c: readonly number[]) => f.add('IFCDIRECTION', [...c]);
  const axes = (o: P3, x?: P3, z?: P3) =>
    f.add('IFCAXIS2PLACEMENT3D', pt(o), z ? dir(z) : null, x ? dir(x) : null);
  const place = (rel: StepRef | null, o: P3, x?: P3) =>
    f.add('IFCLOCALPLACEMENT', rel, x ? axes(o, x, [0, 0, 1]) : axes(o));
  const root = (type: string, guid: string, name: string | null, ...rest: StepValue[]) => {
    if (!type.startsWith('IFCREL') && type !== 'IFCPROPERTYSET')
      written[type] = (written[type] ?? 0) + 1;
    return f.add(type, guid, null, name, null, ...rest);
  };
  const rel = (type: string, key: string, ...rest: StepValue[]) =>
    root(type, derivedGuid(`${type}:${key}`), null, ...rest);

  const si = (kind: string, name: string, prefix: string | null = null) =>
    f.add('IFCSIUNIT', DERIVED, e(kind), prefix ? e(prefix) : null, e(name));
  const units = f.add('IFCUNITASSIGNMENT', [
    si('LENGTHUNIT', 'METRE', 'MILLI'),
    si('AREAUNIT', 'SQUARE_METRE'),
    si('VOLUMEUNIT', 'CUBIC_METRE'),
    si('PLANEANGLEUNIT', 'RADIAN'),
  ]);
  const context = f.add(
    'IFCGEOMETRICREPRESENTATIONCONTEXT',
    null,
    'Model',
    { int: 3 },
    0.01,
    axes([0, 0, 0]),
    null,
  );
  const profile = (points: P2[]) =>
    f.add(
      'IFCARBITRARYCLOSEDPROFILEDEF',
      e('AREA'),
      null,
      f.add('IFCPOLYLINE', [...points, points[0]!].map(pt)),
    );
  const at2 = () => f.add('IFCAXIS2PLACEMENT2D', pt([0, 0]), null);
  const rect = (w: number, h: number) =>
    f.add('IFCRECTANGLEPROFILEDEF', e('AREA'), null, at2(), w, h);
  const solid = (area: StepRef, position: StepRef, depth: number) =>
    f.add('IFCEXTRUDEDAREASOLID', area, position, dir([0, 0, 1]), depth);
  const shape = (body: StepRef | StepRef[], axis?: [P2, P2]) =>
    f.add('IFCPRODUCTDEFINITIONSHAPE', null, null, [
      ...(axis
        ? [
            f.add('IFCSHAPEREPRESENTATION', context, 'Axis', 'Curve2D', [
              f.add('IFCPOLYLINE', axis.map(pt)),
            ]),
          ]
        : []),
      f.add('IFCSHAPEREPRESENTATION', context, 'Body', 'SweptSolid', [body].flat()),
    ]);
  /** Šikmé desky střechy: spodní a horní plocha ve výškách roviny a svislé boky. */
  const brep = (faces: readonly RoofFace[], base: number) =>
    f.add('IFCPRODUCTDEFINITIONSHAPE', null, null, [
      f.add(
        'IFCSHAPEREPRESENTATION',
        context,
        'Body',
        'Brep',
        faces.map((face) => {
          const ring = signedArea(face.polygon) < 0 ? face.polygon : [...face.polygon].reverse();
          const at = (up: number) =>
            ring.map((q) => pt([q.x, -q.y, planeZ(face.plane, q) + up - base]));
          const [low, high] = [at(0), at(face.thickMm)];
          const side = (loop: StepRef[]) =>
            f.add('IFCFACE', [f.add('IFCFACEOUTERBOUND', f.add('IFCPOLYLOOP', loop), e('T'))]);
          const n = ring.length;
          return f.add(
            'IFCFACETEDBREP',
            f.add('IFCCLOSEDSHELL', [
              side([...low].reverse()),
              side(high),
              ...ring.map((_, i) =>
                side([low[i]!, low[(i + 1) % n]!, high[(i + 1) % n]!, high[i]!]),
              ),
            ]),
          );
        }),
      ),
    ]);
  const pset = (guid: string, name: string, target: StepRef, props: [string, StepValue][]) =>
    rel(
      'IFCRELDEFINESBYPROPERTIES',
      guid + name,
      [target],
      root(
        'IFCPROPERTYSET',
        derivedGuid(guid + name),
        name,
        props.map(([k, v]) => f.add('IFCPROPERTYSINGLEVALUE', k, null, v, null)),
      ),
    );
  /** Údaje, které IFC nemá kam zapsat. Geometrii nenesou. */
  const data = (guid: string, target: StepRef, value: object) =>
    pset(guid, PSET, target, [['Data', { type: 'IFCTEXT', args: [JSON.stringify(value)] }]]);
  const bool = (v: boolean): StepValue => ({ type: 'IFCBOOLEAN', args: [e(v ? 'T' : 'F')] });

  const project = root('IFCPROJECT', idToGuid(p.id), p.name, null, null, null, [context], units);
  const sitePlace = place(null, [0, 0, 0]);
  const site = root(
    'IFCSITE',
    derivedGuid(p.id + 'site'),
    p.name,
    null,
    sitePlace,
    null,
    null,
    e('ELEMENT'),
    null,
    null,
    null,
    null,
    null,
  );
  const buildingPlace = place(sitePlace, [0, 0, 0]);
  const building = root(
    'IFCBUILDING',
    derivedGuid(p.id + 'building'),
    p.name,
    null,
    buildingPlace,
    null,
    null,
    e('ELEMENT'),
    null,
    null,
    null,
  );
  rel('IFCRELAGGREGATES', p.id + 'site', project, [site]);
  rel('IFCRELAGGREGATES', p.id + 'building', site, [building]);

  const solids = buildingModel(p).solids;
  const slabs = solids.filter((s) => s.kind === 'slab' || s.kind === 'baseSlab');
  const roofFaces = roofTakeoff(p).faces;
  const footings = solids.filter((s) => s.kind === 'footing');
  const beams = solids.filter((s) => s.kind === 'ring');
  const storeys: StepRef[] = [];
  for (const floorId of p.floorOrder) {
    const floor = p.floors[floorId]!;
    const turn = (-floor.placement.rotationDeg * Math.PI) / 180;
    const { offsetMm } = floor.placement;
    const storeyPlace = place(
      buildingPlace,
      [offsetMm.x, -offsetMm.y, floor.elevationMm],
      [Math.cos(turn), Math.sin(turn), 0],
    );
    const guid = idToGuid(floorId);
    const storey = root(
      'IFCBUILDINGSTOREY',
      guid,
      floor.name,
      null,
      storeyPlace,
      null,
      null,
      e('ELEMENT'),
      floor.elevationMm,
    );
    storeys.push(storey);
    data(guid, storey, { clearHeightMm: floor.clearHeightMm, conduitLayers: floor.conduitLayers });
    const inside: StepRef[] = [];
    const levels = roomFloors(p, floorId);
    const walls = floorWalls(p, floorId);
    const outlines = wallOutlines(walls);

    for (const axis of walls) {
      const w = p.walls[axis.id]!;
      const length = distance(axis.a, axis.b);
      const outline = outlines.get(w.id);
      if (length < 1 || !outline) continue;
      // osa x stěny po její ose, osa y vlevo od ní při pohledu shora
      const u: P2 = [(axis.b.x - axis.a.x) / length, -(axis.b.y - axis.a.y) / length];
      const local = (q: { x: number; y: number }): P2 => {
        const [dx, dy] = [q.x - axis.a.x, axis.a.y - q.y];
        return [dx * u[0] + dy * u[1], dy * u[0] - dx * u[1]];
      };
      const wallGuid = idToGuid(w.id);
      const wallPlace = place(storeyPlace, [axis.a.x, -axis.a.y, 0], [...u, 0]);
      const wall = root(
        'IFCWALL',
        wallGuid,
        w.type,
        null,
        wallPlace,
        shape(solid(profile(outline.map(local)), axes([0, 0, -levels.base]), w.heightMm), [
          [0, 0],
          [length, 0],
        ]),
        null,
        e(w.type === 'partition' || w.type === 'drywall' ? 'PARTITIONING' : 'STANDARD'),
      );
      inside.push(wall);
      pset(wallGuid, 'Pset_WallCommon', wall, [
        ['IsExternal', bool(w.type === 'exterior')],
        ['LoadBearing', bool(w.type === 'exterior' || w.type === 'loadBearing')],
      ]);
      data(wallGuid, wall, {
        type: w.type,
        startNode: w.startNode,
        endNode: w.endNode,
        layers: w.layers,
        masonry: w.masonry,
        horizontalDepthMm: w.horizontalDepthMm,
      });
      if (w.layers.length)
        rel(
          'IFCRELASSOCIATESMATERIAL',
          w.id,
          [wall],
          f.add(
            'IFCMATERIALLAYERSET',
            w.layers.map((l) =>
              f.add(
                'IFCMATERIALLAYER',
                f.add('IFCMATERIAL', l.material, null, null),
                l.thicknessMm,
                null,
                null,
                null,
                null,
                null,
              ),
            ),
            null,
            null,
          ),
        );

      for (const o of Object.values(p.openings)) {
        if (o.wallId !== w.id) continue;
        const levelMm = levels.at(w, o.offsetMm, o.floorRoomId) - levels.base;
        const box = (depth: number) =>
          shape(
            solid(rect(o.widthMm, depth), axes([o.offsetMm, 0, o.sillMm + levelMm]), o.heightMm),
          );
        const openingGuid = idToGuid(o.id);
        const opening = root(
          'IFCOPENINGELEMENT',
          openingGuid,
          o.code,
          null,
          place(wallPlace, [0, 0, 0]),
          box(w.thicknessMm),
          null,
          e('OPENING'),
        );
        data(openingGuid, opening, {
          kind: o.kind,
          levelMm,
          swing: o.swing,
          panels: o.panels,
          code: o.code,
          blindCode: o.blindCode,
          doorSize: o.doorSize,
          floorRoomId: o.floorRoomId,
        });
        rel('IFCRELVOIDSELEMENT', o.id, wall, opening);
        if (o.kind === 'passage') continue;
        const fill = root(
          o.kind === 'window' ? 'IFCWINDOW' : 'IFCDOOR',
          derivedGuid(o.id + 'fill'),
          o.code,
          null,
          place(wallPlace, [0, 0, 0]),
          box(Math.min(60, w.thicknessMm)),
          null,
          o.heightMm,
          o.widthMm,
          null,
          null,
          null,
        );
        rel('IFCRELFILLSELEMENT', o.id, opening, fill);
        inside.push(fill);
      }
    }

    for (const s of Object.values(p.passages)) {
      if (s.floorId !== floorId) continue;
      const area =
        s.shape === 'round'
          ? f.add('IFCCIRCLEPROFILEDEF', e('AREA'), null, at2(), s.widthMm / 2)
          : rect(s.widthMm, s.heightMm);
      const host = walls
        .filter(({ a, b }) => distance(a, b) >= 1)
        .map(({ a, b, thicknessMm }) => {
          const l = distance(a, b);
          const [dx, dy] = [(b.x - a.x) / l, (b.y - a.y) / l];
          const along = Math.min(l, Math.max(0, (s.x - a.x) * dx + (s.y - a.y) * dy));
          return {
            u: [dx, -dy, 0] as P3,
            depth: thicknessMm,
            far: Math.hypot(s.x - a.x - dx * along, s.y - a.y - dy * along),
          };
        })
        .sort((a, b) => a.far - b.far)[0];
      const slab = slabs.find((x) => x.floorId === floorId);
      const [u, depth] =
        s.zMm === null || !host
          ? [[1, 0, 0] as P3, slab ? slab.z1 - slab.z0 : 300]
          : [host.u, host.depth];
      const c: P3 = [s.x, -s.y, s.zMm ?? floor.clearHeightMm];
      // tažení kolmo na stěnu, u stropu svisle; střed tělesa leží v ose stěny
      const n: P3 = s.zMm === null ? [0, 0, 1] : [u[1], -u[0], 0];
      const start: P3 =
        s.zMm === null
          ? [c[0], c[1], slab ? slab.z0 - floor.elevationMm : c[2]]
          : [c[0] - (n[0] * depth) / 2, c[1] - (n[1] * depth) / 2, c[2]];
      const guid = idToGuid(s.id);
      const proxy = root(
        'IFCBUILDINGELEMENTPROXY',
        guid,
        s.name,
        null,
        place(storeyPlace, [0, 0, 0]),
        shape(solid(area, axes(start, u, n), depth)),
        null,
        e('PROVISIONFORVOID'),
      );
      inside.push(proxy);
    }

    slabs
      .filter((s) => s.floorId === floorId)
      .forEach((s) => {
        const guid = derivedGuid(s.id);
        const slab = root(
          'IFCSLAB',
          guid,
          null,
          null,
          place(storeyPlace, [0, 0, s.z0 - floor.elevationMm]),
          shape(
            solid(profile(s.polygon.map((q): P2 => [q.x, -q.y])), axes([0, 0, 0]), s.z1 - s.z0),
          ),
          null,
          e(s.kind === 'baseSlab' ? 'BASESLAB' : 'FLOOR'),
        );
        data(guid, slab, { computed: true });
        inside.push(slab);
      });
    footings
      .filter((s) => s.floorId === floorId)
      .forEach((s) => {
        const guid = derivedGuid(s.id);
        const footing = root(
          'IFCFOOTING',
          guid,
          s.name,
          null,
          place(storeyPlace, [0, 0, s.z0 - floor.elevationMm]),
          shape(
            solid(profile(s.polygon.map((q): P2 => [q.x, -q.y])), axes([0, 0, 0]), s.z1 - s.z0),
          ),
          null,
          e('STRIP_FOOTING'),
        );
        data(guid, footing, { computed: true });
        inside.push(footing);
      });
    /** Dopočítaný nebo značkový prvek: import ho vynechá, aby se nepřevzal podruhé. */
    const extra = (
      ...[type, guid, name, body, kind]: [string, string, string | null, StepRef[], string]
    ) => {
      const ref = root(
        ...([type, guid, name, null, place(storeyPlace, [0, 0, 0]), shape(body)] as const),
        null,
        e(kind),
      );
      data(guid, ref, { computed: true });
      inside.push(ref);
    };
    const column = (polygon: readonly { x: number; y: number }[], z0: number, z1: number) =>
      solid(profile(polygon.map((q): P2 => [q.x, -q.y])), axes([0, 0, z0]), z1 - z0);
    for (const s of beams)
      if (s.floorId === floorId) {
        const body = column(s.polygon, s.z0 - floor.elevationMm, s.z1 - floor.elevationMm);
        extra('IFCBEAM', derivedGuid(s.id), s.name, [body], 'BEAM');
      }
    // rozvody a vybavení jsou v souřadnicích projektu, podlaží je může mít posunuté a natočené
    const back = (q: { x: number; y: number }) => {
      const [x, y] = [q.x - offsetMm.x, q.y - offsetMm.y];
      const a = (floor.placement.rotationDeg * Math.PI) / 180;
      return { x: x * Math.cos(a) + y * Math.sin(a), y: y * Math.cos(a) - x * Math.sin(a) };
    };
    if (o.furniture)
      for (const x of Object.values(p.equipment)) {
        if (x.floorId !== floorId) continue;
        const body = furnitureBoxes(p, x).map((b) =>
          column(b.polygon.map(back), b.z0 - floor.elevationMm, b.z1 - floor.elevationMm),
        );
        const [type, kind] = SANITARY[x.kind]
          ? ['IFCSANITARYTERMINAL', SANITARY[x.kind]!]
          : APPLIANCE[x.kind]
            ? ['IFCELECTRICAPPLIANCE', APPLIANCE[x.kind]!]
            : ['IFCFURNITURE', FURNITURE[x.kind] ?? 'NOTDEFINED'];
        extra(type, idToGuid(x.id), x.name ?? null, body, kind);
      }
    for (const x of o.fittings ?? []) {
      if (x.floorId !== floorId) continue;
      const a = (-x.rotationDeg * Math.PI) / 180;
      const turn: P3 = [Math.cos(a), Math.sin(a), 0];
      const body = solid(rect(80, 80), axes([x.x, -x.y, x.zMm - 40], turn, [0, 0, 1]), 80);
      const [type, kind] = x.entity.split('.') as [string, string];
      extra(type, idToGuid(x.id), x.name || null, [body], kind);
    }
    const runs = new Map<string, HouseTube[]>();
    for (const x of o.tubes ?? []) {
      if (x.floorId !== floorId) continue;
      const key = x.layer + ':' + x.sourceId;
      runs.set(key, [...(runs.get(key) ?? []), x]);
    }
    for (const [key, list] of runs) {
      const body = list.flatMap((x) => {
        const [a, b] = [x.a, x.b].map(([px, py, z]): P3 => {
          const q = back({ x: px, y: py });
          return [q.x, -q.y, z - floor.elevationMm];
        }) as [P3, P3];
        const d = b.map((v, i) => v - a[i]!) as P3;
        const l = Math.hypot(...d);
        if (l < 1) return [];
        const n = d.map((v) => v / l) as P3;
        // libovolný směr kolmý na osu trubky
        const side: P3 = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
        const k = side[0] * n[0] + side[1] * n[1] + side[2] * n[2];
        const u = side.map((v, i) => v - k * n[i]!) as P3;
        const m = Math.hypot(...u);
        const circle = f.add(
          'IFCCIRCLEPROFILEDEF',
          e('AREA'),
          null,
          at2(),
          (x.diameterMm ?? 10) / 2,
        );
        return [solid(circle, axes(a, u.map((v) => v / m) as P3, n), l)];
      });
      const [type, kind] = TUBES[list[0]!.layer] ?? ['IFCBUILDINGELEMENTPROXY', 'ELEMENT'];
      if (body.length) extra(type, derivedGuid(key), list[0]!.layer, body, kind);
    }
    for (const stair of p.stairs ?? []) {
      const parts = solids.filter((s) => s.kind === 'stair' && s.sourceId === stair.id);
      if (stair.floorId !== floorId || !parts.length) continue;
      const guid = idToGuid(stair.id);
      const ref = root(
        'IFCSTAIR',
        guid,
        stair.name,
        null,
        place(storeyPlace, [0, 0, 0]),
        shape(
          parts.map((s) =>
            solid(
              profile(s.polygon.map((q): P2 => [q.x, -q.y])),
              axes([0, 0, s.z0 - floor.elevationMm]),
              s.z1 - s.z0,
            ),
          ),
        ),
        null,
        e(IFC_STAIR[stair.shape]),
      );
      data(guid, ref, { computed: true });
      inside.push(ref);
    }
    for (const roof of p.roofs ?? []) {
      const faces = roofFaces.filter((x) => x.roofId === roof.id);
      if (roof.floorId !== floorId || !faces.length) continue;
      const guid = idToGuid(roof.id);
      const ref = root(
        'IFCROOF',
        guid,
        roof.name,
        null,
        place(storeyPlace, [0, 0, 0]),
        brep(faces, floor.elevationMm),
        null,
        e(`${roof.kind.toUpperCase()}_ROOF`),
      );
      data(guid, ref, { computed: true });
      inside.push(ref);
    }
    if (inside.length) rel('IFCRELCONTAINEDINSPATIALSTRUCTURE', floorId, inside, storey);

    const { rooms } = resolveFloorRooms(p, floorId);
    const spaces = rooms.map(({ id, polygon }) => {
      const r = p.rooms[id]!;
      const spaceGuid = idToGuid(id);
      const space = root(
        'IFCSPACE',
        spaceGuid,
        r.number,
        null,
        place(storeyPlace, [0, 0, 0]),
        polygon
          ? shape(
              solid(profile(polygon.map((q): P2 => [q.x, -q.y])), axes([0, 0, 0]), r.clearHeightMm),
            )
          : null,
        r.name,
        e('ELEMENT'),
        e('INTERNAL'),
        null,
      );
      // rozdělovač v IFC není, vazba na něj proto také ne
      const heat = { ...r.heat };
      delete heat.floor;
      data(spaceGuid, space, {
        type: r.type,
        boundary: r.boundary,
        clearHeightMm: r.clearHeightMm,
        floorBuildUpMm: r.floorBuildUpMm,
        ceilingBuildUpMm: r.ceilingBuildUpMm,
        areaTableM2: r.areaTableM2,
        lighting: r.lighting,
        finish: r.finish,
        heat: Object.keys(heat).length ? heat : undefined,
      });
      return space;
    });
    if (spaces.length) rel('IFCRELAGGREGATES', floorId, storey, spaces);
  }
  if (storeys.length) rel('IFCRELAGGREGATES', p.id + 'storeys', building, storeys);
  return { text: f.toString('IFC4', p.name, at), written, lost: lostInIfc(p, o) };
}

// ---- čtení
export type IfcLostReason =
  /** Typ prvku aplikace nemá. */
  | 'entity'
  /** Tvar není svislé nebo vodorovné tažení rovného obrysu. */
  | 'shape'
  /** Šikmé nebo jiné seříznutí stěny. */
  | 'clipped'
  | 'noStorey'
  | 'noWall'
  /** Údaje neprošly kontrolou. */
  | 'invalid'
  /** Světlá výška podlaží v souboru není, odhadla se z výšky stěn. */
  | 'height'
  /** Směr otevírání dveří se nepřenesl. */
  | 'swing'
  /** Sady vlastností jiného programu. */
  | 'properties'
  /** Stavba leží víc než 10 km od počátku. */
  | 'far';
export interface IfcImport {
  schema: string;
  data: BuildingData;
  lost: { type: string; reason: IfcLostReason; count: number }[];
}
export class IfcError extends Error {
  constructor(readonly code: 'format' | 'schema' | 'units' | 'size' | 'empty') {
    super(code);
    this.name = 'IfcError';
  }
}

/** Matice 3 × 4: sloupce x, y, z a posun. */
type Mat = [P3, P3, P3, P3];
const UNIT: Mat = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0, 0, 0],
];
const turn = (m: Mat, v: P3): P3 =>
  [0, 1, 2].map((i) => m[0][i]! * v[0] + m[1][i]! * v[1] + m[2][i]! * v[2]) as P3;
const apply = (m: Mat, v: P3): P3 => turn(m, v).map((c, i) => c + m[3][i]!) as P3;
const times = (a: Mat, b: Mat): Mat => [
  turn(a, b[0]),
  turn(a, b[1]),
  turn(a, b[2]),
  apply(a, b[3]),
];
/** Opak matice s kolmými jednotkovými osami. */
const inverse = (m: Mat): Mat => {
  const t = [0, 1, 2].map((i) => [m[0][i]!, m[1][i]!, m[2][i]!] as P3) as [P3, P3, P3];
  const back = turn([...t, [0, 0, 0]], m[3]);
  return [...t, back.map((c) => -c) as P3];
};
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: P3): P3 => {
  const l = Math.hypot(...v);
  if (!(l > 1e-9)) throw new StepError('Nulový směr.');
  return v.map((c) => c / l) as P3;
};
const range = (values: number[]) => {
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of values) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  return { lo, hi, mid: (lo + hi) / 2, size: hi - lo };
};

interface Shape {
  /** Obrys a jeho posunutá kopie. */
  bottom: P3[];
  top: P3[];
  sweep: P3;
  round: boolean;
  clipped: boolean;
}

class Reader {
  readonly scale: number;
  private placements = new Map<number, Mat>();
  constructor(readonly file: StepFile) {
    this.scale = this.lengthUnit();
  }
  get(v: StepValue | undefined, type?: string): StepEntity {
    const e = v && typeof v === 'object' && 'ref' in v ? this.file.entities.get(v.ref) : undefined;
    if (!e || (type && e.type !== type)) throw new StepError('Neplatný odkaz.');
    return e;
  }
  all = (type: string) => [...this.file.entities.values()].filter((e) => e.type === type);
  refs(v: StepValue | undefined): number[] {
    return (Array.isArray(v) ? v : [v]).flatMap((x) =>
      x && typeof x === 'object' && 'ref' in x ? [x.ref] : [],
    );
  }
  private lengthUnit(): number {
    const PREFIX: Record<string, number> = { MILLI: 1, CENTI: 10, DECI: 100, KILO: 1e6 };
    for (const a of this.all('IFCUNITASSIGNMENT'))
      for (const ref of this.refs(a.args[0])) {
        const u = this.file.entities.get(ref);
        if (enumOf(u?.args[1]) !== 'LENGTHUNIT') continue;
        if (u!.type === 'IFCSIUNIT') {
          const prefix = enumOf(u!.args[2]);
          const mm = prefix ? PREFIX[prefix] : 1000;
          if (mm) return mm;
        }
        if (u!.type === 'IFCCONVERSIONBASEDUNIT') {
          const measure = this.get(u!.args[3], 'IFCMEASUREWITHUNIT');
          const base = this.get(measure.args[1], 'IFCSIUNIT');
          const prefix = enumOf(base.args[2]);
          const factor = numberOf(measure.args[0]);
          const mm = prefix ? PREFIX[prefix] : 1000;
          if (factor && mm) return factor * mm;
        }
      }
    throw new IfcError('units');
  }
  /** Bod v mm. */
  point(v: StepValue | undefined): P3 {
    const c = this.get(v, 'IFCCARTESIANPOINT').args[0];
    return this.coords(c);
  }
  coords(c: StepValue | undefined): P3 {
    if (!Array.isArray(c) || c.length < 2 || c.some((x) => typeof x !== 'number'))
      throw new StepError('Neplatný bod.');
    return [0, 1, 2].map((i) => ((c[i] as number | undefined) ?? 0) * this.scale) as P3;
  }
  private direction(v: StepValue | undefined, fallback: P3): P3 {
    if (v === null || v === undefined) return fallback;
    const c = this.get(v, 'IFCDIRECTION').args[0] as number[];
    return unit([c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]);
  }
  axes(v: StepValue | undefined): Mat {
    if (v === null || v === undefined) return UNIT;
    const e = this.get(v);
    if (e.type === 'IFCAXIS2PLACEMENT2D') {
      const x = this.direction(e.args[1], [1, 0, 0]);
      return [x, [-x[1], x[0], 0], [0, 0, 1], this.point(e.args[0])];
    }
    if (e.type !== 'IFCAXIS2PLACEMENT3D') throw new StepError('Neznámé umístění.');
    const z = this.direction(e.args[1], [0, 0, 1]);
    const ref = this.direction(e.args[2], Math.abs(z[0]) > 0.99 ? [0, 0, 1] : [1, 0, 0]);
    const d = dot(ref, z);
    const x = unit(ref.map((c, i) => c - d * z[i]!) as P3);
    return [x, cross(z, x), z, this.point(e.args[0])];
  }
  placement(v: StepValue | undefined, depth = 0): Mat {
    if (v === null || v === undefined) return UNIT;
    const e = this.get(v, 'IFCLOCALPLACEMENT');
    const known = this.placements.get(e.id);
    if (known) return known;
    if (depth > 50) throw new StepError('Umístění se odkazuje v kruhu.');
    const m = times(this.placement(e.args[0], depth + 1), this.axes(e.args[1]));
    this.placements.set(e.id, m);
    return m;
  }
  private representation(product: StepEntity, id: string): StepValue[] {
    if (!product.args[6]) return [];
    return this.refs(this.get(product.args[6]).args[2]).flatMap((ref) => {
      const r = this.file.entities.get(ref);
      return r && r.args[1] === id ? this.refs(r.args[3]).map((x) => ({ ref: x })) : [];
    });
  }
  private curve(v: StepValue): P3[] {
    const e = this.get(v);
    if (e.type === 'IFCPOLYLINE') return this.refs(e.args[0]).map((ref) => this.point({ ref }));
    if (e.type === 'IFCINDEXEDPOLYCURVE') {
      const segments = (e.args[1] as StepValue[] | null) ?? [];
      if (segments.some((s) => (s as { type?: string }).type === 'IFCARCINDEX'))
        throw new StepError('Oblouk.');
      return (this.get(e.args[0]).args[0] as StepValue[]).map((c) => this.coords(c));
    }
    throw new StepError('Nepodporovaná křivka.');
  }
  /** Osa stěny v jejích souřadnicích; null = soubor ji nemá, chyba = není rovná. */
  axis(product: StepEntity): [P3, P3] | null {
    const [item] = this.representation(product, 'Axis');
    if (!item) return null;
    const e = this.get(item);
    if (e.type === 'IFCTRIMMEDCURVE' && this.get(e.args[0]).type === 'IFCLINE') {
      const ends = [e.args[1], e.args[2]].map((t) =>
        (t as StepValue[]).find((x) => x && typeof x === 'object' && 'ref' in x),
      );
      return ends[0] && ends[1] ? [this.point(ends[0]), this.point(ends[1])] : null;
    }
    const points = this.curve(item);
    if (points.length !== 2) throw new StepError('Osa stěny není úsečka.');
    return [points[0]!, points[1]!];
  }
  shape(product: StepEntity): Shape {
    const items = this.representation(product, 'Body');
    if (items.length !== 1) throw new StepError('Tvar není jedno těleso.');
    let e = this.get(items[0]);
    let clipped = false;
    for (let i = 0; /^IFCBOOLEAN(CLIPPING)?RESULT$/.test(e.type) && i < 50; i++) {
      e = this.get(e.args[1]);
      clipped = true;
    }
    if (e.type !== 'IFCEXTRUDEDAREASOLID') throw new StepError('Těleso není tažené.');
    const area = this.get(e.args[0]);
    let points: P3[];
    let round = false;
    if (area.type === 'IFCARBITRARYCLOSEDPROFILEDEF') points = this.curve(area.args[2]!);
    else {
      const m = this.axes(area.args[2]);
      const size = (i: number) => {
        const v = numberOf(area.args[i]);
        if (!v || v <= 0) throw new StepError('Neplatný rozměr.');
        return v * this.scale;
      };
      if (area.type === 'IFCRECTANGLEPROFILEDEF') {
        const [x, y] = [size(3) / 2, size(4) / 2];
        points = (
          [
            [-x, -y, 0],
            [x, -y, 0],
            [x, y, 0],
            [-x, y, 0],
          ] as P3[]
        ).map((q) => apply(m, q));
      } else if (area.type === 'IFCCIRCLEPROFILEDEF') {
        round = true;
        const r = size(3);
        points = Array.from({ length: 24 }, (_, i): P3 => {
          const a = (i * Math.PI) / 12;
          return apply(m, [r * Math.cos(a), r * Math.sin(a), 0]);
        });
      } else throw new StepError('Nepodporovaný profil.');
    }
    if (points.length > 1 && Math.hypot(...points[0]!.map((c, i) => c - points.at(-1)![i]!)) < 0.01)
      points.pop();
    if (points.length < 3) throw new StepError('Neúplný obrys.');
    const m = times(this.placement(product.args[5]), this.axes(e.args[1]));
    const depth = (numberOf(e.args[3]) ?? 0) * this.scale;
    if (!(depth > 0)) throw new StepError('Neplatná délka tažení.');
    const sweep = turn(m, this.direction(e.args[2], [0, 0, 1]));
    const bottom = points.map((q) => apply(m, q));
    const top = bottom.map((q) => q.map((c, i) => c + sweep[i]! * depth) as P3);
    return { bottom, top, sweep, round, clipped };
  }
}
const enumOf = (v: StepValue | undefined) =>
  v && typeof v === 'object' && 'enum' in v ? v.enum : null;
function numberOf(v: StepValue | undefined): number | null {
  if (typeof v === 'number') return v;
  return v && typeof v === 'object' && 'type' in v ? numberOf(v.args[0]) : null;
}
const text = (v: StepValue | undefined) => (typeof v === 'string' ? v : '');
/** Souřadnice bez šumu z násobení matic. */
const mm = (v: number) => Math.round(v * 1000) / 1000 || 0;

export function readIfc(content: string): IfcImport {
  if (content.length > MAX_CHARS) throw new IfcError('size');
  let file: StepFile;
  try {
    file = readStep(content);
  } catch {
    throw new IfcError('format');
  }
  if (!/^IFC(2X3|4)/.test(file.schema)) throw new IfcError('schema');
  const r = new Reader(file);
  const lost = new Map<string, IfcImport['lost'][number]>();
  const lose = (e: Pick<StepEntity, 'type'>, reason: IfcLostReason, count = 1) => {
    const key = e.type + reason;
    const row = lost.get(key) ?? { type: e.type, reason, count: 0 };
    lost.set(key, { ...row, count: row.count + count });
  };
  const attempt = <T>(e: StepEntity, reason: IfcLostReason, run: () => T): T | null => {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof StepError)) throw error;
      lose(e, reason);
      return null;
    }
  };

  // vlastní údaje a sady jiných programů
  const extra = new Map<number, Record<string, unknown>>();
  let foreign = 0;
  for (const rel of r.all('IFCRELDEFINESBYPROPERTIES')) {
    const set = file.entities.get(r.refs(rel.args[5])[0] ?? -1);
    if (set?.type !== 'IFCPROPERTYSET') continue;
    if (set.args[2] !== PSET) {
      if (set.args[2] !== 'Pset_WallCommon') foreign++;
      continue;
    }
    for (const ref of r.refs(set.args[4])) {
      const prop = file.entities.get(ref);
      const v = prop?.args[2] as { args?: StepValue[] } | null | undefined;
      if (prop?.args[0] !== 'Data' || typeof v?.args?.[0] !== 'string') continue;
      try {
        const parsed: unknown = JSON.parse(v.args[0]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          for (const target of r.refs(rel.args[4]))
            extra.set(target, parsed as Record<string, unknown>);
      } catch {
        lose(set, 'invalid');
      }
    }
  }
  if (foreign) lose({ type: 'IFCPROPERTYSET' }, 'properties', foreign);

  const map = (type: string, from: number, to: number) => {
    const out = new Map<number, number>();
    for (const rel of r.all(type)) {
      const [target] = r.refs(rel.args[to]);
      if (target !== undefined) for (const x of r.refs(rel.args[from])) out.set(x, target);
    }
    return out;
  };
  const parentOf = map('IFCRELAGGREGATES', 5, 4);
  const storeyOf = map('IFCRELCONTAINEDINSPATIALSTRUCTURE', 4, 5);
  const wallOf = map('IFCRELVOIDSELEMENT', 5, 4);
  const fillOf = map('IFCRELFILLSELEMENT', 4, 5);
  const openingOfFill = map('IFCRELFILLSELEMENT', 5, 4);
  const layersOf = map('IFCRELASSOCIATESMATERIAL', 4, 5);

  const data: BuildingData = {
    floors: [],
    wallNodes: [],
    walls: [],
    openings: [],
    rooms: [],
    passages: [],
  };
  const used = new Set<Id>();
  const idOf = (e: StepEntity): Id => {
    const id = guidToId(text(e.args[0])) ?? derivedId(`${e.type}:${text(e.args[0])}:${e.id}`);
    // dvě entity se stejným GUID: druhá dostane vlastní
    const free = used.has(id) ? derivedId(`${id}:${e.id}`) : id;
    used.add(free);
    return free;
  };
  const base = { origin: 'auto', locked: false } as const;
  const proposal = { confidence: null, reason: 'IFC', review: 'pending' } as const;
  /** Entita podle schématu projektu; nevhodné vlastní údaje se vynechají. */
  const accept = <T>(
    e: StepEntity,
    schema: z.ZodType,
    entity: object,
    own: Record<string, unknown>,
  ): T | null => {
    const clean = (o: object) =>
      Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    for (const candidate of [{ ...clean(own), ...clean(entity) }, clean(entity)]) {
      const result = schema.safeParse(candidate);
      if (result.success) return result.data as T;
    }
    lose(e, 'invalid');
    return null;
  };
  const pick = (own: Record<string, unknown> | undefined, keys: readonly string[]) =>
    Object.fromEntries(keys.flatMap((k) => (own?.[k] == null ? [] : [[k, own[k]]])));

  // ---- podlaží
  interface Storey {
    floor: Floor;
    /** Ze souřadnic souboru do podlaží. */
    local: (v: P3) => P3;
    base: number;
  }
  const storeys = new Map<number, Storey>();
  for (const e of r.all('IFCBUILDINGSTOREY')) {
    const m = attempt(e, 'shape', () => r.placement(e.args[5]));
    if (!m) continue;
    const back = inverse(m);
    const elevation = numberOf(e.args[9]);
    const own = extra.get(e.id);
    const floor = accept<Floor>(
      e,
      floorSchema,
      {
        ...base,
        id: idOf(e),
        name: text(e.args[2]) || text(e.args[7]),
        elevationMm: mm(elevation === null ? m[3][2] : elevation * r.scale),
        clearHeightMm: typeof own?.['clearHeightMm'] === 'number' ? own['clearHeightMm'] : 1,
        underlay: null,
        placement: {
          offsetMm: { x: mm(m[3][0]), y: mm(-m[3][1]) },
          rotationDeg: mm((-Math.atan2(m[0][1], m[0][0]) * 180) / Math.PI),
        },
      },
      pick(own, ['conduitLayers']),
    );
    if (!floor) continue;
    storeys.set(e.id, {
      floor,
      local: (v) => {
        const [x, y, z] = apply(back, v);
        return [x, -y, z];
      },
      base: floor.conduitLayers?.floor.thicknessMm ?? 0,
    });
    data.floors.push(floor);
  }
  if (!data.floors.length) throw new IfcError('empty');
  data.floors.sort((a, b) => a.elevationMm - b.elevationMm);

  const storeyFor = (e: StepEntity): Storey | null => {
    for (
      let id = storeyOf.get(e.id) ?? parentOf.get(e.id), i = 0;
      id !== undefined && i < 20;
      i++
    ) {
      const found = storeys.get(id);
      if (found) return found;
      id = storeyOf.get(id) ?? parentOf.get(id);
    }
    lose(e, 'noStorey');
    return null;
  };
  const done = new Set<number>();

  // ---- stěny
  const nodes = new Map<Id, WallNode>();
  const nodeAt = (floorId: Id, x: number, y: number, wanted: unknown, key: string): Id => {
    const near = (n: WallNode | undefined) =>
      !!n && n.floorId === floorId && Math.hypot(n.x - x, n.y - y) <= 1;
    if (typeof wanted === 'string' && near(nodes.get(wanted as Id))) return wanted as Id;
    for (const n of nodes.values()) if (near(n)) return n.id;
    const free = wallNodeSchema.shape.id.safeParse(wanted).success && !used.has(wanted as Id);
    const id = free ? (wanted as Id) : derivedId(key);
    used.add(id);
    nodes.set(id, { ...base, id, floorId, x: mm(x), y: mm(y) });
    return id;
  };
  interface HostWall {
    wall: Wall;
    storey: Storey;
    a: P2;
    u: P2;
    length: number;
  }
  const hosts = new Map<number, HostWall>();
  const TYPES = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE'];
  for (const e of TYPES.flatMap(r.all)) {
    done.add(e.id);
    const storey = storeyFor(e);
    if (!storey) continue;
    const found = attempt(e, 'shape', () => {
      const s = r.shape(e);
      if (Math.abs(Math.abs(s.sweep[2]) - 1) > 1e-3) throw new StepError('Stěna není svislá.');
      const m = r.placement(e.args[5]);
      const axis = r.axis(e)?.map((q) => storey.local(apply(m, q)));
      return { s, axis };
    });
    if (!found) continue;
    if (found.s.clipped) lose(e, 'clipped');
    const all = [...found.s.bottom, ...found.s.top].map(storey.local);
    const outline = found.s.bottom.map(storey.local);
    let ends = found.axis;
    if (!ends || Math.hypot(ends[1]![0] - ends[0]![0], ends[1]![1] - ends[0]![1]) < 1) {
      // bez osy: směr nejdelší hrany obrysu
      ends = outline
        .map((q, i) => [q, outline[(i + 1) % outline.length]!])
        .sort(
          ([a, b], [c, d]) =>
            Math.hypot(d![0] - c![0], d![1] - c![1]) - Math.hypot(b![0] - a![0], b![1] - a![1]),
        )[0]!;
    }
    const [from, to] = ends as [P3, P3];
    const full = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const u: P2 = [(to[0] - from[0]) / full, (to[1] - from[1]) / full];
    const along = range(outline.map((q) => (q[0] - from[0]) * u[0] + (q[1] - from[1]) * u[1]));
    // osa souboru může ležet na líci, uzly projektu jsou uprostřed tloušťky
    const side = range(outline.map((q) => (q[1] - from[1]) * u[0] - (q[0] - from[0]) * u[1]));
    const [s0, s1] = found.axis ? [0, full] : [along.lo, along.hi];
    const end = (s: number): P2 => [
      from[0] + u[0] * s - u[1] * side.mid,
      from[1] + u[1] * s + u[0] * side.mid,
    ];
    const [a, b] = [end(s0), end(s1)];
    const id = idOf(e);
    const own = extra.get(e.id);
    const floorId = storey.floor.id;
    const startNode = nodeAt(floorId, ...a, own?.['startNode'], `${id}:start`);
    const endNode = nodeAt(floorId, ...b, own?.['endNode'], `${id}:end`);
    if (startNode === endNode) {
      lose(e, 'invalid');
      continue;
    }
    const thicknessMm = mm(side.size);
    const layers = materialLayers(r, layersOf.get(e.id), thicknessMm);
    const wall = accept<Wall>(
      e,
      wallSchema,
      {
        ...base,
        ...proposal,
        id,
        floorId,
        startNode,
        endNode,
        thicknessMm,
        heightMm: mm(range(all.map((q) => q[2])).size),
        type: ['exterior', 'loadBearing', 'partition', 'drywall'].includes(own?.['type'] as string)
          ? own!['type']
          : wallType(r, e),
        layers,
      },
      pick(own, ['masonry', 'horizontalDepthMm']),
    );
    if (!wall) continue;
    data.walls.push(wall);
    hosts.set(e.id, { wall, storey, a, u, length: s1 - s0 });
  }
  const connected = new Set(data.walls.flatMap((w) => [w.startNode, w.endNode]));
  data.wallNodes = [...nodes.values()].filter((n) => connected.has(n.id));

  // ---- otvory a jejich výplně
  for (const e of [...r.all('IFCOPENINGELEMENT'), ...r.all('IFCOPENINGSTANDARDCASE')]) {
    done.add(e.id);
    const fill = file.entities.get(fillOf.get(e.id) ?? -1);
    const host = hosts.get(wallOf.get(e.id) ?? -1);
    if (!host) {
      lose(e, 'noWall');
      continue;
    }
    const s = attempt(e, 'shape', () => r.shape(e));
    if (!s) continue;
    if (fill) done.add(fill.id);
    const all = [...s.bottom, ...s.top].map(host.storey.local);
    const { a, u } = host;
    const along = range(all.map((q) => (q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1]));
    const z = range(all.map((q) => q[2]));
    const own = extra.get(e.id);
    const level = typeof own?.['levelMm'] === 'number' ? own['levelMm'] : 0;
    const sillMm = Math.max(0, mm(z.lo - level));
    const kind =
      fill?.type === 'IFCWINDOW' ? 'window' : fill?.type === 'IFCDOOR' ? 'door' : 'passage';
    const known = openingSchema.shape.kind.safeParse(own?.['kind']);
    const actual = known.success ? known.data : kind;
    const opening = accept<Opening>(
      e,
      openingSchema,
      {
        ...base,
        ...proposal,
        id: idOf(e),
        wallId: host.wall.id,
        kind: actual,
        offsetMm: mm(along.mid),
        widthMm: mm(along.size),
        heightMm: mm(z.hi - level - sillMm),
        sillMm,
        swing: known.success
          ? (own!['swing'] ?? null)
          : hasLeafSide(actual)
            ? { hinge: 'start', side: 'left' }
            : null,
        panels: known.success ? (own!['panels'] ?? null) : null,
        code: text(e.args[2]) && known.success ? text(e.args[2]) : null,
        blindCode: typeof own?.['blindCode'] === 'string' ? own['blindCode'] : null,
      },
      pick(own, ['doorSize', 'floorRoomId']),
    );
    if (!opening) continue;
    if (opening.offsetMm < 0 || opening.offsetMm > host.length + 1) {
      lose(e, 'noWall');
      continue;
    }
    if (!known.success && actual === 'door') lose(fill!, 'swing');
    data.openings.push(opening);
  }

  // ---- místnosti
  for (const e of r.all('IFCSPACE')) {
    done.add(e.id);
    const storey = storeyFor(e);
    if (!storey) continue;
    const own = extra.get(e.id);
    const s = e.args[6] ? attempt(e, 'shape', () => r.shape(e)) : null;
    const polygon = s?.bottom.map(storey.local).map(([x, y]) => ({ x: mm(x), y: mm(y) }));
    const kept = roomSchema.shape.boundary.safeParse(own?.['boundary']);
    // semínko platí, dokud leží v místnosti ze souboru; jinak platí obrys
    const boundary =
      kept.success &&
      kept.data.kind === 'auto' &&
      (!polygon || pointInPolygon(kept.data.seed, polygon))
        ? kept.data
        : polygon
          ? { kind: 'manual', polygon }
          : kept.data;
    if (!boundary) {
      if (!e.args[6]) lose(e, 'shape');
      continue;
    }
    const z = s && range([...s.bottom, ...s.top].map((q) => q[2]));
    const room = accept<Room>(
      e,
      roomSchema,
      {
        ...base,
        ...proposal,
        id: idOf(e),
        floorId: storey.floor.id,
        boundary,
        number: text(e.args[2]),
        name: text(e.args[7]),
        type: roomSchema.shape.type.safeParse(own?.['type']).data ?? 'room',
        clearHeightMm: z ? mm(z.size) : own?.['clearHeightMm'],
        areaTableM2: typeof own?.['areaTableM2'] === 'number' ? own['areaTableM2'] : null,
      },
      pick(own, ['floorBuildUpMm', 'ceilingBuildUpMm', 'lighting', 'finish', 'heat']),
    );
    if (room) data.rooms.push(room);
  }

  // ---- prostupy
  for (const e of r.all('IFCBUILDINGELEMENTPROXY')) {
    if (enumOf(e.args[8]) !== 'PROVISIONFORVOID') continue;
    done.add(e.id);
    const storey = storeyFor(e);
    const s = storey && attempt(e, 'shape', () => r.shape(e));
    if (!storey || !s) continue;
    const all = [...s.bottom, ...s.top].map(storey.local);
    const [x, y, z] = [0, 1, 2].map((i) => range(all.map((q) => q[i]!)));
    const slab = Math.abs(s.sweep[2]) > 0.999;
    if (!slab && Math.abs(s.sweep[2]) > 0.001) {
      lose(e, 'shape');
      continue;
    }
    const widthMm = slab
      ? x!.size
      : range(s.bottom.map((q) => q[0] * s.sweep[1] - q[1] * s.sweep[0])).size;
    const passage = accept<Passage>(
      e,
      passageSchema,
      {
        ...base,
        id: idOf(e),
        name: text(e.args[2]),
        floorId: storey.floor.id,
        x: mm(x!.mid),
        y: mm(y!.mid),
        zMm: slab ? null : mm(z!.mid),
        shape: s.round ? 'round' : 'rect',
        widthMm: mm(widthMm),
        heightMm: mm(s.round ? widthMm : slab ? y!.size : z!.size),
        approval: null,
      },
      {},
    );
    if (passage) data.passages.push(passage);
  }

  // ---- co se nepřeneslo
  for (const id of new Set([...storeyOf.keys(), ...parentOf.keys(), ...openingOfFill.keys()])) {
    const e = file.entities.get(id);
    if (!e || done.has(id) || /^IFC(SITE|BUILDING|BUILDINGSTOREY|PROJECT)$/.test(e.type)) continue;
    // desky dopočítá model stavby z podlaží
    if (extra.get(id)?.['computed'] !== true) lose(e, 'entity');
  }
  data.floors.forEach((f, i) => {
    if (f.clearHeightMm > 1) return;
    const above = data.floors[i + 1];
    const walls = data.walls.filter((w) => w.floorId === f.id).map((w) => w.heightMm);
    f.clearHeightMm = walls.length
      ? Math.max(...walls)
      : above
        ? Math.max(1, above.elevationMm - f.elevationMm)
        : 1;
    lose({ type: 'IFCBUILDINGSTOREY' }, 'height');
  });
  const far = data.wallNodes.filter((n) => Math.hypot(n.x, n.y) > 1e7).length;
  if (far) lose({ type: 'IFCWALL' }, 'far', far);
  return {
    schema: file.schema,
    data,
    lost: [...lost.values()].sort((a, b) => a.type.localeCompare(b.type)),
  };
}

/** Vrstvy jen když dají tloušťku stěny. */
function materialLayers(r: Reader, ref: number | undefined, thicknessMm: number): Wall['layers'] {
  let e = r.file.entities.get(ref ?? -1);
  if (e?.type === 'IFCMATERIALLAYERSETUSAGE') e = r.file.entities.get(r.refs(e.args[0])[0] ?? -1);
  if (e?.type !== 'IFCMATERIALLAYERSET') return [];
  const layers = r.refs(e.args[0]).map((x) => {
    const layer = r.file.entities.get(x);
    const material = r.file.entities.get(r.refs(layer?.args[0])[0] ?? -1);
    return {
      material: text(material?.args[0]),
      thicknessMm: mm((numberOf(layer?.args[1]) ?? 0) * r.scale),
    };
  });
  const sum = layers.reduce((s, l) => s + l.thicknessMm, 0);
  return layers.every((l) => l.thicknessMm > 0) && Math.abs(sum - thicknessMm) <= 1 ? layers : [];
}

function wallType(r: Reader, wall: StepEntity): Wall['type'] {
  for (const rel of r.all('IFCRELDEFINESBYPROPERTIES')) {
    if (!r.refs(rel.args[4]).includes(wall.id)) continue;
    const set = r.file.entities.get(r.refs(rel.args[5])[0] ?? -1);
    if (set?.type !== 'IFCPROPERTYSET' || set.args[2] !== 'Pset_WallCommon') continue;
    const flags = Object.fromEntries(
      r.refs(set.args[4]).map((x) => {
        const prop = r.file.entities.get(x);
        const v = prop?.args[2] as { args?: StepValue[] } | null | undefined;
        return [text(prop?.args[0]), enumOf(v?.args?.[0]) === 'T'];
      }),
    );
    if (flags['IsExternal']) return 'exterior';
    if (flags['LoadBearing']) return 'loadBearing';
  }
  return 'partition';
}
