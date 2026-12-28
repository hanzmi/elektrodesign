import type { CatalogItem } from '@ed/catalog';
import {
  CENTRAL_ROLES,
  type CommandContext,
  CommandError,
  type GaRole,
  type Id,
  type KnxFunction,
  type KnxSceneState,
  type Project,
  SCENE_ROLES,
  defineCommand,
  isId,
  knxFunctionIssue,
} from '@ed/core';
import { z } from 'zod';
import { type KnxElement, type KnxIndex, knxIndex } from './knx-elements';
import { deviceInfos } from './proposal';

/**
 * Funkce KNX nad víc přístroji: centrální povely, scény, zpožděné vypnutí a časové programy.
 * Skupinovou adresu nese `GroupAddress` s cílem `function`, tlačítko na funkci míří stejně.
 */

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const text = z.string().trim().min(1).max(80);
const scope = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('project') }),
  z.strictObject({ kind: z.literal('floor'), floorId: id }),
  z.strictObject({ kind: z.literal('room'), roomId: id }),
]);
const state = z.strictObject({
  deviceId: id,
  role: z.enum(SCENE_ROLES),
  value: z.union([z.number(), z.string()]),
});
const moment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('time'), minutes: z.int().min(0).max(1439) }),
  z.strictObject({ kind: z.literal('sunrise'), offsetMin: z.int().min(-720).max(720) }),
  z.strictObject({ kind: z.literal('sunset'), offsetMin: z.int().min(-720).max(720) }),
]);
/** Obsah funkce podle druhu, bez údajů entity. */
export const knxFunctionData = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('central'),
    name: text,
    scope,
    role: z.enum(CENTRAL_ROLES),
    /** Prvky, kterých se povel netýká. */
    except: z.array(id),
  }),
  z.strictObject({
    kind: z.literal('scenes'),
    name: text,
    scope,
    scenes: z
      .array(
        z.strictObject({
          number: z.int().min(1).max(64),
          name: text,
          states: z.array(state),
        }),
      )
      .max(64),
  }),
  z.strictObject({
    kind: z.literal('offDelay'),
    deviceId: id,
    seconds: z.int().min(1).max(86400),
  }),
  z.strictObject({
    kind: z.literal('schedule'),
    name: text,
    /** 1 = pondělí, 7 = neděle. */
    days: z.array(z.int().min(1).max(7)).min(1),
    at: moment,
    functionId: id,
    value: z.number(),
  }),
]);
export type KnxFunctionData = z.infer<typeof knxFunctionData>;

function writable(ctx: CommandContext, f: KnxFunction, unlock = false) {
  if (ctx.actor !== 'user' && (f.locked || f.origin === 'manual'))
    throw new CommandError('Funkci KNX zadal uživatel, automatika ji nemění.');
  if (f.locked && !unlock) throw new CommandError('Funkce KNX je zamčená.');
}

export const setKnxFunction = defineCommand<{
  id?: Id | undefined;
  data: KnxFunctionData;
  locked?: boolean | undefined;
}>(
  'knxFunction.set',
  (d, p, ctx) => {
    const old = p.id ? d.knxFunctions[p.id] : undefined;
    if (old) {
      writable(ctx, old, p.locked === false);
      if (old.kind !== p.data.kind) throw new CommandError('Druh funkce KNX nejde změnit.');
    }
    const parsed = knxFunctionData.safeParse(p.data);
    if (!parsed.success)
      throw new CommandError(parsed.error.issues[0]?.message ?? 'Neplatná funkce KNX.');
    const functionId = p.id ?? ctx.ids.next();
    const next = {
      ...structuredClone(parsed.data),
      id: functionId,
      origin: ctx.actor === 'user' ? ('manual' as const) : ('auto' as const),
      locked: p.locked ?? old?.locked ?? false,
    } as KnxFunction;
    if (next.kind === 'schedule') next.days = [...new Set(next.days)].sort((a, b) => a - b);
    const issue = knxFunctionIssue(d as Project, next);
    if (issue) throw new CommandError(issue);
    // vazby, které na funkci už míří, musí dávat smysl i po změně povelu
    if (old?.kind === 'central' && next.kind === 'central' && old.role !== next.role) {
      if (Object.values(d.controlLinks).some((l) => isFunction(l.target, functionId)))
        throw new CommandError('Funkci ovládá tlačítko. Nejdřív vazbu odeberte.');
      for (const s of Object.values(d.knxFunctions))
        if (s.kind === 'schedule' && s.functionId === functionId)
          throw new CommandError('Funkci spouští časový program. Nejdřív ho odeberte.');
      for (const g of Object.values(d.groupAddresses))
        if (isFunction(g.target, functionId)) {
          if (g.locked) throw new CommandError('Adresa funkce je zamčená.');
          delete d.groupAddresses[g.id];
        }
    }
    d.knxFunctions[functionId] = next;
  },
  z.strictObject({ id: id.optional(), data: knxFunctionData, locked: z.boolean().optional() }),
);

const isFunction = (t: { kind: string; functionId?: Id }, functionId: Id): boolean =>
  t.kind === 'function' && t.functionId === functionId;

export const removeKnxFunction = defineCommand<{ id: Id }>(
  'knxFunction.remove',
  (d, p, ctx) => {
    const f = d.knxFunctions[p.id];
    if (!f) throw new CommandError('Funkce KNX neexistuje.');
    writable(ctx, f);
    const linked = [
      ...Object.values(d.controlLinks).filter((l) => isFunction(l.target, p.id)),
      ...Object.values(d.groupAddresses).filter((g) => isFunction(g.target, p.id)),
      ...Object.values(d.knxFunctions).filter(
        (s) => s.kind === 'schedule' && s.functionId === p.id,
      ),
    ];
    if (linked.some((x) => x.locked))
      throw new CommandError('Funkci používá zamčená vazba, adresa nebo časový program.');
    for (const x of linked) {
      delete d.controlLinks[x.id];
      delete d.groupAddresses[x.id];
      delete d.knxFunctions[x.id];
    }
    delete d.knxFunctions[p.id];
  },
  z.strictObject({ id }),
);

export type KnxFunctionIssueCode =
  /** Místnost nebo podlaží rozsahu už neexistuje. */
  | 'scopeMissing'
  /** Povel nemá na co působit. */
  | 'noMembers'
  /** Funkce ještě nemá skupinovou adresu. */
  | 'noAddress'
  /** Scéna nastavuje přístroj, který tu roli nemá. */
  | 'stateUnsupported'
  /** Tlačítko nebo program volá číslo scény, které v sadě není. */
  | 'sceneUnknown'
  /** Zpoždění patří prvku, který není světlo ani čidlo pohybu na KNX. */
  | 'delayTarget';

export interface KnxFunctionRow {
  id: Id;
  function: KnxFunction;
  address: string | null;
  /** Funkce, na které povel působí (centrální povel a scény). */
  members: KnxElement[];
  issues: KnxFunctionIssueCode[];
}

/** Které funkce a přístroje do centrálního povelu nebo scény patří a co v nich nesedí. */
export function knxFunctionReport(
  p: Project,
  itemOf: (code: string) => CatalogItem | null,
  index: KnxIndex = knxIndex(p, itemOf),
): KnxFunctionRow[] {
  const all = Object.values(p.knxFunctions);
  if (all.length === 0) return [];
  const infos = deviceInfos(p, itemOf);
  const addressOf = new Map<Id, string>();
  for (const g of Object.values(p.groupAddresses))
    if (g.target.kind === 'function') addressOf.set(g.target.functionId, g.address);
  const hasRole = (e: KnxElement | undefined, role: GaRole) =>
    !!e?.roles.some((r) => r.role === role);
  const elementOf = (deviceId: Id) => index.elementOf({ kind: 'device', deviceId });
  /** Čísla scén, která volají tlačítka a programy. */
  const calls = (functionId: Id): number[] => [
    ...Object.values(p.controlLinks).flatMap((l) =>
      isFunction(l.target, functionId) && l.binding?.scene ? [l.binding.scene] : [],
    ),
    ...all.flatMap((s) => (s.kind === 'schedule' && s.functionId === functionId ? [s.value] : [])),
  ];

  return all
    .map((f): KnxFunctionRow => {
      const issues: KnxFunctionIssueCode[] = [];
      let members: KnxElement[] = [];
      if (f.kind === 'central' || f.kind === 'scenes') {
        const s = f.scope;
        const missing =
          (s.kind === 'floor' && !p.floors[s.floorId]) || (s.kind === 'room' && !p.rooms[s.roomId]);
        const inScope = (e: KnxElement) => {
          const i = infos.get(e.deviceId);
          return (
            s.kind === 'project' ||
            (s.kind === 'floor'
              ? p.floorOrder[i?.floorIndex ?? -1] === s.floorId
              : i?.roomId === s.roomId)
          );
        };
        if (missing) issues.push('scopeMissing');
        if (f.kind === 'central') {
          members = index.elements.filter(
            (e) =>
              hasRole(e, f.role) && inScope(e) && !e.deviceIds.some((x) => f.except.includes(x)),
          );
          if (!missing && members.length === 0) issues.push('noMembers');
        } else {
          const states: KnxSceneState[] = f.scenes.flatMap((x) => x.states);
          const found = states.map((x) => elementOf(x.deviceId));
          members = [...new Set(found.filter((e) => e !== undefined))];
          if (states.length === 0) issues.push('noMembers');
          if (states.some((x, i) => !hasRole(found[i], x.role))) issues.push('stateUnsupported');
          const numbers = new Set(f.scenes.map((x) => x.number));
          if (calls(f.id).some((n) => !numbers.has(n))) issues.push('sceneUnknown');
        }
        if (!addressOf.has(f.id)) issues.push('noAddress');
      } else if (f.kind === 'offDelay') {
        const e = elementOf(f.deviceId);
        if (e?.kind !== 'light' && e?.kind !== 'motion') issues.push('delayTarget');
        else members = [e];
      }
      return { id: f.id, function: f, address: addressOf.get(f.id) ?? null, members, issues };
    })
    .sort((a, b) => ORDER.indexOf(a.function.kind) - ORDER.indexOf(b.function.kind) || cmp(a, b));
}

const ORDER: KnxFunction['kind'][] = ['central', 'scenes', 'offDelay', 'schedule'];
const cmp = (a: KnxFunctionRow, b: KnxFunctionRow): number => {
  const name = (r: KnxFunctionRow) => ('name' in r.function ? r.function.name : '');
  return name(a).localeCompare(name(b), 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1);
};
