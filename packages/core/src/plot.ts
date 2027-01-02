import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Project } from './model';

/**
 * Pozemek a okolí domu. Souřadnice jsou v mm projektu, výšky vůči ±0. Kde výška chybí, zůstane
 * prázdná: terén se mezi zadanými body dopočítá, mimo ně se nic nevymýšlí.
 */
const key = z.string().min(1).max(80);
const text = z.string().trim().min(1).max(120);
const coord = z.number().min(-1e7).max(1e7);
const point = z.strictObject({ x: coord, y: coord });
const spot = z.strictObject({ x: coord, y: coord, zMm: coord });
export const TERRAIN_STATES = ['existing', 'designed'] as const;
export type TerrainState = (typeof TERRAIN_STATES)[number];
export const PLOT_AREAS = ['drive', 'path', 'terrace', 'lawn', 'planting', 'pool'] as const;
export const PLOT_OBJECTS = ['building', 'wall', 'fence', 'hedge', 'tree'] as const;

const schemas = {
  points: z.strictObject({ id: key, state: z.enum(TERRAIN_STATES), ...spot.shape }),
  breaks: z.strictObject({
    id: key,
    name: text,
    state: z.enum(TERRAIN_STATES),
    points: z.array(spot).min(2).max(500),
  }),
  areas: z.strictObject({
    id: key,
    name: text,
    kind: z.enum(PLOT_AREAS),
    polygon: z.array(point).min(3).max(500),
    /** Vyříznout z terénu, třeba bazén. */
    cut: z.boolean(),
    layers: z
      .array(z.strictObject({ name: text, thicknessMm: z.number().positive().max(5000) }))
      .max(20),
    /** Výrobek povrchu; jen s ním jde plocha a její vrstvy do nákupu. */
    product: text.optional(),
  }),
  profiles: z.strictObject({
    id: key,
    name: text,
    /** Konec trasy navazuje na práh dveří nebo vrat. */
    toOpeningId: z.string().max(40).optional(),
    points: z.array(spot).min(2).max(200),
  }),
  objects: z.strictObject({
    id: key,
    name: text,
    kind: z.enum(PLOT_OBJECTS),
    /** Půdorys budovy, osa plotu nebo zdi, střed stromu. */
    points: z.array(point).min(1).max(500),
    /** Tloušťka zdi nebo průměr koruny. */
    widthMm: z.number().positive().max(100_000),
    heightMm: z.number().positive().max(200_000),
    /** Pata vůči ±0; bez ní se vezme z terénu. */
    baseMm: coord.nullable(),
    shadow: z.boolean(),
    product: text.optional(),
  }),
} as const;
export const PLOT_LISTS = ['points', 'breaks', 'areas', 'profiles', 'objects'] as const;
export type PlotList = (typeof PLOT_LISTS)[number];
export type PlotRow<K extends PlotList> = z.infer<(typeof schemas)[K]>;
export type PlotArea = PlotRow<'areas'>;
export type PlotObject = PlotRow<'objects'>;
export type PlotProfile = PlotRow<'profiles'>;

const unique = (r: { id: string }[]) => new Set(r.map((x) => x.id)).size === r.length;
export const plotSchema = z.strictObject({
  boundary: z.array(point).max(1000),
  points: z.array(schemas.points).max(5000).refine(unique),
  breaks: z.array(schemas.breaks).max(500).refine(unique),
  areas: z.array(schemas.areas).max(500).refine(unique),
  profiles: z.array(schemas.profiles).max(200).refine(unique),
  objects: z.array(schemas.objects).max(500).refine(unique),
});
export type Plot = z.infer<typeof plotSchema>;
export const emptyPlot = (): Plot => ({
  ...{ boundary: [], points: [], breaks: [], areas: [], profiles: [], objects: [] },
});
/** Poloha počátku projektu v S-JTSK (m) a pravý azimut horního okraje výkresu, 0 = sever. */
export const georefSchema = z.strictObject({
  y: z.number().min(400_000).max(910_000),
  x: z.number().min(930_000).max(1_235_000),
  topAzimuthDeg: z.number().min(0).max(360),
});
export type Georef = z.infer<typeof georefSchema>;
function tidy(d: Project) {
  if (d.plot && Object.values(d.plot).every((x) => !x.length)) delete d.plot;
}
const minPoints = { building: 3, wall: 2, fence: 2, hedge: 2, tree: 1 } as const;

export const setPlotBoundary = defineCommand<{ boundary: Plot['boundary'] }>(
  'plot.setBoundary',
  (d, { boundary }) => {
    if (boundary.length && boundary.length < 3)
      throw new CommandError('Hranice pozemku potřebuje aspoň tři body.');
    (d.plot ??= emptyPlot()).boundary = boundary;
    tidy(d);
  },
  z.strictObject({ boundary: z.array(point).max(1000) }),
);
const save = z.discriminatedUnion('list', [
  z.strictObject({ list: z.literal('points'), row: schemas.points }),
  z.strictObject({ list: z.literal('breaks'), row: schemas.breaks }),
  z.strictObject({ list: z.literal('areas'), row: schemas.areas }),
  z.strictObject({ list: z.literal('profiles'), row: schemas.profiles }),
  z.strictObject({ list: z.literal('objects'), row: schemas.objects }),
]);
/** Přidá nebo nahradí bod, hranu, plochu, trasu či objekt pozemku. */
export const savePlotRow = defineCommand<z.infer<typeof save>>(
  'plot.save',
  (d, { list, row }) => {
    if (list === 'objects' && row.points.length < minPoints[row.kind])
      throw new CommandError('Objekt nemá dost bodů. Budova potřebuje tři, plot a zeď dva.');
    if (list === 'profiles' && row.toOpeningId && !(row.toOpeningId in d.openings))
      throw new CommandError('Dveře nebo vrata na konci trasy už v projektu nejsou.');
    const rows = (d.plot ??= emptyPlot())[list] as { id: string }[];
    const i = rows.findIndex((r) => r.id === row.id);
    if (i < 0) rows.push(row);
    else rows[i] = row;
  },
  save,
);
export const removePlotRow = defineCommand<{ list: PlotList; id: string }>(
  'plot.remove',
  (d, { list, id }) => {
    const rows = d.plot?.[list] as { id: string }[] | undefined;
    const i = rows?.findIndex((r) => r.id === id) ?? -1;
    if (i < 0) throw new CommandError('Prvek pozemku už neexistuje.');
    rows!.splice(i, 1);
    tidy(d);
  },
  z.strictObject({ list: z.enum(PLOT_LISTS), id: key }),
);
