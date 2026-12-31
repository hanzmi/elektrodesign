import {
  type Command,
  type CommandContext,
  type Patch,
  applyPatches,
  execute,
  freezeState,
} from './command';
import type { Project } from './model';

/** Smíšený krok historie má pro výslovné úpravy uživatele vlastní kontext.
 * Ostatní příkazy se dál provádějí pod ochranou automatiky. */
export type BatchContext = CommandContext | ((command: Command) => CommandContext);

export function batchContext(ctx: CommandContext, edits: readonly Command[] = []): BatchContext {
  if (!edits.length) return ctx;
  const manual = new Set(edits);
  return (command) => (manual.has(command) ? { ids: ctx.ids, actor: 'user' } : ctx);
}

export interface HistoryEntry {
  readonly label: string;
  /** Čas poslední změny v kroku (ms). */
  readonly at: number;
  /** Příkazy kroku podle druhu, v pořadí prvního použití. */
  readonly commands: readonly { readonly type: string; readonly count: number }[];
  readonly patches: readonly Patch[];
  readonly inversePatches: readonly Patch[];
}

type Listener = (state: Project) => void;

/**
 * Neomezená historie zpět/vpřed nad příkazy jádra.
 * Dávka příkazů (např. automatický návrh) je jeden krok historie.
 */
export class History {
  #state: Project;
  #group: symbol | undefined;
  #past: HistoryEntry[] = [];
  #future: HistoryEntry[] = [];
  #listeners = new Set<Listener>();
  /** Kontrola kroku před zápisem do historie; výjimka ho odmítne celý. Zpět a Znovu nekontroluje. */
  guard: ((before: Project, after: Project) => void) | null = null;

  constructor(initial: Project) {
    this.#state = freezeState(initial);
  }

  get state(): Project {
    return this.#state;
  }

  get canUndo(): boolean {
    return this.#past.length > 0;
  }

  /** Počet kroků, které jde vzít zpět. */
  get undoDepth(): number {
    return this.#past.length;
  }

  get canRedo(): boolean {
    return this.#future.length > 0;
  }

  get undoLabel(): string | null {
    return this.#past.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.#future.at(-1)?.label ?? null;
  }

  /** Provedené kroky od nejstaršího. */
  get past(): readonly HistoryEntry[] {
    return this.#past;
  }

  /** Vrácené kroky; poslední z nich provede Znovu jako první. */
  get future(): readonly HistoryEntry[] {
    return this.#future;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Provede jeden příkaz jako krok historie. */
  execute(command: Command, ctx: CommandContext): Project {
    return this.executeBatch([command], ctx, command.type);
  }

  /**
   * Provede příkazy atomicky: selže-li kterýkoli, stav se nezmění.
   * Prázdný výsledek (žádné patche) se do historie nezapisuje.
   */
  executeBatch(
    commands: readonly Command[],
    ctx: BatchContext,
    label: string,
    group?: symbol,
  ): Project {
    let state = this.#state;
    const patches: Patch[] = [];
    const inverse: Patch[][] = [];
    for (const command of commands) {
      const result = execute(state, command, typeof ctx === 'function' ? ctx(command) : ctx);
      state = result.state;
      patches.push(...result.patches);
      inverse.push(result.inversePatches);
    }
    if (patches.length === 0) return this.#state;
    this.guard?.(this.#state, state);
    // Pokračování stejného gesta. Zpět musí přehrát nejnovější změny první.
    const previous = group && group === this.#group ? this.#past.pop() : undefined;
    const counts = new Map<string, number>();
    for (const c of commands) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
    this.#past.push({
      label,
      at: Date.now(),
      // tažení a držená šipka jsou pořád jedna změna stejných objektů
      commands: previous?.commands ?? [...counts].map(([type, count]) => ({ type, count })),
      patches: previous ? previous.patches.concat(patches) : patches,
      inversePatches: inverse
        .reverse()
        .flat()
        .concat(previous?.inversePatches ?? []),
    });
    this.#group = group;
    this.#future = [];
    this.#set(state);
    return state;
  }

  undo(): Project {
    this.#group = undefined;
    const entry = this.#past.pop();
    if (!entry) return this.#state;
    this.#future.push(entry);
    this.#set(applyPatches(this.#state, entry.inversePatches));
    return this.#state;
  }

  redo(): Project {
    this.#group = undefined;
    const entry = this.#future.pop();
    if (!entry) return this.#state;
    this.#past.push(entry);
    this.#set(applyPatches(this.#state, entry.patches));
    return this.#state;
  }

  /** Nahradí stav (např. po otevření souboru) a vymaže historii. */
  reset(state: Project): void {
    this.#group = undefined;
    this.#past = [];
    this.#future = [];
    this.#set(freezeState(state));
  }

  #set(state: Project): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }
}
