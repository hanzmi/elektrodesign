import { z } from 'zod';
import { type Draft } from 'immer';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { Project, Wall, WallLayer } from './model';

/**
 * Skladby konstrukcí projektu: z knihovny výrobce nebo z projektu. Aplikace žádnou skladbu
 * nenabízí sama. Stěna a střecha si vrstvy opíšou (nesou je i bez skladby), podlaha a strop na
 * skladbu odkazují.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const key = z.string().trim().min(1).max(80);

export const CONSTRUCTION_KINDS = ['wall', 'floor', 'ceiling', 'roof'] as const;
export type ConstructionKind = (typeof CONSTRUCTION_KINDS)[number];

/** Druh materiálu: určuje jen barvu a šrafu v řezu. */
export const LAYER_LOOKS = [
  'masonry',
  'concrete',
  'insulation',
  'wood',
  'board',
  'plaster',
  'screed',
  'tile',
  'membrane',
  'metal',
  'air',
  'gravel',
  'other',
] as const;
export type LayerLook = (typeof LAYER_LOOKS)[number];

export const constructionLayerSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** 0 = nátěr, kotvení, lepidlo a jiná vrstva bez tloušťky; v řezu ani ve výkazu není. */
  thicknessMm: z.number().min(0).max(5000),
  look: z.enum(LAYER_LOOKS),
  /** Vrstva mezi krokvemi; její tloušťka se ke střeše nepřičítá. */
  between: z.literal(true).optional(),
});
export type ConstructionLayer = z.infer<typeof constructionLayerSchema>;

export const constructionSchema = z.strictObject({
  /** Stálé označení, například `dek-4438`. */
  id: key,
  name: z.string().trim().min(1).max(200),
  kind: z.enum(CONSTRUCTION_KINDS),
  /** Od interiéru ven: stěna zevnitř, podlaha od nášlapu dolů, strop a střecha od podhledu nahoru. */
  layers: z.array(constructionLayerSchema).min(1).max(40),
  source: z
    .strictObject({
      /** Odkud skladba je, například „Stavební knihovna DEK“. */
      name: z.string().trim().min(1).max(200),
      url: z
        .url({ protocol: /^https$/ })
        .max(500)
        .optional(),
      /** Den opsání, RRRR-MM-DD. */
      date: z.iso.date().optional(),
    })
    .optional(),
});
export type Construction = z.infer<typeof constructionSchema>;

/** Role skladby na stěně: celá stěna, nebo přidaná k jádru zevnitř či zvenku. */
export const wallBuildUpSchema = z.strictObject({
  /** Stěna před přiřazením; odebráním skladeb se vrátí. */
  before: z.strictObject({
    thicknessMm: z.number().positive(),
    layers: z.array(z.strictObject({ material: z.string(), thicknessMm: z.number().positive() })),
  }),
  whole: key.optional(),
  inside: key.optional(),
  outside: key.optional(),
});
export type WallBuildUp = z.infer<typeof wallBuildUpSchema>;
export const surfaceBuildUpSchema = z.strictObject({
  floor: key.optional(),
  ceiling: key.optional(),
});
export type SurfaceBuildUp = z.infer<typeof surfaceBuildUpSchema>;

const WORDS: [LayerLook, RegExp][] = [
  ['air', /vzduch|větran|mezera/],
  ['insulation', /izola|eps|xps|polystyr|vat[ay]|vln|pir\b|puren|isover|steico|foukan/],
  ['plaster', /omít|stěrk|štuk|lepic|tmel/],
  ['membrane', /fóli|pás\b|hydroiz|paroz|membrán|asfalt/],
  ['tile', /dlažb|obklad|keramická d/],
  ['wood', /dřev|krokv|lať|latě|trám|palub|vlys|parket/],
  ['board', /desk|osb|sádrok|laminát|vinyl|cetris|fermacell/],
  ['gravel', /štěrk|písek|násyp|kamen/],
  ['screed', /potěr|mazanin|anhydrit/],
  ['concrete', /beton|deska žb|železob/],
  ['metal', /plech|ocel|hliník|profil/],
  ['masonry', /zdiv|cihl|tvárn|porotherm|ytong|heluz|porfix|vápenop/],
];
/** Druh materiálu podle názvu; pro vrstvy zadané mimo skladby. */
export function guessLook(name: string): LayerLook {
  const text = name.toLowerCase();
  return WORDS.find(([, re]) => re.test(text))?.[0] ?? 'other';
}
/** Druh materiálu vrstvy podle skladeb projektu, jinak podle názvu. */
export function layerLooks(p: Pick<Project, 'constructions'>): (name: string) => LayerLook {
  const known = new Map(
    (p.constructions ?? []).flatMap((c) => c.layers.map((l) => [l.name, l.look] as const)),
  );
  return (name) => known.get(name) ?? guessLook(name);
}

export const constructionMm = (c: Pick<Construction, 'layers'>) =>
  c.layers.reduce((s, l) => s + (l.between ? 0 : l.thicknessMm), 0);

type Source = Project | Draft<Project>;
const find = (p: Source, key: string | undefined) =>
  key === undefined ? undefined : p.constructions?.find((c) => c.id === key);
/** Skladba podlahy nebo stropu: vlastní místnosti, jinak podlaží. */
export function surfaceConstruction(
  p: Source,
  floorId: Id,
  surface: 'floor' | 'ceiling',
  roomId?: Id,
): Construction | null {
  const own = roomId && p.rooms[roomId]?.constructions?.[surface];
  return find(p, own || p.floors[floorId]?.constructions?.[surface]) ?? null;
}

const solid = (c: Construction | undefined): WallLayer[] =>
  (c?.layers ?? [])
    .filter((l) => l.thicknessMm > 0)
    .map((l) => ({ material: l.name, thicknessMm: l.thicknessMm }));
/** Vrstvy stěny z přiřazených skladeb a z jádra, které stěna měla předtím. */
export function builtWallLayers(p: Source, w: Pick<Wall, 'masonry'>, b: WallBuildUp): WallLayer[] {
  if (b.whole) return solid(find(p, b.whole));
  const depth = w.masonry?.depth ?? 0;
  const core = b.before.layers.length
    ? b.before.layers.map((l) => ({ ...l }))
    : [
        {
          material: w.masonry?.name || 'Zdivo',
          // nakreslená tloušťka už může zahrnovat zateplení, jádro je pak jen tvárnice
          thicknessMm: depth > 0 && depth < b.before.thicknessMm ? depth : b.before.thicknessMm,
        },
      ];
  return [...solid(find(p, b.inside)), ...core, ...solid(find(p, b.outside))];
}
const total = (layers: readonly WallLayer[]) => layers.reduce((s, l) => s + l.thicknessMm, 0);
/** Součet vrstev se smí od nakreslené tloušťky lišit nejvýš o tolik, mm. */
export const THICKNESS_TOLERANCE_MM = 0.5;
const fits = (a: number, b: number) => Math.abs(a - b) <= THICKNESS_TOLERANCE_MM;

/** Skladba střechy shora dolů, jak ji nese střecha. */
const roofLayers = (c: Construction) =>
  c.layers
    .filter((l) => l.thicknessMm > 0)
    .map((l) => ({
      name: l.name,
      thicknessMm: l.thicknessMm,
      ...(l.between && { between: true as const }),
    }))
    .reverse();

/** Kde je skladba použitá. */
export function constructionUse(p: Source, key: string) {
  const uses = (x: SurfaceBuildUp | undefined) => x?.floor === key || x?.ceiling === key;
  return {
    walls: Object.values(p.walls)
      .filter(
        (w) => w.buildUp && [w.buildUp.whole, w.buildUp.inside, w.buildUp.outside].includes(key),
      )
      .map((w) => w.id),
    floors: Object.values(p.floors)
      .filter((f) => uses(f.constructions))
      .map((f) => f.id),
    rooms: Object.values(p.rooms)
      .filter((r) => uses(r.constructions))
      .map((r) => r.id),
    roofs: (p.roofs ?? []).filter((r) => r.constructionId === key).map((r) => r.id),
  };
}
/** Stěny, které ještě mají vrstvy ze starší podoby skladby. */
export const outdatedWalls = (p: Project): Id[] =>
  Object.values(p.walls)
    .filter(
      (w) =>
        w.buildUp && JSON.stringify(builtWallLayers(p, w, w.buildUp)) !== JSON.stringify(w.layers),
    )
    .map((w) => w.id);

const saveInput = constructionSchema.extend({
  layers: z
    .array(
      constructionLayerSchema.extend({
        look: z.enum(LAYER_LOOKS).optional(),
        /** Návrhová vodivost z podkladu, W/mK; uloží se k materiálům, pokud tam ještě není. */
        lambda: z.number().positive().max(500).optional(),
      }),
    )
    .min(1)
    .max(40),
});
export type ConstructionInput = z.infer<typeof saveInput>;
/**
 * Uloží skladbu a propíše ji tam, kde už je: střechy vždy, stěny jen při stejné tloušťce.
 * Zamčené stěny zůstanou, `outdatedWalls` je vypíše.
 */
export const saveConstruction = defineCommand<ConstructionInput>(
  'construction.save',
  (d, payload) => {
    const parsed = saveInput.safeParse(payload);
    if (!parsed.success) throw new CommandError('Zkontrolujte název, zdroj a vrstvy skladby.');
    const { layers, ...rest } = parsed.data;
    const list = (d.constructions ??= []);
    const at = list.findIndex((c) => c.id === rest.id);
    const old = list[at];
    if (old && old.kind !== rest.kind) {
      const use = constructionUse(d, rest.id);
      if (Object.values(use).some((x) => x.length))
        throw new CommandError('Použité skladbě nejde změnit druh konstrukce.');
    }
    const next: Construction = {
      ...rest,
      layers: layers.map(({ lambda: _, look, ...l }) => ({
        ...l,
        look: look ?? guessLook(l.name),
      })),
    };
    if (next.kind !== 'roof' && next.layers.some((l) => l.between))
      throw new CommandError('Vrstva mezi krokvemi patří jen do skladby střechy.');
    if (at < 0) list.push(next);
    else list[at] = next;
    for (const l of layers) {
      if (l.lambda === undefined || d.heat?.materials?.[l.name]) continue;
      ((d.heat ??= {}).materials ??= {})[l.name] = {
        lambda: l.lambda,
        source: [rest.source?.name, rest.name].filter(Boolean).join(', '),
      };
    }
    for (const w of Object.values(d.walls)) {
      if (!w.buildUp || w.locked) continue;
      const own = builtWallLayers(d, w, w.buildUp);
      if (fits(total(own), w.thicknessMm)) w.layers = own;
    }
    for (const r of d.roofs ?? []) if (r.constructionId === next.id) r.layers = roofLayers(next);
  },
  saveInput,
);

export const removeConstruction = defineCommand<{ id: string }>(
  'construction.remove',
  (d, payload) => {
    if (!find(d, payload.id)) throw new CommandError('Skladba v projektu není.');
    if (Object.values(constructionUse(d, payload.id)).some((x) => x.length))
      throw new CommandError('Skladba je použitá. Nejdřív ji odeberte z konstrukcí.');
    d.constructions = d.constructions!.filter((c) => c.id !== payload.id);
    if (!d.constructions.length) delete d.constructions;
  },
  z.strictObject({ id: key }),
);

const ids = z.array(id).min(1).max(2000);
const assignInput = z.strictObject({
  /** null skladbu odebere. */
  constructionId: key.nullable(),
  target: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('walls'),
      ids,
      /** whole = celá stěna, inside a outside = vrstvy přidané k jádru. */
      role: z.enum(['whole', 'inside', 'outside']),
    }),
    z.strictObject({ kind: z.literal('floors'), ids, surface: z.enum(['floor', 'ceiling']) }),
    z.strictObject({ kind: z.literal('rooms'), ids, surface: z.enum(['floor', 'ceiling']) }),
    z.strictObject({ kind: z.literal('roofs'), ids }),
  ]),
  /** Upravit tloušťku na výkresu podle skladby. Stěna se rozšíří na obě strany od osy. */
  resize: z.boolean().optional(),
});
export type AssignConstruction = z.infer<typeof assignInput>;
/** Přiřadí skladbu stěnám, podlažím, místnostem nebo střechám jedním krokem. */
export const assignConstruction = defineCommand<AssignConstruction>(
  'construction.assign',
  (d, { constructionId, target, resize }, ctx) => {
    const c = find(d, constructionId ?? undefined);
    if (constructionId && !c) throw new CommandError('Skladba v projektu není.');
    const wanted = { walls: 'wall', roofs: 'roof', floors: '', rooms: '' }[target.kind];
    if (c && c.kind !== (wanted || ('surface' in target && target.surface)))
      throw new CommandError('Skladba je pro jiný druh konstrukce.');
    const check = (e: { locked: boolean } | undefined) => {
      if (!e) throw new CommandError('Konstrukce už v projektu není.');
      if (e.locked && ctx.actor !== 'user') throw new CommandError('Prvek je zamčený.');
    };
    if (target.kind === 'walls')
      for (const wallId of target.ids) {
        const w = d.walls[wallId];
        check(w);
        const next: WallBuildUp = {
          ...(w!.buildUp ?? {
            before: {
              thicknessMm: w!.thicknessMm,
              layers: w!.layers.map((l) => ({ ...l })),
            },
          }),
        };
        // celá skladba a přidané vrstvy se vylučují
        if (target.role === 'whole') {
          delete next.inside;
          delete next.outside;
        } else delete next.whole;
        if (c) next[target.role] = c.id;
        else delete next[target.role];
        if (!next.whole && !next.inside && !next.outside) {
          w!.layers = next.before.layers.map((l) => ({ ...l }));
          w!.thicknessMm = next.before.thicknessMm;
          delete w!.buildUp;
        } else {
          const layers = builtWallLayers(d, w!, next);
          const mm = total(layers);
          if (!mm) throw new CommandError('Skladba nemá žádnou vrstvu s tloušťkou.');
          if (!fits(mm, w!.thicknessMm)) {
            if (!resize)
              throw new CommandError(
                `Skladba má ${Math.round(mm * 10) / 10} mm, stěna na výkresu ${Math.round(w!.thicknessMm * 10) / 10} mm. Upravte vrstvu, nebo povolte změnu tloušťky.`,
              );
            w!.thicknessMm = mm;
          }
          w!.layers = layers;
          w!.buildUp = next;
        }
        if (ctx.actor === 'user') {
          w!.origin = 'manual';
          if (w!.review === 'pending') w!.review = 'accepted';
        }
      }
    else if (target.kind === 'roofs')
      for (const roofId of target.ids) {
        const r = d.roofs?.find((x) => x.id === roofId);
        if (!r) throw new CommandError('Část střechy neexistuje.');
        if (c) {
          r.layers = roofLayers(c);
          r.constructionId = c.id;
        } else if (r.constructionId) {
          r.layers = [];
          delete r.constructionId;
        }
      }
    else
      for (const e of target.ids) {
        const host = target.kind === 'floors' ? d.floors[e] : d.rooms[e];
        check(host);
        const next = { ...host!.constructions };
        if (c) next[target.surface] = c.id;
        else delete next[target.surface];
        if (Object.keys(next).length) host!.constructions = next;
        else delete host!.constructions;
        if (!c || !resize) continue;
        const mm = constructionMm(c);
        if (target.kind === 'rooms')
          d.rooms[e]![target.surface === 'floor' ? 'floorBuildUpMm' : 'ceilingBuildUpMm'] = mm;
        else {
          const level = (d.floors[e]!.conduitLayers ??= {
            floor: { thicknessMm: 0, depthMm: 0 },
            ceiling: { thicknessMm: 0, depthMm: 0 },
          });
          const own = level[target.surface];
          own.thicknessMm = mm;
          own.depthMm = Math.min(own.depthMm, mm);
        }
      }
  },
  assignInput,
);
