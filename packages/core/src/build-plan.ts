import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Project } from './model';

/**
 * Postup stavby: kroky, části domu a konkrétní prvky v nich. Termíny a stav drží etapy harmonogramu,
 * krok na ně jen odkazuje. Přehrávání nic neukládá, tady je jen to, co uživatel sám nastavil.
 */
export const BUILD_PARTS = [
  'terrain',
  'excavation',
  'strips',
  'earthing',
  'formwork',
  'sewage',
  'radon',
  'gravel',
  'rebar',
  'slab',
  'walls',
  'floors',
  'stairs',
  'roof',
  'pv',
  'windows',
  'water',
  'heating',
  'ventilation',
  'gas',
  'electrical',
  'finishing',
  'furniture',
  'outdoor',
] as const;
export type BuildPart = (typeof BUILD_PARTS)[number];

const key = z.string().min(1).max(64);
export const buildStepSchema = z.strictObject({
  id: key,
  name: z.string().trim().min(1).max(200),
  parts: z.array(z.enum(BUILD_PARTS)).max(BUILD_PARTS.length),
  /** Kroky, které musí být hotové dřív. */
  after: z.array(key).max(50),
  /** Etapa harmonogramu, ze které se bere termín a stav. */
  stageId: key.nullable(),
  /** Další krok tyhle části zakryje, předtím patří kontrola a fotky. */
  hold: z.boolean(),
});
export type BuildStep = z.infer<typeof buildStepSchema>;
export const buildPlanSchema = z.strictObject({
  steps: z.array(buildStepSchema).min(1).max(60),
  /** Prvky zařazené jinam než zbytek jejich části. */
  moves: z
    .array(
      z.strictObject({
        id: key,
        /** Jen tahle část prvku; stejné ID mívá víc částí, třeba podlaží. */
        part: z.enum(BUILD_PARTS),
        stepId: key,
      }),
    )
    .max(5000),
});
export type BuildPlan = z.infer<typeof buildPlanSchema>;

const step = (
  id: string,
  name: string,
  parts: BuildPart[],
  after: string[],
  hold = false,
): BuildStep => ({ id, name, parts, after, stageId: null, hold });
/** Výchozí postup; názvy i pořadí jsou jen návrh, který jde upravit. */
export const DEFAULT_BUILD_PLAN: BuildPlan = {
  steps: [
    step('terrain', 'Terén a výkopy', ['terrain', 'excavation'], []),
    step('strips', 'Základové pasy', ['strips'], ['terrain']),
    step('earthing', 'Zemnič a vývody', ['earthing'], ['terrain'], true),
    step('formwork', 'Ztracené bednění', ['formwork'], ['strips']),
    step('sewage', 'Ležatá kanalizace', ['sewage'], ['formwork'], true),
    step('radon', 'Odvětrání radonu', ['radon'], ['formwork'], true),
    step('gravel', 'Štěrk a podkladní vrstvy', ['gravel'], ['sewage', 'radon']),
    step('rebar', 'Výztuž a sítě', ['rebar'], ['gravel', 'earthing'], true),
    step('slab', 'Betonáž desky', ['slab'], ['rebar']),
    step('walls', 'Stěny, stropy a schody', ['walls', 'floors', 'stairs'], ['slab']),
    step('roof', 'Střecha', ['roof', 'pv'], ['walls']),
    step('windows', 'Okna a dveře', ['windows'], ['walls']),
    step(
      'services',
      'Rozvody v domě',
      ['electrical', 'water', 'heating', 'ventilation', 'gas'],
      ['roof', 'windows'],
      true,
    ),
    step('finishing', 'Dokončení a vybavení', ['finishing', 'furniture'], ['services']),
    step('outdoor', 'Venkovní úpravy', ['outdoor'], ['finishing']),
  ],
  moves: [],
};
export const buildPlanOf = (p: Pick<Project, 'buildPlan'>): BuildPlan =>
  p.buildPlan ?? DEFAULT_BUILD_PLAN;

/**
 * Kroky v pořadí, kdy předchozí je vždy dřív; jinak drží pořadí ze seznamu. null = návaznosti
 * vedou do kruhu.
 */
export function buildOrder(steps: readonly BuildStep[]): BuildStep[] | null {
  const left = [...steps];
  const done = new Set<string>();
  const out: BuildStep[] = [];
  while (left.length) {
    const i = left.findIndex((s) => s.after.every((a) => done.has(a)));
    if (i < 0) return null;
    const [next] = left.splice(i, 1);
    done.add(next!.id);
    out.push(next!);
  }
  return out;
}

const inputSchema = z.strictObject({ plan: buildPlanSchema.nullable() });
/** Uloží celý postup stavby; null vrátí výchozí. */
export const saveBuildPlan = defineCommand<z.infer<typeof inputSchema>>(
  'build.savePlan',
  (d, { plan }) => {
    if (!plan) {
      delete d.buildPlan;
      return;
    }
    const ids = new Set(plan.steps.map((s) => s.id));
    if (ids.size !== plan.steps.length) throw new CommandError('Dva kroky mají stejné označení.');
    const parts = plan.steps.flatMap((s) => s.parts);
    if (new Set(parts).size !== parts.length)
      throw new CommandError('Část domu patří jen do jednoho kroku.');
    for (const s of plan.steps) {
      if (new Set(s.after).size !== s.after.length)
        throw new CommandError(`Krok ${s.name} má předchozí krok dvakrát.`);
      if (s.after.some((a) => !ids.has(a)))
        throw new CommandError(`Krok ${s.name} navazuje na krok, který neexistuje.`);
      const known = d.siteStages?.some((x) => x.id === s.stageId);
      const old = d.buildPlan?.steps.some((x) => x.stageId === s.stageId);
      if (s.stageId && !known && !old)
        throw new CommandError(`Etapa u kroku ${s.name} v harmonogramu není.`);
    }
    if (!buildOrder(plan.steps)) throw new CommandError('Návaznosti kroků vedou do kruhu.');
    if (new Set(plan.moves.map((m) => m.part + m.id)).size !== plan.moves.length)
      throw new CommandError('Prvek je zařazený dvakrát.');
    if (plan.moves.some((m) => !ids.has(m.stepId)))
      throw new CommandError('Prvek je v kroku, který neexistuje.');
    d.buildPlan = plan;
  },
  inputSchema,
);
