import { legacyInputs } from './legacyInputs';
import type { LegacyCommand } from './legacyCommands';
import { z } from 'zod';
import {
  type Draft,
  type Patch,
  enablePatches,
  freeze,
  produceWithPatches,
  current,
  applyPatches as immerApplyPatches,
} from 'immer';
import { canAutomationModify, isEntity } from './entity';
import type { IdGenerator } from './ids';
import type { Project } from './model';

enablePatches();

export type { Patch };

/** Stav rozpracovaného projektu pro výpočty, které si výsledek pamatují. */
export const draftState = (d: Draft<Project>): Project => current(d) as Project;

/** Kdo příkaz spouští. Automatika podléhá ochraně manual/locked entit. */
export type Actor = 'user' | 'automation';

export interface CommandContext {
  ids: IdGenerator;
  actor: Actor;
}

export interface Command<P = unknown> {
  readonly type: string;
  readonly payload: P;
}

export interface CommandDefinition<P> {
  readonly type: string;
  /** Upraví draft projektu. Nesmí mít vedlejší efekty mimo draft. */
  readonly apply: (draft: Draft<Project>, payload: P, ctx: CommandContext) => void;
}

export interface CommandResult {
  state: Project;
  patches: Patch[];
  inversePatches: Patch[];
}

export class CommandError extends Error {
  override readonly name: string = 'CommandError';
}

/** Automatika se pokusila změnit ruční nebo zamčenou entitu. */
export class AutomationGuardError extends CommandError {
  override readonly name = 'AutomationGuardError';
  constructor(readonly entityId: string) {
    super(`Automatika nesmí měnit ruční nebo zamčenou entitu ${entityId}.`);
  }
}

const registry = new Map<string, CommandDefinition<never>>();

const inputs = new Map<string, z.ZodType>();
export function privateCommand(type: string) {
  return /^(project\.(save|delete)(DiaryEntry|Invoice)|(site|georef|tender|contract|contact|defect|care|meter)\..+)$/.test(
    type,
  );
}
export function editorCommands(search = '', includeSchemas = true) {
  return Array.from(inputs)
    .filter(([type]) => type.includes(search))
    .map(([type, schema]) => ({
      private: privateCommand(type),
      type,
      inputSchema: !includeSchemas
        ? undefined
        : z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }),
    }));
}
export function editorCommand(type: string, data: unknown, privateAccess = false): Command {
  const schema = inputs.get(type);
  if (privateCommand(type) && !privateAccess)
    throw new CommandError('Deník, faktury, nabídky a smlouvy vyžadují zvláštní souhlas.');
  if (!schema) throw new CommandError('Nepovolený příkaz ' + type);
  if (data && typeof data === 'object' && 'locked' in data && data.locked === false)
    throw new CommandError('Nepovolený příkaz – odemykání je jen v aplikaci.');
  return { type, payload: schema.parse(data) };
}
/** Zaregistruje typ příkazu a vrátí továrnu na jeho instance. */
export function defineCommand<P>(
  type: LegacyCommand,
  apply: CommandDefinition<P>['apply'],
): (payload: P) => Command<P>;
export function defineCommand<P>(
  type: string,
  apply: CommandDefinition<P>['apply'],
  schema: z.ZodType<P>,
): (payload: P) => Command<P>;
export function defineCommand<P>(
  type: string,
  apply: CommandDefinition<P>['apply'],
  schema?: z.ZodType<P>,
): (payload: P) => Command<P> {
  if (registry.has(type)) throw new CommandError(`Příkaz ${type} je už zaregistrovaný.`);
  const input =
    schema ??
    (Object.hasOwn(legacyInputs, type)
      ? legacyInputs[type as keyof typeof legacyInputs]
      : undefined);
  if (input) inputs.set(type, input);
  registry.set(type, { type, apply } as CommandDefinition<never>);
  return (payload: P) => ({ type, payload });
}

export function isCommandRegistered(type: string): boolean {
  return registry.has(type);
}

/** Najde ruční/zamčenou entitu, které se patch dotýká (na jeho cestě v původním stavu). */
function guardedEntityOnPath(state: unknown, path: readonly (string | number)[]): string | null {
  let node: unknown = state;
  for (const key of path) {
    if (typeof node !== 'object' || node === null) return null;
    node = (node as Record<string | number, unknown>)[key];
    if (isEntity(node) && !canAutomationModify(node)) return node.id;
  }
  return null;
}

function getAt(state: unknown, path: readonly (string | number)[]): unknown {
  let node: unknown = state;
  for (const key of path) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string | number, unknown>)[key];
  }
  return node;
}

/**
 * Patch typu replace/remove nad celou kolekcí (např. `draft.floors = {}`) by obešel kontrolu cesty.
 * Proto projdeme podstrom původní hodnoty a ověříme, že každá chráněná entita v něm zůstala beze změny.
 */
function guardedEntityInSubtree(
  before: unknown,
  after: unknown,
  path: readonly (string | number)[],
): string | null {
  const original = getAt(before, path);
  const walk = (node: unknown, sub: (string | number)[]): string | null => {
    if (typeof node !== 'object' || node === null) return null;
    if (isEntity(node) && !canAutomationModify(node)) {
      return getAt(after, [...path, ...sub]) === node ? null : node.id;
    }
    for (const [key, child] of Object.entries(node)) {
      const hit = walk(child, [...sub, key]);
      if (hit) return hit;
    }
    return null;
  };
  return walk(original, []);
}

/** Provede příkaz nad neměnným stavem a vrátí nový stav s patchi pro undo/redo. */
export function execute(state: Project, command: Command, ctx: CommandContext): CommandResult {
  const def = registry.get(command.type) as CommandDefinition<unknown> | undefined;
  if (!def) throw new CommandError(`Neznámý příkaz ${command.type}.`);
  const [next, patches, inversePatches] = produceWithPatches(state, (draft) => {
    def.apply(draft, command.payload, ctx);
  });
  if (ctx.actor === 'automation') {
    for (const patch of patches) {
      const hit =
        guardedEntityOnPath(state, patch.path) ??
        (patch.op === 'add' ? null : guardedEntityInSubtree(state, next, patch.path));
      if (hit) throw new AutomationGuardError(hit);
    }
  }
  return { state: next, patches, inversePatches };
}

/** Zmrazí stav načtený zvenku stejně jako stav po příkazu; rejstříky pak smějí výsledek držet. */
export const freezeState = <T>(state: T): T => freeze(state, true);

export function applyPatches(state: Project, patches: readonly Patch[]): Project {
  return immerApplyPatches(state, patches as Patch[]);
}
