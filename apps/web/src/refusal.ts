import { type Command, type Project, createUlidGenerator, execute } from '@ed/core';

/** Proč by příkaz teď neprošel; zkouší se na kopii, projekt se nemění. */
export function refusalOf(p: Project, command: Command): string | undefined {
  try {
    execute(p, command, { ids: createUlidGenerator(), actor: 'user' });
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
